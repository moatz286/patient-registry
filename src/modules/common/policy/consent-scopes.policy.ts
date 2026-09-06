/** Open, config-driven scope set (not a DB enum — see ARCHITECTURE.md §1).
 *  Each key maps to the set of scopes a grant of that scope satisfies,
 *  including itself. Adding a scope is a config change, not a migration. */
export const CONSENT_SCOPE_HIERARCHY: Record<string, string[]> = {
  FULL_RECORD: ['FULL_RECORD', 'IMAGING_READ', 'LAB_READ'],
  IMAGING_READ: ['IMAGING_READ'],
  LAB_READ: ['LAB_READ'],
};

export const VALID_CONSENT_SCOPES = Object.keys(CONSENT_SCOPE_HIERARCHY);

/** True if a grant with `grantedScope` satisfies a request for `requestedScope`. */
export function scopeSatisfies(
  grantedScope: string,
  requestedScope: string,
): boolean {
  return (CONSENT_SCOPE_HIERARCHY[grantedScope] ?? []).includes(requestedScope);
}
