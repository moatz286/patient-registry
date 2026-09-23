import { IsBoolean } from 'class-validator';

export class RespondToOfferDto {
  @IsBoolean()
  accept!: boolean;
}
