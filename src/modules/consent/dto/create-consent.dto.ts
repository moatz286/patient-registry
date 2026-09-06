import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
} from 'class-validator';
import { GranteeType } from '@prisma/client';

export class CreateConsentDto {
  @ApiProperty()
  @IsString()
  patientId!: string;

  @ApiProperty({ enum: GranteeType })
  @IsEnum(GranteeType)
  granteeType!: GranteeType;

  @ApiProperty({
    description:
      'Organization id, physician id, or application id, depending on granteeType',
  })
  @IsString()
  granteeId!: string;

  @ApiProperty({ description: 'e.g. IMAGING_READ, LAB_READ, FULL_RECORD' })
  @IsString()
  scope!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @ApiPropertyOptional({
    description:
      'Requires CONSENT_MANAGER or ADMIN role — an emergency-access grant',
  })
  @IsOptional()
  @IsBoolean()
  breakGlass?: boolean;
}
