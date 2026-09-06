import { SetMetadata } from '@nestjs/common';
import { ServiceCredentialScope } from '../policy/service-credential-scopes.policy';

export const REQUIRE_SCOPE_KEY = 'requireScope';
/** Requires the calling ServiceCredential to hold at least one of the given scopes. */
export const RequireScope = (...scope: ServiceCredentialScope[]) =>
  SetMetadata(REQUIRE_SCOPE_KEY, scope);
