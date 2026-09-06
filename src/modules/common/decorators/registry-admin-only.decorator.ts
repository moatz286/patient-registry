import { SetMetadata } from '@nestjs/common';

export const REGISTRY_ADMIN_ONLY_KEY = 'registryAdminOnly';
/** Zone C — the registry's own internal operators (StaffUser.isRegistryAdmin), never an external org. */
export const RegistryAdminOnly = () =>
  SetMetadata(REGISTRY_ADMIN_ONLY_KEY, true);
