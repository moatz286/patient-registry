import { ApiProperty } from '@nestjs/swagger';
import { IsArray, ArrayNotEmpty, IsString } from 'class-validator';
import { ServiceCredentialScope } from '../../common/policy/service-credential-scopes.policy';

export class UpdateCredentialScopeDto {
  @ApiProperty({ isArray: true, example: ['CONSENT_VERIFY', 'PATIENT_LOOKUP'] })
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  scope!: ServiceCredentialScope[];
}
