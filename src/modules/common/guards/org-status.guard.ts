import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { OrgStatusService } from '../org-status/org-status.service';
import { AuditLogService } from '../../audit/audit-log.service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { RequestWithActor } from '../actor/actor.types';

/** The single enforcement point for org status, applied globally so no
 *  endpoint can forget it (see ARCHITECTURE.md §5). Delegates to
 *  OrgStatusService, the same check staff login uses before any token
 *  exists — one rule, two entry points. */
@Injectable()
export class OrgStatusGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly orgStatus: OrgStatusService,
    private readonly auditLog: AuditLogService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<RequestWithActor>();
    const actor = request.actor;
    // PATIENT/TECHNICIAN aren't org-scoped at all. Unlike an org (where
    // non-ACTIVE blocks everything, since staff act on the org's behalf), a
    // non-ACTIVE technician still needs access to their own profile/document
    // endpoints (to actually complete verification) — so TECHNICIAN status
    // is enforced contextually where it matters (the dispatch matching
    // query's hard filter, and an explicit check on offer-response) rather
    // than as a blanket global gate.
    if (!actor || actor.type === 'PATIENT' || actor.type === 'TECHNICIAN')
      return true;

    try {
      await this.orgStatus.assertActive(actor.organizationId);
    } catch (err) {
      if (err instanceof ForbiddenException) {
        await this.auditLog.record({
          actorType: actor.type,
          actorId:
            actor.type === 'STAFF_USER'
              ? actor.staffUserId
              : actor.credentialId,
          organizationId: actor.organizationId,
          action: 'ORG_STATUS_CHECK',
          outcome: 'DENY',
        });
      }
      throw err;
    }

    return true;
  }
}
