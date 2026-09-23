import { IsString, Matches } from 'class-validator';

export class RequestTechnicianOtpDto {
  // Same 9-15 digit shape already used for whatsappNumber elsewhere in this
  // repo — phone here is a login lookup key (Technician.phoneHash), not a
  // delivery destination (the code always goes to Technician.email).
  @IsString()
  @Matches(/^\d{9,15}$/, { message: 'phone must be a 9-15 digit number' })
  phone!: string;
}
