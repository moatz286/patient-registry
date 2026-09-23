import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { ORG_ADMIN_ROLE } from '../common/policy/org-roles.policy';
import { VALID_CONSENT_SCOPES } from '../common/policy/consent-scopes.policy';
import { Actor } from '../common/actor/actor.types';
import { CreateConsentDto } from './dto/create-consent.dto';

const CONSENT_MANAGER_ROLE = 'CONSENT_MANAGER';

@Injectable()
export class ConsentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
  ) {}

  async create(dto: CreateConsentDto, actor: Actor) {
    if (!VALID_CONSENT_SCOPES.includes(dto.scope)) {
      throw new BadRequestException(
        `Unknown scope. Valid scopes: ${VALID_CONSENT_SCOPES.join(', ')}`,
      );
    }

    let grantedVia: 'PATIENT_APP' | 'FACILITY_STAFF' | 'BREAK_GLASS';

    if (actor.type === 'PATIENT') {
      if (actor.patientId !== dto.patientId) {
        throw new ForbiddenException(
          'Patients may only grant consent for themselves',
        );
      }
      grantedVia = 'PATIENT_APP';
    } else if (actor.type === 'STAFF_USER') {
      if (
        dto.granteeType !== 'FACILITY' ||
        dto.granteeId !== actor.organizationId
      ) {
        throw new ForbiddenException(
          'Facility staff may only grant consent naming their own organization as grantee',
        );
      }
      if (dto.breakGlass) {
        if (
          !actor.roles.includes(CONSENT_MANAGER_ROLE) &&
          !actor.roles.includes(ORG_ADMIN_ROLE)
        ) {
          throw new ForbiddenException(
            'Break-glass grants require the CONSENT_MANAGER or ADMIN role',
          );
        }
        grantedVia = 'BREAK_GLASS';
      } else {
        grantedVia = 'FACILITY_STAFF';
      }
    } else {
      throw new ForbiddenException(
        'Service credentials cannot create consent grants directly',
      );
    }

    const grant = await this.prisma.consentGrant.create({
      data: {
        patientId: dto.patientId,
        granteeType: dto.granteeType,
        granteeId: dto.granteeId,
        scope: dto.scope,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
        grantedVia,
        grantedByStaffUserId:
          actor.type === 'STAFF_USER' ? actor.staffUserId : undefined,
      },
    });

    await this.auditLog.record({
      actorType: actor.type,
      actorId:
        actor.type === 'STAFF_USER'
          ? actor.staffUserId
          : actor.type === 'PATIENT'
            ? actor.patientId
            : undefined,
      organizationId:
        actor.type === 'STAFF_USER' ? actor.organizationId : undefined,
      action: 'CONSENT_GRANTED',
      outcome: 'ALLOW',
      targetPatientId: dto.patientId,
      metadata: {
        grantId: grant.id,
        scope: dto.scope,
        granteeType: dto.granteeType,
        granteeId: dto.granteeId,
        grantedVia,
      },
    });

    return grant;
  }

  /** Records consent implicitly given by a patient presenting their QR code
   *  to a facility — see PatientsService.redeemQrToken. Bypasses create()'s
   *  actor-based authorization (there's no HTTP-facing actor here to check
   *  against; the QR-redemption flow itself IS the authorization, the same
   *  way selfRegister() bypasses register()'s actor gate) but writes the
   *  exact same shape of row, always grantedVia PATIENT_APP. */
  async grantFromQrRedeem(
    patientId: string,
    organizationId: string,
  ): Promise<void> {
    const grant = await this.prisma.consentGrant.create({
      data: {
        patientId,
        granteeType: 'FACILITY',
        granteeId: organizationId,
        scope: 'REGISTRATION',
        grantedVia: 'PATIENT_APP',
      },
    });

    await this.auditLog.record({
      actorType: 'PATIENT',
      actorId: patientId,
      organizationId,
      action: 'CONSENT_GRANTED',
      outcome: 'ALLOW',
      metadata: {
        grantId: grant.id,
        scope: 'REGISTRATION',
        granteeType: 'FACILITY',
        granteeId: organizationId,
        grantedVia: 'PATIENT_APP',
      },
    });
  }

  async revoke(grantId: string, actor: Actor) {
    const grant = await this.prisma.consentGrant.findUnique({
      where: { id: grantId },
    });
    if (!grant) throw new NotFoundException('Consent grant not found');

    const isOwningPatient =
      actor.type === 'PATIENT' && actor.patientId === grant.patientId;
    const isGranteeOrgManager =
      actor.type === 'STAFF_USER' &&
      grant.granteeType === 'FACILITY' &&
      grant.granteeId === actor.organizationId &&
      (actor.roles.includes(CONSENT_MANAGER_ROLE) ||
        actor.roles.includes(ORG_ADMIN_ROLE));
    const isRegistryAdmin =
      actor.type === 'STAFF_USER' && actor.isRegistryAdmin;

    if (!isOwningPatient && !isGranteeOrgManager && !isRegistryAdmin) {
      throw new ForbiddenException(
        'Not permitted to revoke this consent grant',
      );
    }

    if (grant.revokedAt) return grant;

    const updated = await this.prisma.consentGrant.update({
      where: { id: grantId },
      data: { revokedAt: new Date() },
    });

    await this.auditLog.record({
      actorType: actor.type,
      actorId:
        actor.type === 'STAFF_USER'
          ? actor.staffUserId
          : actor.type === 'PATIENT'
            ? actor.patientId
            : undefined,
      organizationId:
        actor.type === 'STAFF_USER' ? actor.organizationId : undefined,
      action: 'CONSENT_REVOKED',
      outcome: 'ALLOW',
      targetPatientId: grant.patientId,
      metadata: { grantId },
    });

    return updated;
  }

  /** A facility's own view of the consent it holds — distinct from
   *  listForPatient (patient-self or registry-admin only). Always scoped to
   *  the caller's own organization as grantee; there is no way for a
   *  STAFF_USER to list another facility's grants. */
  async listForOrganization(actor: Actor) {
    if (actor.type !== 'STAFF_USER') {
      throw new ForbiddenException('Not permitted');
    }

    return this.prisma.consentGrant.findMany({
      where: { granteeType: 'FACILITY', granteeId: actor.organizationId },
      orderBy: { grantedAt: 'desc' },
    });
  }

  async listForPatient(patientId: string, actor: Actor) {
    const isOwningPatient =
      actor.type === 'PATIENT' && actor.patientId === patientId;
    const isRegistryAdmin =
      actor.type === 'STAFF_USER' && actor.isRegistryAdmin;
    if (!isOwningPatient && !isRegistryAdmin) {
      throw new ForbiddenException(
        "Not permitted to view this patient's consent grants",
      );
    }

    return this.prisma.consentGrant.findMany({
      where: { patientId },
      orderBy: { grantedAt: 'desc' },
    });
  }
}
