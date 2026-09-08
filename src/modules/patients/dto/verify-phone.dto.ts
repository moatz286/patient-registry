import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';
import { NATIONAL_ID_PATTERN } from '../../common/crypto/national-id.util';

export class VerifyPhoneDto {
  @ApiProperty({
    description: '11 digits, as xxxxxxxxxxx or xxx-xxxx-xxxx',
    example: '123-4567-8901',
  })
  @IsString()
  @Matches(NATIONAL_ID_PATTERN, {
    message: 'nationalId must be 11 digits, as xxxxxxxxxxx or xxx-xxxx-xxxx',
  })
  nationalId!: string;

  @ApiProperty({
    description: 'The phone number the caller is about to send an OTP to',
  })
  @IsString()
  phone!: string;
}
