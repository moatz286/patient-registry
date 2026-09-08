import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PatientsService } from './patients.service';
import { CreatePatientDto } from './dto/create-patient.dto';
import { LookupPatientQueryDto } from './dto/lookup-patient-query.dto';
import { MergePatientDto } from './dto/merge-patient.dto';
import { VerifyPhoneDto } from './dto/verify-phone.dto';
import { RequireActorType } from '../common/decorators/require-actor-type.decorator';
import { RequireScope } from '../common/decorators/require-scope.decorator';
import { RegistryAdminOnly } from '../common/decorators/registry-admin-only.decorator';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { Actor } from '../common/actor/actor.types';

@Controller('patients')
export class PatientsController {
  constructor(private readonly patientsService: PatientsService) {}

  @RequireActorType('STAFF_USER')
  @Post()
  register(@Body() dto: CreatePatientDto, @CurrentActor() actor: Actor) {
    return this.patientsService.register(dto, actor);
  }

  // Service-to-service only — never logs the raw national ID.
  @RequireActorType('SERVICE_CREDENTIAL')
  @RequireScope('PATIENT_LOOKUP')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('lookup')
  lookup(@Query() query: LookupPatientQueryDto, @CurrentActor() actor: Actor) {
    return this.patientsService.lookupByNationalId(query.nationalId, actor);
  }

  // Service-to-service only — a caller sends a candidate phone and gets
  // back MATCH/MISMATCH/UNKNOWN, never the actual phone on file.
  @RequireActorType('SERVICE_CREDENTIAL')
  @RequireScope('PATIENT_PHONE_VERIFY')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('verify-phone')
  verifyPhone(@Body() dto: VerifyPhoneDto, @CurrentActor() actor: Actor) {
    return this.patientsService.verifyPhone(dto.nationalId, dto.phone, actor);
  }

  // Lets a facility verify a patient's registry access token by simply
  // forwarding it here — a standard "userinfo" pattern (like OAuth's
  // /userinfo) that avoids needing a shared JWT-signing secret between
  // the registry and every participating facility. Always resolves the
  // caller's own id from the token, never a client-supplied one.
  @RequireActorType('PATIENT')
  @Get('me')
  getMe(@CurrentActor() actor: Actor) {
    if (actor.type !== 'PATIENT') {
      throw new ForbiddenException('Not permitted');
    }
    return this.patientsService.getById(actor.patientId, false, actor);
  }

  // Facility staff/services only — a PATIENT actor has their own GET
  // /patients/me and must never be able to browse other patients by id.
  @RequireActorType('STAFF_USER', 'SERVICE_CREDENTIAL')
  @Get(':id')
  getById(
    @Param('id') id: string,
    @Query('detail') detail: string | undefined,
    @CurrentActor() actor: Actor,
  ) {
    return this.patientsService.getById(id, detail === 'full', actor);
  }

  @RegistryAdminOnly()
  @Post(':id/merge')
  merge(
    @Param('id') id: string,
    @Body() dto: MergePatientDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.patientsService.merge(id, dto.intoPatientId, actor);
  }
}
