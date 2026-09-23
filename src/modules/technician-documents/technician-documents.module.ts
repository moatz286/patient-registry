import { Module } from '@nestjs/common';
import {
  TechnicianDocumentsController,
  TechnicianSelfDocumentsController,
} from './technician-documents.controller';
import { TechnicianDocumentsService } from './technician-documents.service';

@Module({
  controllers: [
    TechnicianDocumentsController,
    TechnicianSelfDocumentsController,
  ],
  providers: [TechnicianDocumentsService],
  exports: [TechnicianDocumentsService],
})
export class TechnicianDocumentsModule {}
