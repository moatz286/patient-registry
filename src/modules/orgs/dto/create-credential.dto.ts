import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString, ArrayNotEmpty } from 'class-validator';
import { ServiceCredentialScope } from '../../common/policy/service-credential-scopes.policy';

export class CreateCredentialDto {
  @ApiProperty({ isArray: true, example: ['CONSENT_VERIFY', 'PATIENT_LOOKUP'] })
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  scope!: ServiceCredentialScope[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  label?: string;
}
