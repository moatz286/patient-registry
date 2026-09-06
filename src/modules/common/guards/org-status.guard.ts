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
    if (!actor || actor.type === 'PATIENT') return true;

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
