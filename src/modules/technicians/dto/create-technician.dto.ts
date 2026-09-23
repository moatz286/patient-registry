import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';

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

  // Self-declared at signup, not admin-reviewed like the 3 vetting
  // documents — a technician's equipment ownership isn't something the
  // registry verifies, it's an operational fact that also changes over
  // time (they might buy a scanner later), so it's editable afterward too
  // — see UpdateTechnicianEquipmentDto / PATCH /technicians/me/equipment.
  @IsOptional()
  @IsBoolean()
  hasPortableScanner?: boolean;
}
