import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { IdentityDocumentType } from '@prisma/client';

export class UploadIdentityDocumentDto {
  @ApiProperty({ enum: IdentityDocumentType })
  @IsEnum(IdentityDocumentType)
  documentType!: IdentityDocumentType;
}
