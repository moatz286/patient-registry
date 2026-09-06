import { KeyWrappingProvider } from '../../src/modules/common/crypto/encryption.types';

/** Test-only stand-in for Cloud KMS — "wraps" by XOR-ing with a fixed key
 *  in-process, so tests don't need real GCP credentials. Never used outside
 *  the test module graph. */
export class FakeKeyWrappingProvider implements KeyWrappingProvider {
  private readonly fixedKey = Buffer.from('fake-test-wrapping-key-32-bytes!');

  wrapDek(dek: Buffer): Promise<{ wrapped: Buffer; keyVersion: string }> {
    return Promise.resolve({
      wrapped: this.xor(dek),
      keyVersion: 'fake-key-v1',
    });
  }

  unwrapDek(wrapped: Buffer): Promise<Buffer> {
    return Promise.resolve(this.xor(wrapped));
  }

  private xor(input: Buffer): Buffer {
    const out = Buffer.alloc(input.length);
    for (let i = 0; i < input.length; i++)
      out[i] = input[i] ^ this.fixedKey[i % this.fixedKey.length];
    return out;
  }
}
