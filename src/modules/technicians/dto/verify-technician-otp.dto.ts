import { IsString, Length, Matches } from 'class-validator';

export class VerifyTechnicianOtpDto {
  @IsString()
  @Matches(/^\d{9,15}$/, { message: 'phone must be a 9-15 digit number' })
  phone!: string;

  @IsString()
  @Length(6, 6)
  code!: string;
}
