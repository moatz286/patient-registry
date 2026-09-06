import { KeyObject, sign as cryptoSign, verify as cryptoVerify } from 'crypto';

/**
 * Minimal JWT-shaped (header.payload.signature, base64url) Ed25519
 * verification, implemented directly against Node's native crypto.
 *
 * `jsonwebtoken` (via its `jwa` dependency, as pinned here) does not support
 * the EdDSA algorithm at all — not a stale type definition, the runtime
 * genuinely only knows HS/RS/PS/ES/none. Node's crypto.sign/verify support
 * Ed25519 natively (pass a null digest algorithm), so token-exchange
 * assertions are verified against that directly rather than waiting on a
 * library to catch up. See ARCHITECTURE.md §3 — a connecting org's backend
 * must construct the assertion the same way (or use a library, like `jose`,
 * that implements EdDSA), not necessarily via `jsonwebtoken`.
 */

export interface EdDsaJwtHeader {
  alg: 'EdDSA';
  kid: string;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecodeToString(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function signEdDsaJwt(
  payload: object,
  kid: string,
  privateKey: KeyObject,
): string {
  const header: EdDsaJwtHeader = { alg: 'EdDSA', kid };
  const headerB64 = base64UrlEncode(JSON.stringify(header));
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${headerB64}.${payloadB64}`;
  const signature = cryptoSign(null, Buffer.from(signingInput), privateKey);
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

export class EdDsaJwtError extends Error {}

export function decodeEdDsaJwtHeader(token: string): EdDsaJwtHeader {
  const [headerB64] = token.split('.');
  if (!headerB64) throw new EdDsaJwtError('Malformed token');
  try {
    return JSON.parse(base64UrlDecodeToString(headerB64)) as EdDsaJwtHeader;
  } catch {
    throw new EdDsaJwtError('Malformed token header');
  }
}

export interface VerifyEdDsaJwtOptions {
  audience: string;
  maxAgeSeconds: number;
}

export function verifyEdDsaJwt<
  T extends { aud: string; exp: number; iat: number },
>(token: string, publicKey: KeyObject, options: VerifyEdDsaJwtOptions): T {
  const parts = token.split('.');
  if (parts.length !== 3) throw new EdDsaJwtError('Malformed token');
  const [headerB64, payloadB64, signatureB64] = parts;

  const signingInput = `${headerB64}.${payloadB64}`;
  const signature = Buffer.from(signatureB64, 'base64url');
  const valid = cryptoVerify(
    null,
    Buffer.from(signingInput),
    publicKey,
    signature,
  );
  if (!valid) throw new EdDsaJwtError('Invalid signature');

  let payload: T;
  try {
    payload = JSON.parse(base64UrlDecodeToString(payloadB64)) as T;
  } catch {
    throw new EdDsaJwtError('Malformed token payload');
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (payload.aud !== options.audience)
    throw new EdDsaJwtError('Audience mismatch');
  if (typeof payload.exp !== 'number' || payload.exp < nowSeconds)
    throw new EdDsaJwtError('Token expired');
  if (
    typeof payload.iat !== 'number' ||
    nowSeconds - payload.iat > options.maxAgeSeconds
  ) {
    throw new EdDsaJwtError('Token too old');
  }

  return payload;
}
