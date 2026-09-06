import { randomBytes } from 'crypto';

/** Client secrets, OTP codes, and jti values — a fixed-length random token, never a UUID (which encodes little entropy per-character but is at least not predictable; this is stronger and matches secret-token conventions). */
export function generateSecret(byteLength = 32): string {
  return randomBytes(byteLength).toString('base64url');
}
