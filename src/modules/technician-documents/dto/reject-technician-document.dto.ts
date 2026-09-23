import { IsString, MinLength } from 'class-validator';

export class RejectTechnicianDocumentDto {
  @IsString()
  @MinLength(3)
  reason!: string;
}
