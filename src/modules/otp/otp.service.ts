import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { LockoutService } from '../common/lockout/lockout.service';
import { EnvelopeEncryptionService } from '../common/crypto/envelope-encryption.service';
import { EnvelopeCiphertext } from '../common/crypto/encryption.types';
import { sha256Hex } from '../common/crypto/hash.util';
import { normalizeNationalId } from '../common/crypto/national-id.util';
import { PatientSessionsService } from '../patient-sessions/patient-sessions.service';
import { PatientsService } from '../patients/patients.service';
import { CreatePatientDto } from '../patients/dto/create-patient.dto';
import { RequestRegistrationOtpDto } from './dto/request-registration-otp.dto';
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
    private readonly encryption: EnvelopeEncryptionService,
    private readonly patientSessions: PatientSessionsService,
    @Inject(OTP_SENDERS) private readonly otpSenders: OtpSenders,
  ) {}

  /** Always resolves the same way regardless of whether the national ID is
   *  known — this can never be used to enumerate registered patients.
   *  `email` is only meaningful with channel 'email': required the first
   *  time (nothing on file yet), optional after that (falls back to
   *  whatever's already stored). */
  async requestOtp(
    rawNationalId: string,
    channel: OtpChannel = 'email',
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
    } else if (channel === 'sms') {
      // Always the phone-of-record — unlike WhatsApp, there's no separate
      // "SMS number" concept, an SMS just goes to the SIM.
      const phone = await this.patientsService.decryptPhone(patient);
      await this.otpSenders.sms.send(phone, code).catch(() => undefined);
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
      refreshToken: await this.patientSessions.startSession(patient.id),
    };
  }

  /** Requests an OTP for a patient who isn't registered yet. Unlike
   *  requestOtp above, this rejects outright if the national ID already
   *  exists (see RequestRegistrationOtpDto) — that's an accepted signup-form
   *  UX here, not an enumeration concern the way the login OTP is. The full
   *  registration payload is encrypted and held against the code until
   *  verifyRegistrationOtp proves phone ownership. */
  async requestRegistrationOtp(
    dto: RequestRegistrationOtpDto,
  ): Promise<{ success: true }> {
    const nationalId = normalizeNationalId(dto.nationalId);
    const nationalIdHash = sha256Hex(nationalId);
    const lockoutKey = `registration-otp-request:${nationalIdHash}`;
    await this.lockout.assertNotLocked(lockoutKey);

    const existing =
      await this.patientsService.findLiveByNationalId(nationalId);
    if (existing) {
      throw new ConflictException({
        message: 'Already registered — please log in instead',
      });
    }

    const recent = await this.prisma.patientRegistrationOtp.findFirst({
      where: { nationalIdHash },
      orderBy: { createdAt: 'desc' },
    });
    if (
      recent &&
      Date.now() - recent.createdAt.getTime() <
        OTP_REQUEST_COOLDOWN_SECONDS * 1000
    ) {
      throw new BadRequestException(
        'Please wait before requesting another code',
      );
    }

    const code = randomInt(0, 10 ** OTP_CODE_LENGTH)
      .toString()
      .padStart(OTP_CODE_LENGTH, '0');
    const codeHash = await argon2.hash(code);
    const channel: OtpChannel = dto.channel ?? 'email';

    const pendingDetailsEncrypted = await this.encryption.encrypt(
      JSON.stringify({
        nationalId: dto.nationalId,
        idType: dto.idType,
        guardianRelationship: dto.guardianRelationship,
        name: dto.name,
        dob: dto.dob,
        sex: dto.sex,
        phone: dto.phone,
      }),
    );

    await this.prisma.patientRegistrationOtp.create({
      data: {
        nationalIdHash,
        codeHash,
        maxAttempts: OTP_MAX_ATTEMPTS,
        expiresAt: new Date(Date.now() + OTP_EXPIRY_MINUTES * 60_000),
        channel,
        pendingDetailsEncrypted,
      },
    });

    if (channel === 'email') {
      if (dto.email) {
        await this.otpSenders.email
          .send(dto.email, code)
          .catch(() => undefined);
      }
    } else if (channel === 'sms') {
      await this.otpSenders.sms.send(dto.phone, code).catch(() => undefined);
    } else {
      const destination = dto.whatsappNumber || dto.phone;
      await this.otpSenders.whatsapp
        .send(destination, code)
        .catch(() => undefined);
    }

    return { success: true };
  }

  /** Verifies a registration OTP and creates the patient — see
   *  requestRegistrationOtp and PatientsService.selfRegister. */
  async verifyRegistrationOtp(rawNationalId: string, code: string) {
    const nationalId = normalizeNationalId(rawNationalId);
    const nationalIdHash = sha256Hex(nationalId);
    const lockoutKey = `registration-otp-verify:${nationalIdHash}`;
    await this.lockout.assertNotLocked(lockoutKey);

    const otpRequest = await this.prisma.patientRegistrationOtp.findFirst({
      where: { nationalIdHash, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });

    const fail = async () => {
      await this.lockout.recordFailure(lockoutKey, OTP_LOCKOUT);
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
      await this.prisma.patientRegistrationOtp.update({
        where: { id: otpRequest.id },
        data: { attempts: { increment: 1 } },
      });
      return fail();
    }

    await this.prisma.patientRegistrationOtp.update({
      where: { id: otpRequest.id },
      data: { consumedAt: new Date() },
    });
    await this.lockout.reset(lockoutKey);

    const pendingJson = await this.encryption.decrypt(
      otpRequest.pendingDetailsEncrypted as unknown as EnvelopeCiphertext,
    );
    const pending = JSON.parse(pendingJson) as CreatePatientDto;

    const patient = await this.patientsService.selfRegister(pending);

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
      refreshToken: await this.patientSessions.startSession(patient.id),
    };
  }
}
