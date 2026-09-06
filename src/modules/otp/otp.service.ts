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
import { OTP_SENDER, OtpSender } from './senders/otp-sender.interface';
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
    @Inject(OTP_SENDER) private readonly otpSender: OtpSender,
  ) {}

  /** Always resolves the same way regardless of whether the national ID is
   *  known — this can never be used to enumerate registered patients. */
  async requestOtp(rawNationalId: string): Promise<{ success: true }> {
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
      },
    });

    // The phone-on-file only — never a phone supplied in the request, which
    // this endpoint doesn't even accept.
    const phone = await this.patientsService.decryptPhone(patient);
    await this.otpSender.send(phone, code).catch(() => undefined);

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
