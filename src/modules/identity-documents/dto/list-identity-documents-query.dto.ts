import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { IdentityDocumentStatus } from '@prisma/client';

export class ListIdentityDocumentsQueryDto {
  @ApiPropertyOptional({ enum: IdentityDocumentStatus })
  @IsOptional()
  @IsEnum(IdentityDocumentStatus)
  status?: IdentityDocumentStatus;
}
