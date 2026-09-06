import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';

export enum DuplicateResolution {
  CONFIRMED_DUPLICATE = 'CONFIRMED_DUPLICATE',
  REJECTED = 'REJECTED',
}

export class ResolveDuplicateDto {
  @ApiProperty({ enum: DuplicateResolution })
  @IsEnum(DuplicateResolution)
  status!: DuplicateResolution;
}
