import { Injectable } from '@nestjs/common';
import { GranteeType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { CONSENT_SCOPE_HIERARCHY } from '../common/policy/consent-scopes.policy';

export interface VerifyParams {
  patientId: string;
  granteeType: GranteeType;
  granteeId: string;
  scope: string;
  requestedByActorType: 'STAFF_USER' | 'SERVICE_CREDENTIAL';
  requestedByActorId: string;
  requestedByOrganizationId: string;
}

export interface VerifyResult {
  allow: boolean;
  consentGrantId?: string;
  checkedAt: Date;
}

/**
 * THE canonical consent decision. See ARCHITECTURE.md §4 — no caching
 * anywhere, always re-reads the database, and re-checks the grantee
 * organization's live status even though the ConsentGrant row itself is
 * left untouched when an org is suspended (audit-preserving).
 *
 * This is the only place a consent allow/deny decision is computed. Do not
 * duplicate this logic elsewhere — route every new "can X see Y" question
 * through here.
 */
@Injectable()
export class ConsentVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
  ) {}

  async verify(params: VerifyParams): Promise<VerifyResult> {
    const checkedAt = new Date();
    const satisfyingScopes = Object.entries(CONSENT_SCOPE_HIERARCHY)
      .filter(([, satisfies]) => satisfies.includes(params.scope))
      .map(([grantedScope]) => grantedScope);

    const grant = await this.prisma.consentGrant.findFirst({
      where: {
        patientId: params.patientId,
        granteeType: params.granteeType,
        granteeId: params.granteeId,
        scope: { in: satisfyingScopes },
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: checkedAt } }],
      },
      orderBy: { grantedAt: 'desc' },
    });

    let allow = Boolean(grant);
    let denyReason: string | undefined = grant ? undefined : 'NO_ACTIVE_GRANT';

    if (allow && params.granteeType === 'FACILITY') {
      const grantee = await this.prisma.organization.findUnique({
        where: { id: params.granteeId },
      });
      if (!grantee || grantee.status !== 'ACTIVE') {
        allow = false;
        denyReason = 'GRANTEE_ORG_NOT_ACTIVE';
      }
    }

    await this.auditLog.record({
      actorType: params.requestedByActorType,
      actorId: params.requestedByActorId,
      organizationId: params.requestedByOrganizationId,
      action: 'CONSENT_VERIFY',
      outcome: allow ? 'ALLOW' : 'DENY',
      targetPatientId: params.patientId,
      metadata: {
        scope: params.scope,
        granteeType: params.granteeType,
        granteeId: params.granteeId,
        denyReason,
      },
    });

    return { allow, consentGrantId: allow ? grant?.id : undefined, checkedAt };
  }
}
