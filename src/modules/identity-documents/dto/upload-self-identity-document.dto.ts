import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsOptional, IsString } from 'class-validator';
import { IdentityDocumentType, Sex } from '@prisma/client';

/** Multipart form fields alongside the uploaded file(s) — see
 *  PatientIdentityDocumentsController.uploadSelf. The proposed values are
 *  never trusted on their own; a registry admin must approve the source
 *  document before they're applied to the Patient record. */
export class UploadSelfIdentityDocumentDto {
  @ApiProperty({ enum: IdentityDocumentType })
  @IsEnum(IdentityDocumentType)
  documentType!: IdentityDocumentType;

  @ApiPropertyOptional({
    description: 'Client-side OCR-extracted full name, for admin review.',
  })
  @IsOptional()
  @IsString()
  proposedName?: string;

  @ApiPropertyOptional({
    description: 'Client-side OCR-extracted date of birth (ISO date).',
  })
  @IsOptional()
  @IsDateString()
  proposedDob?: string;

  @ApiPropertyOptional({
    enum: Sex,
    description: 'Client-side OCR-extracted sex.',
  })
  @IsOptional()
  @IsEnum(Sex)
  proposedSex?: Sex;
}
