// The index signature (redundant given the named fields below, all of which
// are strings) makes this structurally assignable to Prisma's JSON input
// type without a cast — Prisma's Json types require an explicit index
// signature that a plain named-fields interface doesn't otherwise satisfy.
export interface EnvelopeCiphertext {
  [key: string]: string;
  kmsKeyVersion: string;
  wrappedDek: string; // base64
  iv: string; // base64
  authTag: string; // base64
  ciphertext: string; // base64
}

/** Wraps/unwraps a per-record data-encryption-key. The DEK itself never
 *  touches disk unwrapped — only this provider's implementation knows how to
 *  recover it, via a live call to whatever holds the wrapping key. */
export interface KeyWrappingProvider {
  wrapDek(dek: Buffer): Promise<{ wrapped: Buffer; keyVersion: string }>;
  unwrapDek(wrapped: Buffer, keyVersion: string): Promise<Buffer>;
}

export const KEY_WRAPPING_PROVIDER = Symbol('KEY_WRAPPING_PROVIDER');
