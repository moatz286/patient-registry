import { Global, Module } from '@nestjs/common';
import { EnvelopeEncryptionService } from './envelope-encryption.service';
import { KmsKeyWrappingProvider } from './kms-key-wrapping.provider';
import { KEY_WRAPPING_PROVIDER } from './encryption.types';

@Global()
@Module({
  providers: [
    EnvelopeEncryptionService,
    { provide: KEY_WRAPPING_PROVIDER, useClass: KmsKeyWrappingProvider },
  ],
  exports: [EnvelopeEncryptionService],
})
export class CryptoModule {}
