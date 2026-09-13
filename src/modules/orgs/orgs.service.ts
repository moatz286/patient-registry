import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { OrgStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { generateSecret } from '../common/crypto/secret.util';
import {
  isValidRoleForOrgType,
  ORG_ADMIN_ROLE,
} from '../common/policy/org-roles.policy';
import {
  MAX_ACTIVE_CREDENTIALS_PER_ORG,
  SERVICE_CREDENTIAL_SCOPES,
} from '../common/policy/service-credential-scopes.policy';
import { SignupOrgDto } from './dto/signup-org.dto';
import { CreateCredentialDto } from './dto/create-credential.dto';
import { UpdateCredentialScopeDto } from './dto/update-credential-scope.dto';
import { CreateOrgStaffDto } from './dto/create-org-staff.dto';
import { RegisterTokenExchangeKeyDto } from './dto/register-token-exchange-key.dto';
import { UpdateStaffRolesDto } from './dto/update-staff-roles.dto';
import { Actor } from '../common/actor/actor.types';

@Injectable()
export class OrgsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
  ) {}

  async signup(dto: SignupOrgDto) {
    const passwordHash = await argon2.hash(dto.staffPassword);

    const organization = await this.prisma.organization.create({
      data: {
        name: dto.name,
        orgType: dto.orgType,
        contactName: dto.contactName,
        contactPhone: dto.contactPhone,
        contactEmail: dto.contactEmail,
        proofOfLegitimacy: dto.proofOfLegitimacy,
        staffUsers: {
          create: {
            email: dto.contactEmail,
            passwordHash,
            roles: [ORG_ADMIN_ROLE],
          },
        },
      },
      include: { staffUsers: true },
    });

    await this.auditLog.record({
      actorType: 'SYSTEM',
      organizationId: organization.id,
      action: 'ORG_SIGNUP',
      outcome: 'ALLOW',
    });

    return {
      organizationId: organization.id,
      status: organization.status,
      staffUserId: organization.staffUsers[0].id,
    };
  }

  async listByStatus(status?: OrgStatus) {
    return this.prisma.organization.findMany({
      where: status ? { status } : undefined,
      orderBy: { createdAt: 'asc' },
    });
  }

  async approve(orgId: string, admin: Actor) {
    const organization = await this.requireOrg(orgId);
    if (organization.status === 'REJECTED') {
      throw new BadRequestException(
        'A rejected organization cannot be approved — it must sign up again',
      );
    }
    const updated = await this.prisma.organization.update({
      where: { id: orgId },
      data: { status: 'ACTIVE', statusReason: null },
    });
    await this.logStatusChange(admin, orgId, 'ORG_APPROVED');
    return updated;
  }

  async reject(orgId: string, reason: string, admin: Actor) {
    await this.requireOrg(orgId);
    const updated = await this.prisma.organization.update({
      where: { id: orgId },
      data: { status: 'REJECTED', statusReason: reason },
    });
    await this.logStatusChange(admin, orgId, 'ORG_REJECTED', reason);
    return updated;
  }

  async suspend(orgId: string, reason: string, admin: Actor) {
    await this.requireOrg(orgId);
    const updated = await this.prisma.organization.update({
      where: { id: orgId },
      data: { status: 'SUSPENDED', statusReason: reason },
    });
    await this.logStatusChange(admin, orgId, 'ORG_SUSPENDED', reason);
    return updated;
  }

  // Admin-assisted recovery for an org that has lost its only ORG_ADMIN
  // login — every other staff-management action (createCredential,
  // updateStaffRoles) requires already being ORG_ADMIN in that org, so
  // there is otherwise no way back in. Deliberately not requireSameOrg'd:
  // the whole point is acting on an org the caller (a registry admin) does
  // not belong to. Safe to call again later for the same email within the
  // same org — resets the password rather than erroring, mirroring how
  // prisma/seed.ts handles the equivalent registry-admin bootstrap case.
  async createOrgStaff(orgId: string, dto: CreateOrgStaffDto, actor: Actor) {
    const organization = await this.requireOrg(orgId);
    const roles = dto.roles ?? [ORG_ADMIN_ROLE];
    const invalidRoles = roles.filter(
      (role) => !isValidRoleForOrgType(organization.orgType, role),
    );
    if (invalidRoles.length > 0) {
      throw new BadRequestException(
        `Invalid role(s) for this organization type: ${invalidRoles.join(', ')}`,
      );
    }

    const passwordHash = await argon2.hash(dto.password);
    const existing = await this.prisma.staffUser.findUnique({
      where: { email: dto.email },
    });
    if (existing && existing.organizationId !== orgId) {
      throw new ConflictException(
        'This email belongs to a staff user in a different organization',
      );
    }

    const staffUser = existing
      ? await this.prisma.staffUser.update({
          where: { id: existing.id },
          data: { passwordHash, roles, isActive: true },
          select: { id: true, email: true, roles: true },
        })
      : await this.prisma.staffUser.create({
          data: {
            organizationId: orgId,
            email: dto.email,
            passwordHash,
            roles,
          },
          select: { id: true, email: true, roles: true },
        });

    await this.auditLog.record({
      actorType: 'STAFF_USER',
      actorId: actor.type === 'STAFF_USER' ? actor.staffUserId : undefined,
      organizationId: orgId,
      action: existing
        ? 'STAFF_PASSWORD_RESET_BY_REGISTRY_ADMIN'
        : 'STAFF_CREATED_BY_REGISTRY_ADMIN',
      outcome: 'ALLOW',
      metadata: { staffId: staffUser.id, email: dto.email, roles },
    });

    return staffUser;
  }

  async createCredential(
    orgId: string,
    dto: CreateCredentialDto,
    actor: Actor,
  ) {
    this.requireSameOrg(orgId, actor);
    const activeCount = await this.prisma.serviceCredential.count({
      where: { organizationId: orgId, revokedAt: null },
    });
    if (activeCount >= MAX_ACTIVE_CREDENTIALS_PER_ORG) {
      throw new ConflictException(
        `Max ${MAX_ACTIVE_CREDENTIALS_PER_ORG} active credentials per organization`,
      );
    }

    const clientId = generateSecret(16);
    const clientSecret = generateSecret(32);
    const clientSecretHash = await argon2.hash(clientSecret);

    const credential = await this.prisma.serviceCredential.create({
      data: {
        organizationId: orgId,
        clientId,
        clientSecretHash,
        scope: dto.scope,
        label: dto.label,
      },
    });

    await this.auditLog.record({
      actorType: 'STAFF_USER',
      actorId: actor.type === 'STAFF_USER' ? actor.staffUserId : undefined,
      organizationId: orgId,
      action: 'CREDENTIAL_CREATED',
      outcome: 'ALLOW',
      metadata: { credentialId: credential.id, scope: dto.scope },
    });

    return {
      id: credential.id,
      clientId,
      clientSecret, // shown once — never retrievable again
      scope: credential.scope,
      createdAt: credential.createdAt,
    };
  }

  async listCredentials(orgId: string, actor: Actor) {
    this.requireSameOrg(orgId, actor);
    const credentials = await this.prisma.serviceCredential.findMany({
      where: { organizationId: orgId },
      select: {
        id: true,
        clientId: true,
        scope: true,
        label: true,
        createdAt: true,
        lastUsedAt: true,
        revokedAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });
    return credentials;
  }

  async rotateCredential(orgId: string, credentialId: string, actor: Actor) {
    this.requireSameOrg(orgId, actor);
    const credential = await this.requireCredential(orgId, credentialId);
    if (credential.revokedAt)
      throw new BadRequestException('Cannot rotate a revoked credential');

    const clientSecret = generateSecret(32);
    const clientSecretHash = await argon2.hash(clientSecret);
    await this.prisma.serviceCredential.update({
      where: { id: credentialId },
      data: { clientSecretHash },
    });

    await this.auditLog.record({
      actorType: 'STAFF_USER',
      actorId: actor.type === 'STAFF_USER' ? actor.staffUserId : undefined,
      organizationId: orgId,
      action: 'CREDENTIAL_ROTATED',
      outcome: 'ALLOW',
      metadata: { credentialId },
    });

    return { id: credential.id, clientId: credential.clientId, clientSecret };
  }

  // The only in-place edit to an existing ServiceCredential's scope —
  // createCredential sets it at issuance, rotateCredential only ever
  // touches the secret. Grants no privilege the org couldn't already
  // request for a brand-new credential via createCredential, so it's
  // gated the same way (ORG_ADMIN_ROLE on this org), not RegistryAdminOnly.
  async updateCredentialScope(
    orgId: string,
    credentialId: string,
    dto: UpdateCredentialScopeDto,
    actor: Actor,
  ) {
    this.requireSameOrg(orgId, actor);
    const credential = await this.requireCredential(orgId, credentialId);
    if (credential.revokedAt) {
      throw new BadRequestException('Cannot update a revoked credential');
    }

    const invalidScopes = dto.scope.filter(
      (scope) => !SERVICE_CREDENTIAL_SCOPES.includes(scope),
    );
    if (invalidScopes.length > 0) {
      throw new BadRequestException(
        `Invalid scope(s): ${invalidScopes.join(', ')}`,
      );
    }

    const updated = await this.prisma.serviceCredential.update({
      where: { id: credentialId },
      data: { scope: dto.scope },
      select: { id: true, clientId: true, scope: true },
    });

    await this.auditLog.record({
      actorType: 'STAFF_USER',
      actorId: actor.type === 'STAFF_USER' ? actor.staffUserId : undefined,
      organizationId: orgId,
      action: 'CREDENTIAL_SCOPE_UPDATED',
      outcome: 'ALLOW',
      metadata: { credentialId, scope: dto.scope },
    });

    return updated;
  }

  async revokeCredential(orgId: string, credentialId: string, actor: Actor) {
    this.requireSameOrg(orgId, actor);
    await this.requireCredential(orgId, credentialId);
    await this.prisma.serviceCredential.update({
      where: { id: credentialId },
      data: { revokedAt: new Date() },
    });

    await this.auditLog.record({
      actorType: 'STAFF_USER',
      actorId: actor.type === 'STAFF_USER' ? actor.staffUserId : undefined,
      organizationId: orgId,
      action: 'CREDENTIAL_REVOKED',
      outcome: 'ALLOW',
      metadata: { credentialId },
    });
  }

  async registerTokenExchangeKey(
    orgId: string,
    dto: RegisterTokenExchangeKeyDto,
    actor: Actor,
  ) {
    this.requireSameOrg(orgId, actor);
    const key = await this.prisma.orgTokenExchangeKey.create({
      data: { organizationId: orgId, kid: dto.kid, publicKey: dto.publicKey },
    });

    await this.auditLog.record({
      actorType: 'STAFF_USER',
      actorId: actor.type === 'STAFF_USER' ? actor.staffUserId : undefined,
      organizationId: orgId,
      action: 'TOKEN_EXCHANGE_KEY_REGISTERED',
      outcome: 'ALLOW',
      metadata: { kid: dto.kid },
    });

    return { id: key.id, kid: key.kid, createdAt: key.createdAt };
  }

  async listStaff(orgId: string, actor: Actor) {
    this.requireSameOrg(orgId, actor);
    return this.prisma.staffUser.findMany({
      where: { organizationId: orgId },
      select: {
        id: true,
        email: true,
        roles: true,
        isActive: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  // Per ARCHITECTURE.md §3.4d: auto-provisioning (token-exchange) never
  // grants an elevated role — escalating one is always this separate,
  // explicit, audited action, gated on the acting staff user already
  // holding ORG_ADMIN_ROLE in the same org (@RequireRoles on the route).
  async updateStaffRoles(
    orgId: string,
    staffId: string,
    dto: UpdateStaffRolesDto,
    actor: Actor,
  ) {
    this.requireSameOrg(orgId, actor);
    const organization = await this.requireOrg(orgId);
    const target = await this.prisma.staffUser.findUnique({
      where: { id: staffId },
    });
    if (!target || target.organizationId !== orgId) {
      throw new NotFoundException('Staff user not found');
    }

    const invalidRoles = dto.roles.filter(
      (role) => !isValidRoleForOrgType(organization.orgType, role),
    );
    if (invalidRoles.length > 0) {
      throw new BadRequestException(
        `Invalid role(s) for this organization type: ${invalidRoles.join(', ')}`,
      );
    }

    if (!dto.roles.includes(ORG_ADMIN_ROLE)) {
      const remainingAdmins = await this.prisma.staffUser.count({
        where: {
          organizationId: orgId,
          id: { not: staffId },
          roles: { has: ORG_ADMIN_ROLE },
        },
      });
      if (remainingAdmins === 0) {
        throw new ConflictException(
          'Cannot remove the last admin from an organization',
        );
      }
    }

    const updated = await this.prisma.staffUser.update({
      where: { id: staffId },
      data: { roles: dto.roles },
      select: { id: true, email: true, roles: true },
    });

    await this.auditLog.record({
      actorType: 'STAFF_USER',
      actorId: actor.type === 'STAFF_USER' ? actor.staffUserId : undefined,
      organizationId: orgId,
      action: 'STAFF_ROLES_UPDATED',
      outcome: 'ALLOW',
      metadata: { staffId, roles: dto.roles },
    });

    return updated;
  }

  private requireSameOrg(orgId: string, actor: Actor) {
    if (actor.type !== 'STAFF_USER' || actor.organizationId !== orgId) {
      throw new ForbiddenException('Cannot manage another organization');
    }
  }

  private async requireOrg(orgId: string) {
    const organization = await this.prisma.organization.findUnique({
      where: { id: orgId },
    });
    if (!organization) throw new NotFoundException('Organization not found');
    return organization;
  }

  private async requireCredential(orgId: string, credentialId: string) {
    const credential = await this.prisma.serviceCredential.findUnique({
      where: { id: credentialId },
    });
    if (!credential || credential.organizationId !== orgId)
      throw new NotFoundException('Credential not found');
    return credential;
  }

  private async logStatusChange(
    admin: Actor,
    orgId: string,
    action: string,
    reason?: string,
  ) {
    await this.auditLog.record({
      actorType: admin.type === 'STAFF_USER' ? 'STAFF_USER' : 'SYSTEM',
      actorId: admin.type === 'STAFF_USER' ? admin.staffUserId : undefined,
      organizationId: orgId,
      action,
      outcome: 'ALLOW',
      metadata: reason ? { reason } : undefined,
    });
  }
}
