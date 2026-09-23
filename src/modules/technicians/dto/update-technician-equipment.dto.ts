import { IsBoolean } from 'class-validator';

export class UpdateTechnicianEquipmentDto {
  @IsBoolean()
  hasPortableScanner!: boolean;
}
