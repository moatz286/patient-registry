import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { KeyManagementServiceClient } from '@google-cloud/kms';
import { KeyWrappingProvider } from './encryption.types';

/** Wraps DEKs with a Cloud KMS customer-managed key. The service account
 *  running this must be granted ONLY roles/cloudkms.cryptoKeyEncrypterDecrypter
 *  on the key (see main.tf) — never key-admin or export access, so a
 *  compromised app credential still can't extract the CMEK itself. */
@Injectable()
export class KmsKeyWrappingProvider implements KeyWrappingProvider {
  private readonly client = new KeyManagementServiceClient();

  constructor(private readonly config: ConfigService) {}

  private get keyName(): string {
    const projectId = this.config.get<string>('kms.projectId');
    const location = this.config.get<string>('kms.location');
    const keyRing = this.config.get<string>('kms.keyRing');
    const keyName = this.config.get<string>('kms.keyName');
    return this.client.cryptoKeyPath(projectId!, location!, keyRing!, keyName!);
  }

  async wrapDek(dek: Buffer): Promise<{ wrapped: Buffer; keyVersion: string }> {
    const [result] = await this.client.encrypt({
      name: this.keyName,
      plaintext: dek,
    });
    return {
      wrapped: Buffer.from(result.ciphertext as Uint8Array),
      keyVersion: result.name ?? this.keyName,
    };
  }

  /** `keyVersion` (the CryptoKeyVersion path recorded at encrypt time, e.g.
   *  .../cryptoKeys/patient-pii/cryptoKeyVersions/1) is audit metadata only
   *  — it is NOT accepted by KMS's symmetric decrypt RPC, which requires
   *  the CryptoKey resource itself and resolves the version from the
   *  ciphertext automatically. Passing the version path here fails with
   *  INVALID_RESOURCE_TYPE. */
  async unwrapDek(wrapped: Buffer): Promise<Buffer> {
    const [result] = await this.client.decrypt({
      name: this.keyName,
      ciphertext: wrapped,
    });
    return Buffer.from(result.plaintext as Uint8Array);
  }
}
