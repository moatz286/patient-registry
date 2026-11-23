import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { PatientsService } from '../patients/patients.service';
import { PATIENT_SESSION_TTL } from '../otp/otp.constants';

/** How long one refresh token is good for without being used. */
export const REFRESH_TTL_DAYS = 90;
/** A session family stops rotating this long after the OTP login that started it. */
export const FAMILY_MAX_DAYS = 180;
/** Signed-in devices per patient; signing in on an 11th ends the oldest. */
export const MAX_ACTIVE_FAMILIES = 10;
/** A token presented twice this close together is a double-tap/retry, not theft. */
export const REUSE_GRACE_MS = 30_000;

const DAY = 86_400_000;
const hash = (raw: string) =>
  createHash('sha256').update(raw, 'utf8').digest('hex');
const unauthorized = () =>
  new UnauthorizedException('Session expired — sign in again');

@Injectable()
export class PatientSessionsService {
  private readonly logger = new Logger(PatientSessionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly patients: PatientsService,
  ) {}

  /** Starts a new session family after a successful OTP login/registration.
   *  Returns the raw token — it is never recoverable afterwards. */
  async startSession(patientId: string, now = new Date()): Promise<string> {
    await this.pruneOldFamilies(patientId, now);
    return this.mint(
      patientId,
      randomUUID(),
      new Date(now.getTime() + FAMILY_MAX_DAYS * DAY),
      now,
    );
  }

  private async mint(
    patientId: string,
    familyId: string,
    familyExpiresAt: Date,
    now: Date,
  ): Promise<string> {
    const raw = randomBytes(32).toString('base64url');
    const expiresAt = new Date(
      Math.min(
        now.getTime() + REFRESH_TTL_DAYS * DAY,
        familyExpiresAt.getTime(),
      ),
    );
    await this.prisma.patientSession.create({
      data: {
        patientId,
        familyId,
        tokenHash: hash(raw),
        expiresAt,
        familyExpiresAt,
      },
    });
    return raw;
  }

  /** Keeps at most MAX_ACTIVE_FAMILIES live per patient by ending the oldest. */
  private async pruneOldFamilies(patientId: string, now: Date) {
    const heads = await this.prisma.patientSession.findMany({
      where: {
        patientId,
        usedAt: null,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'asc' },
      select: { familyId: true },
    });
    const overflow = heads.length - (MAX_ACTIVE_FAMILIES - 1);
    for (const h of heads.slice(0, Math.max(overflow, 0))) {
      await this.revokeFamily(h.familyId, now);
    }
  }

  private revokeFamily(familyId: string, now = new Date()) {
    return this.prisma.patientSession.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: now },
    });
  }

  /** Trades a refresh token for a fresh access token AND a new refresh token
   *  (rotation). Every failure is the same 401, so a probe learns nothing. */
  async refresh(rawToken: string, now = new Date()) {
    const row = await this.prisma.patientSession.findUnique({
      where: { tokenHash: hash(rawToken) },
    });
    if (!row || row.revokedAt || row.expiresAt <= now) throw unauthorized();

    // Claim the token atomically: only one caller can flip usedAt.
    const claim = await this.prisma.patientSession.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: now },
    });
    if (claim.count === 0) {
      const current = await this.prisma.patientSession.findUnique({
        where: { id: row.id },
        select: { usedAt: true },
      });
      const usedAt = current?.usedAt ?? row.usedAt;
      if (!usedAt || now.getTime() - usedAt.getTime() > REUSE_GRACE_MS) {
        // An already-spent token coming back means a copy exists somewhere.
        this.logger.warn(
          `Refresh token reuse for patient ${row.patientId}; revoking its whole session family`,
        );
        await this.revokeFamily(row.familyId, now);
      }
      throw unauthorized();
    }

    const patient = await this.prisma.patient.findUnique({
      where: { id: row.patientId },
    });
    if (!patient) {
      await this.revokeFamily(row.familyId, now);
      throw unauthorized();
    }
    const live = await this.patients.resolveLive(patient);

    const refreshToken = await this.mint(
      live.id,
      row.familyId,
      row.familyExpiresAt,
      now,
    );
    const accessToken = await this.jwt.signAsync(
      { sub: live.id, actorType: 'PATIENT' },
      { expiresIn: PATIENT_SESSION_TTL },
    );
    return {
      accessToken,
      expiresIn: PATIENT_SESSION_TTL,
      patientId: live.id,
      refreshToken,
    };
  }

  /** Ends the session this token belongs to. Idempotent and silent: an
   *  unknown token is not an error (nothing to leak, nothing to retry). */
  async logout(rawToken: string) {
    const row = await this.prisma.patientSession.findUnique({
      where: { tokenHash: hash(rawToken) },
      select: { familyId: true },
    });
    if (row) await this.revokeFamily(row.familyId);
    return { success: true };
  }
}
