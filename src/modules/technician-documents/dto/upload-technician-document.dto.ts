import { IsEnum } from 'class-validator';
import { TechnicianDocumentType } from '@prisma/client';

export class UploadTechnicianDocumentDto {
  @IsEnum(TechnicianDocumentType)
  documentType!: TechnicianDocumentType;
}
