import { Module } from '@nestjs/common';
import {
  IdentityDocumentsController,
  PatientIdentityDocumentsController,
} from './identity-documents.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { IdentityDocumentsService } from './identity-documents.service';

@Module({
  imports: [NotificationsModule],
  controllers: [
    IdentityDocumentsController,
    PatientIdentityDocumentsController,
  ],
  providers: [IdentityDocumentsService],
  exports: [IdentityDocumentsService],
})
export class IdentityDocumentsModule {}
