import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

export class RegisterTokenExchangeKeyDto {
  @ApiProperty({
    description:
      'Key id — chosen by the connecting org, must be unique registry-wide',
  })
  @IsString()
  kid!: string;

  @ApiProperty({ description: 'Ed25519 public key, base64-encoded (SPKI DER)' })
  @IsString()
  publicKey!: string;
}
