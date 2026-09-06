import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

export class VerifyConsentDto {
  @ApiProperty()
  @IsString()
  patientId!: string;

  @ApiProperty({ description: 'e.g. IMAGING_READ, LAB_READ, FULL_RECORD' })
  @IsString()
  scope!: string;
}
