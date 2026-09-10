import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { LockoutService } from '../common/lockout/lockout.service';
import { sha256Hex } from '../common/crypto/hash.util';
import { normalizeNationalId } from '../common/crypto/national-id.util';
import { PatientsService } from '../patients/patients.service';
import {
  OTP_SENDERS,
  type OtpChannel,
  type OtpSenders,
} from './senders/otp-sender.interface';
import {
  OTP_CODE_LENGTH,
  OTP_EXPIRY_MINUTES,
  OTP_LOCKOUT,
  OTP_MAX_ATTEMPTS,
  OTP_REQUEST_COOLDOWN_SECONDS,
  PATIENT_SESSION_TTL,
} from './otp.constants';

@Injectable()
export class OtpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly patientsService: PatientsService,
    private readonly jwtService: JwtService,
    private readonly auditLog: AuditLogService,
    private readonly lockout: LockoutService,
    @Inject(OTP_SENDERS) private readonly otpSenders: OtpSenders,
  ) {}

  /** Always resolves the same way regardless of whether the national ID is
   *  known — this can never be used to enumerate registered patients.
   *  `email` is only meaningful with channel 'email': required the first
   *  time (nothing on file yet), optional after that (falls back to
   *  whatever's already stored). */
  async requestOtp(
    rawNationalId: string,
    channel: OtpChannel = 'whatsapp',
    email?: string,
    whatsappNumber?: string,
  ): Promise<{ success: true }> {
    const nationalId = normalizeNationalId(rawNationalId);
    const lockoutKey = `otp-request:${sha256Hex(nationalId)}`;
    await this.lockout.assertNotLocked(lockoutKey);

    const patient = await this.patientsService.findLiveByNationalId(nationalId);
    if (!patient) {
      await this.lockout.recordFailure(lockoutKey, OTP_LOCKOUT);
      return { success: true };
    }

    const recent = await this.prisma.otpRequest.findFirst({
      where: { patientId: patient.id, purpose: 'PATIENT_LOGIN' },
      orderBy: { createdAt: 'desc' },
    });
    if (
      recent &&
      Date.now() - recent.createdAt.getTime() <
        OTP_REQUEST_COOLDOWN_SECONDS * 1000
    ) {
      return { success: true };
    }

    const code = randomInt(0, 10 ** OTP_CODE_LENGTH)
      .toString()
      .padStart(OTP_CODE_LENGTH, '0');
    const codeHash = await argon2.hash(code);

    await this.prisma.otpRequest.create({
      data: {
        patientId: patient.id,
        codeHash,
        maxAttempts: OTP_MAX_ATTEMPTS,
        expiresAt: new Date(Date.now() + OTP_EXPIRY_MINUTES * 60_000),
        channel,
      },
    });

    if (channel === 'email') {
      const existingEmail = await this.patientsService.decryptEmail(patient);
      const destination = email || existingEmail;
      if (destination) {
        if (email && email !== existingEmail) {
          await this.patientsService.setEmail(patient.id, email);
        }
        await this.otpSenders.email
          .send(destination, code)
          .catch(() => undefined);
      }
      // No destination at all (no email supplied, none on file) — nothing
      // to send to; still resolves success:true, same as an unknown
      // national ID above.
    } else {
      const existingWhatsappNumber =
        await this.patientsService.decryptWhatsappNumber(patient);
      const phone = await this.patientsService.decryptPhone(patient);
      const destination = whatsappNumber || existingWhatsappNumber || phone;
      if (whatsappNumber && whatsappNumber !== existingWhatsappNumber) {
        await this.patientsService.setWhatsappNumber(
          patient.id,
          whatsappNumber,
        );
      }
      await this.otpSenders.whatsapp
        .send(destination, code)
        .catch(() => undefined);
    }

    await this.auditLog.record({
      actorType: 'PATIENT',
      actorId: patient.id,
      action: 'OTP_REQUESTED',
      outcome: 'ALLOW',
      targetPatientId: patient.id,
    });

    return { success: true };
  }

  async verifyOtp(rawNationalId: string, code: string) {
    const nationalId = normalizeNationalId(rawNationalId);
    const lockoutKey = `otp-verify:${sha256Hex(nationalId)}`;
    await this.lockout.assertNotLocked(lockoutKey);

    const patient = await this.patientsService.findLiveByNationalId(nationalId);
    if (!patient) {
      await this.lockout.recordFailure(lockoutKey, OTP_LOCKOUT);
      throw new BadRequestException('Invalid or expired code');
    }

    const otpRequest = await this.prisma.otpRequest.findFirst({
      where: {
        patientId: patient.id,
        purpose: 'PATIENT_LOGIN',
        consumedAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });

    const fail = async () => {
      await this.lockout.recordFailure(lockoutKey, OTP_LOCKOUT);
      await this.auditLog.record({
        actorType: 'PATIENT',
        actorId: patient.id,
        action: 'OTP_VERIFY',
        outcome: 'DENY',
        targetPatientId: patient.id,
      });
      throw new BadRequestException('Invalid or expired code');
    };

    if (
      !otpRequest ||
      otpRequest.expiresAt < new Date() ||
      otpRequest.attempts >= otpRequest.maxAttempts
    ) {
      return fail();
    }

    const codeValid = await argon2.verify(otpRequest.codeHash, code);
    if (!codeValid) {
      await this.prisma.otpRequest.update({
        where: { id: otpRequest.id },
        data: { attempts: { increment: 1 } },
      });
      return fail();
    }

    await this.prisma.otpRequest.update({
      where: { id: otpRequest.id },
      data: { consumedAt: new Date() },
    });
    if (!patient.phoneVerifiedAt) {
      await this.prisma.patient.update({
        where: { id: patient.id },
        data: { phoneVerifiedAt: new Date() },
      });
    }
    await this.lockout.reset(lockoutKey);

    const accessToken = await this.jwtService.signAsync(
      { sub: patient.id, actorType: 'PATIENT' },
      { expiresIn: PATIENT_SESSION_TTL },
    );

    await this.auditLog.record({
      actorType: 'PATIENT',
      actorId: patient.id,
      action: 'OTP_VERIFY',
      outcome: 'ALLOW',
      targetPatientId: patient.id,
    });

    return {
      accessToken,
      expiresIn: PATIENT_SESSION_TTL,
      patientId: patient.id,
    };
  }
}
