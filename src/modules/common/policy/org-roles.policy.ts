import { OrgType } from '@prisma/client';

/** Role sets differ by orgType by design — see ARCHITECTURE.md §1. Adding a
 *  role for one org type is a config change here, not a schema migration. */
export const ORG_ROLE_ALLOWLIST: Record<OrgType, string[]> = {
  TELERADIOLOGY: ['ADMIN', 'INTAKE_CLERK', 'CONSENT_MANAGER'],
  HOSPITAL: ['ADMIN', 'INTAKE_CLERK', 'CONSENT_MANAGER', 'PHYSICIAN'],
  LAB: ['ADMIN', 'INTAKE_CLERK', 'CONSENT_MANAGER'],
  OTHER: ['ADMIN', 'INTAKE_CLERK', 'CONSENT_MANAGER'],
};

/** Auto-provisioning on token-exchange NEVER grants this or any elevated
 *  role — only the lowest-privilege default. Escalation is a separate,
 *  explicit admin action. See ARCHITECTURE.md §3.4d. */
export const AUTO_PROVISION_DEFAULT_ROLE = 'INTAKE_CLERK';

export const ORG_ADMIN_ROLE = 'ADMIN';

export function isValidRoleForOrgType(orgType: OrgType, role: string): boolean {
  return ORG_ROLE_ALLOWLIST[orgType].includes(role);
}
