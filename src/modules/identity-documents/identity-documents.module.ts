import { Module } from '@nestjs/common';
import {
  IdentityDocumentsController,
  PatientIdentityDocumentsController,
} from './identity-documents.controller';
import { IdentityDocumentsService } from './identity-documents.service';

@Module({
  controllers: [
    IdentityDocumentsController,
    PatientIdentityDocumentsController,
  ],
  providers: [IdentityDocumentsService],
  exports: [IdentityDocumentsService],
})
export class IdentityDocumentsModule {}
