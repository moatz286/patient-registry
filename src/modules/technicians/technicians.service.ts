import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { randomInt } from 'crypto';
import { Technician } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { LockoutService } from '../common/lockout/lockout.service';
import { EnvelopeEncryptionService } from '../common/crypto/envelope-encryption.service';
import { EnvelopeCiphertext } from '../common/crypto/encryption.types';
import { sha256Hex } from '../common/crypto/hash.util';
import {
  OTP_SENDERS,
  type OtpSenders,
} from '../otp/senders/otp-sender.interface';
import { CreateTechnicianDto } from './dto/create-technician.dto';
import {
  isTechnicianDemoLogin,
  isTechnicianDemoPhone,
} from './technician-demo-login';
import {
  TECHNICIAN_OTP_CODE_LENGTH,
  TECHNICIAN_OTP_EXPIRY_MINUTES,
  TECHNICIAN_OTP_LOCKOUT,
  TECHNICIAN_OTP_MAX_ATTEMPTS,
  TECHNICIAN_OTP_REQUEST_COOLDOWN_SECONDS,
  TECHNICIAN_SESSION_TTL,
} from './technician-otp.constants';

@Injectable()
export class TechniciansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly auditLog: AuditLogService,
    private readonly lockout: LockoutService,
    private readonly encryption: EnvelopeEncryptionService,
    @Inject(OTP_SENDERS) private readonly otpSenders: OtpSenders,
  ) {}

  /** Direct row creation, like Organization.signup — no uniqueness-critical
   *  identity field (unlike Patient's nationalId) gates creation, so there's
   *  no need for a pending-encrypted-payload holding table the way
   *  PatientRegistrationOtp exists for Patient. Starts PENDING_VERIFICATION;
   *  a registry admin flips it to ACTIVE once all 3 TechnicianDocuments are
   *  APPROVED — see TechnicianDocumentsService.approve. */
  async signup(dto: CreateTechnicianDto): Promise<{ technicianId: string }> {
    const phoneHash = sha256Hex(dto.phone);
    const existing = await this.prisma.technician.findUnique({
      where: { phoneHash },
    });
    if (existing) {
      throw new ConflictException({
        message: 'Already registered — please log in instead',
      });
    }

    const phoneEncrypted = await this.encryption.encrypt(dto.phone);

    let technician: Technician;
    try {
      technician = await this.prisma.technician.create({
        data: {
          fullName: dto.fullName,
          phoneHash,
          phoneEncrypted,
          email: dto.email,
          licenseNumber: dto.licenseNumber,
          hasPortableScanner: dto.hasPortableScanner ?? false,
        },
      });
    } catch {
      // Same concurrent-signup race as PatientsService.register — the
      // unique constraint (phoneHash, email, or licenseNumber) is the real
      // guard, this just translates it to a 409 instead of a raw 500.
      throw new ConflictException('Technician already registered');
    }

    await this.auditLog.record({
      actorType: 'TECHNICIAN',
      actorId: technician.id,
      action: 'TECHNICIAN_SIGNUP',
      outcome: 'ALLOW',
    });

    return { technicianId: technician.id };
  }

  /** Always resolves the same way regardless of whether the phone is known
   *  — mirrors OtpService.requestOtp's non-enumeration guarantee. */
  async requestOtp(rawPhone: string): Promise<{ success: true }> {
    const phoneHash = sha256Hex(rawPhone);
    const lockoutKey = `technician-otp-request:${phoneHash}`;
    await this.lockout.assertNotLocked(lockoutKey);

    const technician = await this.prisma.technician.findUnique({
      where: { phoneHash },
    });
    if (!technician) {
      await this.lockout.recordFailure(lockoutKey, TECHNICIAN_OTP_LOCKOUT);
      return { success: true };
    }

    // App-store reviewer account: signs in with a fixed code (see
    // technician-demo-login.ts), so don't email a real code nobody can read.
    if (isTechnicianDemoPhone(rawPhone)) return { success: true };

    const recent = await this.prisma.technicianOtpRequest.findFirst({
      where: { technicianId: technician.id },
      orderBy: { createdAt: 'desc' },
    });
    if (
      recent &&
      Date.now() - recent.createdAt.getTime() <
        TECHNICIAN_OTP_REQUEST_COOLDOWN_SECONDS * 1000
    ) {
      return { success: true };
    }

    const code = randomInt(0, 10 ** TECHNICIAN_OTP_CODE_LENGTH)
      .toString()
      .padStart(TECHNICIAN_OTP_CODE_LENGTH, '0');
    const codeHash = await argon2.hash(code);

    await this.prisma.technicianOtpRequest.create({
      data: {
        technicianId: technician.id,
        codeHash,
        maxAttempts: TECHNICIAN_OTP_MAX_ATTEMPTS,
        expiresAt: new Date(
          Date.now() + TECHNICIAN_OTP_EXPIRY_MINUTES * 60_000,
        ),
      },
    });

    // Always email — see Technician.email's schema comment (WhatsApp/SMS
    // aren't reliably deliverable for Sudan numbers today).
    await this.otpSenders.email
      .send(technician.email, code)
      .catch(() => undefined);

    await this.auditLog.record({
      actorType: 'TECHNICIAN',
      actorId: technician.id,
      action: 'TECHNICIAN_OTP_REQUESTED',
      outcome: 'ALLOW',
    });

    return { success: true };
  }

  async verifyOtp(
    rawPhone: string,
    code: string,
  ): Promise<{ accessToken: string; expiresIn: string; technicianId: string }> {
    const phoneHash = sha256Hex(rawPhone);
    const lockoutKey = `technician-otp-verify:${phoneHash}`;
    await this.lockout.assertNotLocked(lockoutKey);

    const technician = await this.prisma.technician.findUnique({
      where: { phoneHash },
    });
    if (!technician) {
      await this.lockout.recordFailure(lockoutKey, TECHNICIAN_OTP_LOCKOUT);
      throw new BadRequestException('Invalid or expired code');
    }

    // Fixed-code reviewer login skips only the code check below.
    const demoLogin = isTechnicianDemoLogin(rawPhone, code);

    if (!demoLogin) {
      const otpRequest = await this.prisma.technicianOtpRequest.findFirst({
        where: { technicianId: technician.id, consumedAt: null },
        orderBy: { createdAt: 'desc' },
      });

      const fail = async () => {
        await this.lockout.recordFailure(lockoutKey, TECHNICIAN_OTP_LOCKOUT);
        await this.auditLog.record({
          actorType: 'TECHNICIAN',
          actorId: technician.id,
          action: 'TECHNICIAN_OTP_VERIFY',
          outcome: 'DENY',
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
        await this.prisma.technicianOtpRequest.update({
          where: { id: otpRequest.id },
          data: { attempts: { increment: 1 } },
        });
        return fail();
      }

      await this.prisma.technicianOtpRequest.update({
        where: { id: otpRequest.id },
        data: { consumedAt: new Date() },
      });
    }

    if (!technician.phoneVerifiedAt) {
      await this.prisma.technician.update({
        where: { id: technician.id },
        data: { phoneVerifiedAt: new Date() },
      });
    }
    await this.lockout.reset(lockoutKey);

    const accessToken = await this.jwtService.signAsync(
      { sub: technician.id, actorType: 'TECHNICIAN' },
      { expiresIn: TECHNICIAN_SESSION_TTL },
    );

    await this.auditLog.record({
      actorType: 'TECHNICIAN',
      actorId: technician.id,
      action: 'TECHNICIAN_OTP_VERIFY',
      outcome: 'ALLOW',
    });

    return {
      accessToken,
      expiresIn: TECHNICIAN_SESSION_TTL,
      technicianId: technician.id,
    };
  }

  async getSelf(technicianId: string) {
    const technician = await this.requireTechnician(technicianId);
    return this.toSelfView(technician);
  }

  async updateAvailability(technicianId: string, isAvailable: boolean) {
    const technician = await this.prisma.technician.update({
      where: { id: technicianId },
      data: { isAvailable },
    });
    return this.toSelfView(technician);
  }

  async updateEquipment(technicianId: string, hasPortableScanner: boolean) {
    const technician = await this.prisma.technician.update({
      where: { id: technicianId },
      data: { hasPortableScanner },
    });
    return this.toSelfView(technician);
  }

  /** Called on a timer by sudacare-technician while a visit is EN_ROUTE —
   *  see the feature plan's "Live tracking & arrival-time" section. Not
   *  gated on visit status here (a technician updating their location while
   *  merely available/idle is harmless and keeps lastKnownLat/Lng fresh for
   *  the next dispatch ranking too), so this stays a simple, cheap write. */
  async updateLocation(technicianId: string, lat: number, lng: number) {
    await this.prisma.technician.update({
      where: { id: technicianId },
      data: {
        lastKnownLat: lat,
        lastKnownLng: lng,
        lastLocationAt: new Date(),
      },
    });
    return { success: true };
  }

  async registerFcmToken(technicianId: string, token: string): Promise<void> {
    await this.prisma.technician.update({
      where: { id: technicianId },
      data: { fcmToken: token },
    });
  }

  async unregisterFcmToken(technicianId: string): Promise<void> {
    await this.prisma.technician.update({
      where: { id: technicianId },
      data: { fcmToken: null },
    });
  }

  async decryptPhone(technician: Technician): Promise<string> {
    return this.encryption.decrypt(
      technician.phoneEncrypted as unknown as EnvelopeCiphertext,
    );
  }

  private async requireTechnician(id: string): Promise<Technician> {
    const technician = await this.prisma.technician.findUnique({
      where: { id },
    });
    if (!technician) throw new NotFoundException('Technician not found');
    return technician;
  }

  // phoneEncrypted/phoneHash never returned — same non-disclosure convention
  // as PatientsService.toFullView for nationalIdEncrypted/Hash.
  private toSelfView(technician: Technician) {
    return {
      id: technician.id,
      fullName: technician.fullName,
      email: technician.email,
      licenseNumber: technician.licenseNumber,
      status: technician.status,
      statusReason: technician.statusReason,
      hasPortableScanner: technician.hasPortableScanner,
      isAvailable: technician.isAvailable,
      isEmergencyPool: technician.isEmergencyPool,
      rating: technician.rating,
      totalReviews: technician.totalReviews,
      phoneVerifiedAt: technician.phoneVerifiedAt,
      createdAt: technician.createdAt,
    };
  }
}
