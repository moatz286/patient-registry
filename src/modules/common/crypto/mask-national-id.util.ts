/** Reveal the last 4 digits, bullet the rest — mirrors the sudarad backend's
 *  maskPhone convention (see patient-release.service.ts), used so a patient
 *  can recognize their own ID on their profile without exposing the whole
 *  thing on a screen someone else might glance at. */
export function maskNationalId(nationalId: string): string {
  if (nationalId.length <= 4) return '•'.repeat(nationalId.length);
  return '•'.repeat(nationalId.length - 4) + nationalId.slice(-4);
}
