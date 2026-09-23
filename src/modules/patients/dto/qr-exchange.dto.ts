import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class QrExchangeDto {
  @ApiProperty({
    description:
      'The opaque code scanned from the patient-presented QR (the sudacare:patient-qr:<code> payload minus the prefix)',
  })
  @IsString()
  @MinLength(16)
  code!: string;
}
