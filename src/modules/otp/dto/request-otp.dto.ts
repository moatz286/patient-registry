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
      'Delivery channel for the code. Defaults to email (WhatsApp is currently unreliable for Sudan numbers — see WhatsappOtpSender; SMS via Africa\'s Talking is not yet live). "email" requires `email` to be set here (first time) or already on file from a previous request — with no destination available, the request still resolves success but nothing is actually sent. "sms" always goes to the phone-of-record.',
    enum: ['whatsapp', 'email', 'sms'],
  })
  @IsOptional()
  @IsIn(['whatsapp', 'email', 'sms'])
  channel?: OtpChannel;

  @ApiPropertyOptional({
    description:
      'Required the first time channel is "email" for this patient; remembered for later requests once provided.',
  })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({
    description:
      'Optional, channel "whatsapp" only — a number to send the code to if different from the phone-of-record. Remembered for later requests once provided.',
  })
  @IsOptional()
  @Matches(/^\d{9,15}$/, {
    message: 'whatsappNumber must be a 9-15 digit number',
  })
  whatsappNumber?: string;
}
