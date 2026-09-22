import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MinLength,
} from 'class-validator';
import { IdType, Sex } from '@prisma/client';
import { NATIONAL_ID_PATTERN } from '../../common/crypto/national-id.util';
import type { OtpChannel } from '../senders/otp-sender.interface';

/** Requests an OTP for a patient who isn't registered yet — the code proves
 *  ownership of `phone` before PatientsService.selfRegister ever creates the
 *  record (see OtpService.requestRegistrationOtp/verifyRegistrationOtp).
 *  Rejects outright (409) if this national ID is already registered —
 *  unlike the login OTP endpoints, revealing that here is an accepted,
 *  ordinary signup-form UX (a new registrant needs a clear "log in
 *  instead" signal), not an enumeration concern. */
export class RequestRegistrationOtpDto {
  @ApiProperty({
    description: '11 digits, as xxxxxxxxxxx or xxx-xxxx-xxxx',
    example: '123-4567-8901',
  })
  @IsString()
  @Matches(NATIONAL_ID_PATTERN, {
    message: 'nationalId must be 11 digits, as xxxxxxxxxxx or xxx-xxxx-xxxx',
  })
  nationalId!: string;

  @ApiProperty({ enum: IdType })
  @IsEnum(IdType)
  idType!: IdType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  guardianRelationship?: string;

  @ApiProperty()
  @IsString()
  name!: string;

  @ApiProperty({ description: 'ISO date, e.g. 1990-05-01' })
  @IsDateString()
  dob!: string;

  @ApiProperty({ enum: Sex })
  @IsEnum(Sex)
  sex!: Sex;

  @ApiProperty()
  @IsString()
  @MinLength(6)
  phone!: string;

  @ApiPropertyOptional({
    description:
      'Delivery channel for the code. Defaults to email (WhatsApp is currently unreliable for Sudan numbers; SMS via Africa\'s Talking is not yet live) — requires `email` to be set. "sms" always goes to `phone`.',
    enum: ['whatsapp', 'email', 'sms'],
  })
  @IsOptional()
  @IsIn(['whatsapp', 'email', 'sms'])
  channel?: OtpChannel;

  @ApiPropertyOptional({ description: 'Required when channel is "email".' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({
    description:
      'Optional, channel "whatsapp" only — defaults to `phone` when unset.',
  })
  @IsOptional()
  @Matches(/^\d{9,15}$/, {
    message: 'whatsappNumber must be a 9-15 digit number',
  })
  whatsappNumber?: string;
}
