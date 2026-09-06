import { BadRequestException } from '@nestjs/common';
import { normalizeNationalId } from './national-id.util';

describe('normalizeNationalId', () => {
  it('accepts the plain 11-digit form unchanged', () => {
    expect(normalizeNationalId('12345678901')).toBe('12345678901');
  });

  it('strips dashes from the xxx-xxxx-xxxx form to the same canonical value', () => {
    expect(normalizeNationalId('123-4567-8901')).toBe('12345678901');
  });

  it('produces the identical hash key regardless of which form was submitted', () => {
    expect(normalizeNationalId('123-4567-8901')).toBe(
      normalizeNationalId('12345678901'),
    );
  });

  it('rejects a value with the wrong digit count', () => {
    expect(() => normalizeNationalId('123-4567-890')).toThrow(
      BadRequestException,
    );
    expect(() => normalizeNationalId('1234567890')).toThrow(
      BadRequestException,
    );
    expect(() => normalizeNationalId('123456789012')).toThrow(
      BadRequestException,
    );
  });

  it('rejects non-digit garbage', () => {
    expect(() => normalizeNationalId('abc-defg-hijk')).toThrow(
      BadRequestException,
    );
  });
});
