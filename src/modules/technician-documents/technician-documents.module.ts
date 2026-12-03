import { Module } from '@nestjs/common';
import {
  TechnicianDocumentsController,
  TechnicianSelfDocumentsController,
} from './technician-documents.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { TechnicianDocumentsService } from './technician-documents.service';

@Module({
  imports: [NotificationsModule],
  controllers: [
    TechnicianDocumentsController,
    TechnicianSelfDocumentsController,
  ],
  providers: [TechnicianDocumentsService],
  exports: [TechnicianDocumentsService],
})
export class TechnicianDocumentsModule {}
