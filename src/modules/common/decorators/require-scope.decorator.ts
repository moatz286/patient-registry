import { SetMetadata } from '@nestjs/common';
import { ServiceCredentialScope } from '../policy/service-credential-scopes.policy';

export const REQUIRE_SCOPE_KEY = 'requireScope';

/** Requires the calling ServiceCredential to hold at least one of the given
 *  scopes — but ONLY restricts a SERVICE_CREDENTIAL actor. AuthorizationGuard
 *  skips the scope check entirely for any other actor type (STAFF_USER,
 *  PATIENT) that the route also allows via @RequireActorType, since scope is
 *  a ServiceCredential-only concept.
 *
 *  Foot-gun this creates: adding @RequireScope('X') to a new endpoint does
 *  NOT, by itself, restrict who can call it. If the route's
 *  @RequireActorType also includes STAFF_USER or PATIENT (or is missing
 *  entirely, which defaults to allowing everyone — see
 *  authorization.guard.ts), any actor of that type sails through
 *  regardless of scope. A new service-to-service-only endpoint MUST pair
 *  @RequireScope with `@RequireActorType('SERVICE_CREDENTIAL')` (only that
 *  type, nothing else) or the scope requirement is silently a no-op for
 *  every other caller. See authorization.guard.spec.ts for the behavior
 *  this locks in. */
export const RequireScope = (...scope: ServiceCredentialScope[]) =>
  SetMetadata(REQUIRE_SCOPE_KEY, scope);
