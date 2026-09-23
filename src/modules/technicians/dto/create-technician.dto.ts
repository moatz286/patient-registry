import { IsEmail, IsString, MinLength } from 'class-validator';

export class CreateTechnicianDto {
  @IsString()
  @MinLength(2)
  fullName!: string;

  @IsString()
  phone!: string;

  // Required, not optional (unlike Patient.email) — see the schema comment
  // on Technician.email: it's currently the only reliable OTP channel.
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(2)
  licenseNumber!: string;
}
