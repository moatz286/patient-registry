import { EnvelopeEncryptionService } from './envelope-encryption.service';
import { KeyWrappingProvider } from './encryption.types';

class InMemoryKeyWrappingProvider implements KeyWrappingProvider {
  wrapDek(dek: Buffer) {
    return Promise.resolve({
      wrapped: Buffer.from(dek),
      keyVersion: 'test-key-v1',
    });
  }
  unwrapDek(wrapped: Buffer) {
    return Promise.resolve(Buffer.from(wrapped));
  }
}

describe('EnvelopeEncryptionService', () => {
  const service = new EnvelopeEncryptionService(
    new InMemoryKeyWrappingProvider(),
  );

  it('round-trips plaintext through encrypt/decrypt', async () => {
    const envelope = await service.encrypt('12345678901');
    expect(envelope.ciphertext).not.toContain('12345678901');
    const decrypted = await service.decrypt(envelope);
    expect(decrypted).toBe('12345678901');
  });

  it('produces different ciphertext for the same plaintext each time (fresh IV/DEK)', async () => {
    const a = await service.encrypt('same-value');
    const b = await service.encrypt('same-value');
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it('fails to decrypt if the ciphertext is tampered with', async () => {
    const envelope = await service.encrypt('sensitive');
    envelope.ciphertext = Buffer.from('tampered').toString('base64');
    await expect(service.decrypt(envelope)).rejects.toThrow();
  });
});
