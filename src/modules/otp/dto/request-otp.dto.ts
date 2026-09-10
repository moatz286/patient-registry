import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsIn, IsOptional, IsString, Matches } from 'class-validator';
import { NATIONAL_ID_PATTERN } from '../../common/crypto/national-id.util';
import type { OtpChannel } from '../senders/otp-sender.interface';

export class RequestOtpDto {
  @ApiProperty({
    description: '11 digits, as xxxxxxxxxxx or xxx-xxxx-xxxx',
    example: '123-4567-8901',
  })
  @IsString()
  @Matches(NATIONAL_ID_PATTERN, {
    message: 'nationalId must be 11 digits, as xxxxxxxxxxx or xxx-xxxx-xxxx',
  })
  nationalId!: string;

  @ApiPropertyOptional({
    description:
      'Delivery channel for the code. Defaults to whatsapp. "email" requires `email` to be set here (first time) or already on file from a previous request.',
    enum: ['whatsapp', 'email'],
  })
  @IsOptional()
  @IsIn(['whatsapp', 'email'])
  channel?: OtpChannel;

  @ApiPropertyOptional({
    description:
      'Required the first time channel is "email" for this patient; remembered for later requests once provided.',
  })
  @IsOptional()
  @IsEmail()
  email?: string;
}
