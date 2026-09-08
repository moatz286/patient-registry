import { Module } from '@nestjs/common';
import { PatientsController } from './patients.controller';
import { PatientsService } from './patients.service';
import { CryptoModule } from '../common/crypto/crypto.module';
import { ConsentModule } from '../consent/consent.module';

@Module({
  imports: [CryptoModule, ConsentModule],
  controllers: [PatientsController],
  providers: [PatientsService],
  exports: [PatientsService],
})
export class PatientsModule {}
