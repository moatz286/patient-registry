import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MinLength,
} from 'class-validator';
import { IdType, Sex } from '@prisma/client';
import { NATIONAL_ID_PATTERN } from '../../common/crypto/national-id.util';

export class CreatePatientDto {
  @ApiProperty({
    description: '11 digits, as xxxxxxxxxxx or xxx-xxxx-xxxx',
    example: '123-4567-8901',
  })
  @IsString()
  @Matches(NATIONAL_ID_PATTERN, {
    message: 'nationalId must be 11 digits, as xxxxxxxxxxx or xxx-xxxx-xxxx',
  })
  nationalId!: string;

  @ApiProperty({ enum: IdType })
  @IsEnum(IdType)
  idType!: IdType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  guardianRelationship?: string;

  @ApiProperty()
  @IsString()
  name!: string;

  @ApiProperty({ description: 'ISO date, e.g. 1990-05-01' })
  @IsDateString()
  dob!: string;

  @ApiProperty({ enum: Sex })
  @IsEnum(Sex)
  sex!: Sex;

  @ApiProperty()
  @IsString()
  @MinLength(6)
  phone!: string;
}
