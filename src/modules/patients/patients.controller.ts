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
import { QrExchangeDto } from './dto/qr-exchange.dto';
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
    return this.patientsService.getSelf(actor.patientId);
  }

  // Patient-initiated only — a facility never mints a code on a patient's
  // behalf. Throttled generously above the OTP-style limits since a patient
  // regenerating an expired code while waiting at a reception desk is a
  // normal, not abusive, pattern.
  @RequireActorType('PATIENT')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('me/qr-token')
  mintQrToken(@CurrentActor() actor: Actor) {
    if (actor.type !== 'PATIENT') {
      throw new ForbiddenException('Not permitted');
    }
    return this.patientsService.mintQrToken(actor.patientId);
  }

  @RequireActorType('PATIENT')
  @Post('me/fcm-token')
  registerFcmToken(@Body('token') token: string, @CurrentActor() actor: Actor) {
    if (actor.type !== 'PATIENT') {
      throw new ForbiddenException('Not permitted');
    }
    return this.patientsService.registerFcmToken(actor.patientId, token);
  }

  // Service-to-service only, same shape as lookup/verify-phone above — see
  // require-scope.decorator.ts's note on why RequireScope must be paired
  // with a SERVICE_CREDENTIAL-only RequireActorType to mean anything.
  @RequireActorType('SERVICE_CREDENTIAL')
  @RequireScope('PATIENT_QR_EXCHANGE')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('qr-exchange')
  qrExchange(@Body() dto: QrExchangeDto, @CurrentActor() actor: Actor) {
    return this.patientsService.redeemQrToken(dto.code, actor);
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
