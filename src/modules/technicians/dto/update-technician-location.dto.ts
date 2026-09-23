import { IsLatitude, IsLongitude } from 'class-validator';

export class UpdateTechnicianLocationDto {
  @IsLatitude()
  lat!: number;

  @IsLongitude()
  lng!: number;
}
