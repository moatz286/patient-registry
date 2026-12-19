import { timingSafeEqual } from 'crypto';

/**
 * Demo login for app-store reviewers. The real login code is emailed, which a
 * reviewer can't read, so one specific phone number can instead sign in with a
 * fixed code. Off unless BOTH env vars are set, and always off in production
 * (the reviewer builds point at staging), so the production API can never
 * accept a fixed code even if the vars leak into its config.
 *
 *   TECHNICIAN_DEMO_PHONE  digits exactly as the technician's phone is stored
 *   TECHNICIAN_DEMO_OTP    the fixed 6-digit code (a secret — Secret Manager)
 *
 * It only skips the *code* check; the account itself must still exist, and the
 * usual attempt lockout still applies. The technician stays subject to the
 * normal PENDING_VERIFICATION / ACTIVE vetting.
 */
export function isTechnicianDemoPhone(
  rawPhone: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env.NODE_ENV === 'production') return false;
  const phone = env.TECHNICIAN_DEMO_PHONE;
  const otp = env.TECHNICIAN_DEMO_OTP;
  return !!phone && !!otp && rawPhone === phone;
}

export function isTechnicianDemoLogin(
  rawPhone: string,
  code: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!isTechnicianDemoPhone(rawPhone, env)) return false;
  const expected = Buffer.from(env.TECHNICIAN_DEMO_OTP as string);
  const given = Buffer.from(code);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
