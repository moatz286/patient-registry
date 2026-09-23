import { IsOptional, IsString } from 'class-validator';

export class CancelHomeVisitRequestDto {
  @IsOptional()
  @IsString()
  reason?: string;
}
