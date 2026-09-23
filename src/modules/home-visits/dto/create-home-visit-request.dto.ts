import {
  IsEnum,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { HomeVisitServiceType, HomeVisitUrgency } from '@prisma/client';

export class CreateHomeVisitRequestDto {
  @IsEnum(HomeVisitServiceType)
  serviceType!: HomeVisitServiceType;

  @IsOptional()
  @IsString()
  ultrasoundArea?: string;

  @IsEnum(HomeVisitUrgency)
  urgency!: HomeVisitUrgency;

  @IsLatitude()
  lat!: number;

  @IsLongitude()
  lng!: number;

  @IsString()
  @MinLength(5)
  address!: string;

  // Required when the caller is a STAFF_USER (org) requesting on a patient's
  // behalf; ignored/overridden with the caller's own id when the caller is
  // a PATIENT — see HomeVisitRequestsService.create.
  @IsOptional()
  @IsString()
  patientId?: string;
}
