import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

export class TokenExchangeDto {
  @ApiProperty({
    description:
      'Short-lived Ed25519-signed assertion JWT minted by the connecting org backend',
  })
  @IsString()
  assertion!: string;
}
