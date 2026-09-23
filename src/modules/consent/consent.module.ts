import { Module } from '@nestjs/common';
import { ConsentController } from './consent.controller';
import { ConsentService } from './consent.service';
import { ConsentVerificationService } from './consent-verification.service';

@Module({
  controllers: [ConsentController],
  providers: [ConsentService, ConsentVerificationService],
  exports: [ConsentService, ConsentVerificationService],
})
export class ConsentModule {}
