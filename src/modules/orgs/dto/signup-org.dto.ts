import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsEnum, IsString, MinLength } from 'class-validator';
import { OrgType } from '@prisma/client';

export class SignupOrgDto {
  @ApiProperty()
  @IsString()
  name!: string;

  @ApiProperty({ enum: OrgType })
  @IsEnum(OrgType)
  orgType!: OrgType;

  @ApiProperty()
  @IsString()
  contactName!: string;

  @ApiProperty()
  @IsString()
  contactPhone!: string;

  @ApiProperty()
  @IsEmail()
  contactEmail!: string;

  @ApiProperty({
    description:
      'License/registration number or other free-text proof of legitimacy',
  })
  @IsString()
  proofOfLegitimacy!: string;

  @ApiProperty({
    description: 'Login password for the first StaffUser (the signup contact)',
  })
  @IsString()
  @MinLength(12)
  staffPassword!: string;
}
