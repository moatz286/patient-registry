import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

export class MergePatientDto {
  @ApiProperty({
    description:
      'The patient record that survives; :id is merged into this one',
  })
  @IsString()
  intoPatientId!: string;
}
