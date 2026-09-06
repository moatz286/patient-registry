import { BadRequestException } from '@nestjs/common';

/** For DTO-level `@Matches` validation — accepts xxxxxxxxxxx or xxx-xxxx-xxxx. Authoritative normalization/validation still happens in normalizeNationalId(). */
export const NATIONAL_ID_PATTERN = /^\d{11}$|^\d{3}-\d{4}-\d{4}$/;

/**
 * National IDs are 11 digits, accepted in two forms: `xxx-xxxx-xxxx` or
 * `xxxxxxxxxxx`. Hashing/encrypting the raw string as typed would make the
 * same person hash to two different values depending on which form was
 * submitted — silently breaking the nationalIdHash uniqueness constraint,
 * lookup, and lockout keying. Every code path that touches a national ID
 * must normalize through this function FIRST, before it ever reaches
 * sha256Hex or the encryption service.
 */
export function normalizeNationalId(rawNationalId: string): string {
  const digitsOnly = rawNationalId.replace(/[^0-9]/g, '');
  if (!/^\d{11}$/.test(digitsOnly)) {
    throw new BadRequestException(
      'National ID must be 11 digits, as xxxxxxxxxxx or xxx-xxxx-xxxx',
    );
  }
  return digitsOnly;
}
