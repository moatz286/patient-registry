import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { REQUIRE_ROLES_KEY } from '../decorators/require-roles.decorator';
import { REQUIRE_SCOPE_KEY } from '../decorators/require-scope.decorator';
import { REGISTRY_ADMIN_ONLY_KEY } from '../decorators/registry-admin-only.decorator';
import { REQUIRE_ACTOR_TYPE_KEY } from '../decorators/require-actor-type.decorator';
import { Actor, RequestWithActor } from '../actor/actor.types';

/** Checks @RequireRoles / @RequireScope / @RegistryAdminOnly against the
 *  actor that ActorAuthGuard already resolved. Runs after OrgStatusGuard. */
@Injectable()
export class AuthorizationGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(
      REQUIRE_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    const requiredScope = this.reflector.getAllAndOverride<string[]>(
      REQUIRE_SCOPE_KEY,
      [context.getHandler(), context.getClass()],
    );
    const registryAdminOnly = this.reflector.getAllAndOverride<boolean>(
      REGISTRY_ADMIN_ONLY_KEY,
      [context.getHandler(), context.getClass()],
    );
    const requiredActorTypes = this.reflector.getAllAndOverride<
      Actor['type'][]
    >(REQUIRE_ACTOR_TYPE_KEY, [context.getHandler(), context.getClass()]);

    if (
      !requiredRoles &&
      !requiredScope &&
      !registryAdminOnly &&
      !requiredActorTypes
    )
      return true;

    const actor = context.switchToHttp().getRequest<RequestWithActor>().actor;
    if (!actor) throw new ForbiddenException('Authentication required');

    if (requiredActorTypes && !requiredActorTypes.includes(actor.type)) {
      throw new ForbiddenException(
        `Requires caller type: ${requiredActorTypes.join(', ')}`,
      );
    }

    if (registryAdminOnly) {
      if (actor.type !== 'STAFF_USER' || !actor.isRegistryAdmin) {
        throw new ForbiddenException('Registry admin access required');
      }
    }

    if (requiredRoles) {
      if (
        actor.type !== 'STAFF_USER' ||
        !requiredRoles.some((role) => actor.roles.includes(role))
      ) {
        throw new ForbiddenException(
          `Requires one of roles: ${requiredRoles.join(', ')}`,
        );
      }
    }

    // Scope is a ServiceCredential-only concept. Where an endpoint also
    // permits a StaffUser/Patient actor (via @RequireActorType), scope simply
    // doesn't apply to those callers — only a ServiceCredential caller is
    // scope-checked here.
    if (requiredScope && actor.type === 'SERVICE_CREDENTIAL') {
      if (!requiredScope.some((scope) => actor.scope.includes(scope))) {
        throw new ForbiddenException(
          `Requires one of scopes: ${requiredScope.join(', ')}`,
        );
      }
    }

    return true;
  }
}
