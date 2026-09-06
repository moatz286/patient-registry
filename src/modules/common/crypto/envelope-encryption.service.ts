import { Inject, Injectable } from '@nestjs/common';
import { randomBytes, createCipheriv, createDecipheriv } from 'crypto';
import {
  EnvelopeCiphertext,
  KEY_WRAPPING_PROVIDER,
  KeyWrappingProvider,
} from './encryption.types';

const ALGORITHM = 'aes-256-gcm';

/** Field-level envelope encryption: a fresh AES-256-GCM DEK per call, itself
 *  wrapped by the configured KeyWrappingProvider (KMS in prod). Never logs or
 *  returns the plaintext DEK. See ARCHITECTURE.md §6.1. */
@Injectable()
export class EnvelopeEncryptionService {
  constructor(
    @Inject(KEY_WRAPPING_PROVIDER)
    private readonly keyWrapping: KeyWrappingProvider,
  ) {}

  async encrypt(plaintext: string): Promise<EnvelopeCiphertext> {
    const dek = randomBytes(32);
    const iv = randomBytes(12);
    const cipher = createCipheriv(ALGORITHM, dek, iv);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    const { wrapped, keyVersion } = await this.keyWrapping.wrapDek(dek);

    return {
      kmsKeyVersion: keyVersion,
      wrappedDek: wrapped.toString('base64'),
      iv: iv.toString('base64'),
      authTag: authTag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };
  }

  async decrypt(envelope: EnvelopeCiphertext): Promise<string> {
    const dek = await this.keyWrapping.unwrapDek(
      Buffer.from(envelope.wrappedDek, 'base64'),
      envelope.kmsKeyVersion,
    );
    const decipher = createDecipheriv(
      ALGORITHM,
      dek,
      Buffer.from(envelope.iv, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(envelope.authTag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
      decipher.final(),
    ]);
    return plaintext.toString('utf8');
  }
}
