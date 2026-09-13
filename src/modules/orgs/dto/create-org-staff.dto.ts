import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  IsArray,
  IsEmail,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';

export class CreateOrgStaffDto {
  @ApiProperty()
  @IsEmail()
  email!: string;

  @ApiProperty({
    description:
      'If a staff user with this email already exists in this org, resets their password rather than erroring',
  })
  @IsString()
  @MinLength(12)
  password!: string;

  @ApiPropertyOptional({
    description:
      'Defaults to just ORG_ADMIN — this endpoint exists mainly for org-admin-lockout recovery',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  roles?: string[];
}
