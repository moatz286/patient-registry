import {
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createPublicKey } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { OrgStatusService } from '../common/org-status/org-status.service';
import { LockoutService } from '../common/lockout/lockout.service';
import { sha256Hex } from '../common/crypto/hash.util';
import {
  decodeEdDsaJwtHeader,
  EdDsaJwtError,
  verifyEdDsaJwt,
} from '../common/crypto/eddsa-jwt.util';
import { AUTO_PROVISION_DEFAULT_ROLE } from '../common/policy/org-roles.policy';
import { LoginDto } from './dto/login.dto';
import { TokenExchangeDto } from './dto/token-exchange.dto';
import { Actor } from '../common/actor/actor.types';

const STAFF_SESSION_TTL = '12h';
const EXCHANGE_TOKEN_TTL = '15m';
const ASSERTION_MAX_AGE_SECONDS = 60;
const TOKEN_EXCHANGE_AUDIENCE = 'patient-registry';

const LOGIN_LOCKOUT = { maxAttempts: 5, lockoutMinutes: 15 };

interface AssertionPayload {
  sub: string;
  email?: string;
  roleHint?: string;
  aud: string;
  iat: number;
  exp: number;
  jti: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly auditLog: AuditLogService,
    private readonly orgStatus: OrgStatusService,
    private readonly lockout: LockoutService,
  ) {}

  async login(dto: LoginDto) {
    const lockoutKey = `login:${sha256Hex(dto.email.toLowerCase())}`;
    await this.lockout.assertNotLocked(lockoutKey);

    const staffUser = await this.prisma.staffUser.findUnique({
      where: { email: dto.email },
    });
    const passwordValid = staffUser?.passwordHash
      ? await argon2.verify(staffUser.passwordHash, dto.password)
      : false;

    if (!staffUser || !staffUser.isActive || !passwordValid) {
      await this.lockout.recordFailure(lockoutKey, LOGIN_LOCKOUT);
      throw new UnauthorizedException('Invalid email or password');
    }

    // Org status is checked here explicitly — login happens before any
    // token exists, so it can't go through the global OrgStatusGuard.
    await this.orgStatus.assertActive(staffUser.organizationId);

    await this.lockout.reset(lockoutKey);

    const accessToken = await this.jwtService.signAsync(
      { sub: staffUser.id, actorType: 'STAFF' },
      { expiresIn: STAFF_SESSION_TTL },
    );

    await this.auditLog.record({
      actorType: 'STAFF_USER',
      actorId: staffUser.id,
      organizationId: staffUser.organizationId,
      action: 'STAFF_LOGIN',
      outcome: 'ALLOW',
    });

    return { accessToken, expiresIn: STAFF_SESSION_TTL };
  }

  async getMe(staffUserId: string) {
    const staffUser = await this.prisma.staffUser.findUniqueOrThrow({
      where: { id: staffUserId },
      include: {
        organization: {
          select: { id: true, name: true, orgType: true, status: true },
        },
      },
    });
    return {
      staffUserId: staffUser.id,
      email: staffUser.email,
      roles: staffUser.roles,
      isRegistryAdmin: staffUser.isRegistryAdmin,
      organization: staffUser.organization,
    };
  }

  async tokenExchange(dto: TokenExchangeDto, credentialActor: Actor) {
    if (
      credentialActor.type !== 'SERVICE_CREDENTIAL' ||
      !credentialActor.scope.includes('TOKEN_EXCHANGE')
    ) {
      throw new UnauthorizedException(
        'Credential is not scoped for token exchange',
      );
    }
    const organizationId = credentialActor.organizationId;

    let kid: string;
    try {
      kid = decodeEdDsaJwtHeader(dto.assertion).kid;
    } catch {
      await this.denyExchange(organizationId, 'MALFORMED_ASSERTION');
      throw new UnauthorizedException('Malformed assertion');
    }

    const exchangeKey = await this.prisma.orgTokenExchangeKey.findUnique({
      where: { kid },
    });
    if (
      !exchangeKey ||
      exchangeKey.organizationId !== organizationId ||
      exchangeKey.revokedAt
    ) {
      await this.denyExchange(organizationId, 'UNKNOWN_OR_REVOKED_KEY');
      throw new UnauthorizedException('Unknown or revoked token-exchange key');
    }

    let payload: AssertionPayload;
    try {
      const publicKey = createPublicKey({
        key: Buffer.from(exchangeKey.publicKey, 'base64'),
        format: 'der',
        type: 'spki',
      });
      payload = verifyEdDsaJwt<AssertionPayload>(dto.assertion, publicKey, {
        audience: TOKEN_EXCHANGE_AUDIENCE,
        maxAgeSeconds: ASSERTION_MAX_AGE_SECONDS,
      });
    } catch (err) {
      if (!(err instanceof EdDsaJwtError)) throw err;
      await this.denyExchange(organizationId, 'SIGNATURE_OR_CLAIM_INVALID');
      throw new UnauthorizedException('Assertion signature or claims invalid');
    }

    // Single-use: the primary key makes replay a constraint violation, not
    // just a checked condition — see ARCHITECTURE.md §3.4c.
    try {
      await this.prisma.consumedAssertionJti.create({
        data: {
          jti: payload.jti,
          organizationId,
          expiresAt: new Date(payload.exp * 1000),
        },
      });
    } catch {
      await this.denyExchange(organizationId, 'ASSERTION_REPLAYED');
      throw new UnauthorizedException('Assertion already used');
    }

    const staffUser = await this.findOrProvisionStaffUser(
      organizationId,
      payload,
    );

    const accessToken = await this.jwtService.signAsync(
      { sub: staffUser.id, actorType: 'STAFF' },
      { expiresIn: EXCHANGE_TOKEN_TTL },
    );

    await this.auditLog.record({
      actorType: 'SERVICE_CREDENTIAL',
      actorId: credentialActor.credentialId,
      organizationId,
      action: 'TOKEN_EXCHANGE',
      outcome: 'ALLOW',
      metadata: { staffUserId: staffUser.id },
    });

    return { accessToken, expiresIn: EXCHANGE_TOKEN_TTL };
  }

  private async findOrProvisionStaffUser(
    organizationId: string,
    payload: AssertionPayload,
  ) {
    const existing = await this.prisma.staffUser.findUnique({
      where: {
        organizationId_externalSubject: {
          organizationId,
          externalSubject: payload.sub,
        },
      },
    });
    if (existing) return existing;

    const email = payload.email ?? `${payload.sub}@exchange.invalid`;

    // The email may already belong to a staff record whose subject we don't
    // recognise: either one from before subject linking existed (null), or one
    // bound to an OLDER subject for the same person (the org's user ids changed,
    // e.g. after a restore/reseed). Email is globally unique, so creating a
    // second record would fail with a 500 and lock that person out of every
    // registry action — re-bind the existing record to the new subject instead.
    // The assertion is signed by this org's own trusted key, so the org is the
    // authority over its own users' identities. What a token exchange must NEVER
    // do is take over someone else's or a privileged account, so this stays
    // narrow: same org only, active, not a registry admin, and holding nothing
    // beyond the auto-provision default role (ARCHITECTURE.md §3.4d).
    const byEmail = payload.email
      ? await this.prisma.staffUser.findUnique({ where: { email } })
      : null;
    if (byEmail) {
      const refusal =
        byEmail.organizationId !== organizationId
          ? 'EMAIL_IN_USE_BY_OTHER_ORG'
          : byEmail.isRegistryAdmin ||
              !byEmail.roles.every((r) => r === AUTO_PROVISION_DEFAULT_ROLE)
            ? 'EMAIL_IN_USE_BY_PRIVILEGED_ACCOUNT'
            : !byEmail.isActive
              ? 'EMAIL_IN_USE_BY_DEACTIVATED_ACCOUNT'
              : null;
      if (refusal) {
        await this.denyExchange(organizationId, refusal);
        throw new ConflictException(
          'A different staff account already uses this email',
        );
      }
      // Compare-and-set on the subject we just read: if two exchanges race,
      // exactly one wins and the loser re-reads on its next attempt.
      const claimed = await this.prisma.staffUser.updateMany({
        where: { id: byEmail.id, externalSubject: byEmail.externalSubject },
        data: { externalSubject: payload.sub },
      });
      if (claimed.count === 0) {
        throw new ConflictException('Staff account was claimed concurrently');
      }
      if (byEmail.externalSubject !== null) {
        this.logger.warn(
          `Re-bound staff ${byEmail.id} in org ${organizationId} to a new subject (was …${byEmail.externalSubject.slice(-6)})`,
        );
      }
      return { ...byEmail, externalSubject: payload.sub };
    }

    // Auto-provisioning NEVER grants an elevated role, regardless of
    // `roleHint` — see ARCHITECTURE.md §3.4d. roleHint is not even consulted.
    return this.prisma.staffUser.create({
      data: {
        organizationId,
        externalSubject: payload.sub,
        email,
        roles: [AUTO_PROVISION_DEFAULT_ROLE],
      },
    });
  }

  private async denyExchange(organizationId: string, reason: string) {
    await this.auditLog.record({
      actorType: 'SERVICE_CREDENTIAL',
      organizationId,
      action: 'TOKEN_EXCHANGE',
      outcome: 'DENY',
      metadata: { reason },
    });
  }
}
