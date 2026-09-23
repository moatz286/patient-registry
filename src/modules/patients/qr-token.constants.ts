// Mirrors sudarad's PROXY_TOKEN_TTL_SECONDS (patient-proxy.util.ts) — short
// because this is meant to be scanned immediately, not saved for later.
export const QR_TOKEN_TTL_SECONDS = 300;

// crypto.randomBytes(n).toString('base64url') — 24 bytes is 192 bits of
// entropy, comfortably more than enough for a single-use, short-lived code.
export const QR_CODE_BYTES = 24;
