import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Post,
} from '@nestjs/common';
import { ForbiddenException } from '@nestjs/common';
import { ConsentService } from './consent.service';
import { ConsentVerificationService } from './consent-verification.service';
import { CreateConsentDto } from './dto/create-consent.dto';
import { VerifyConsentDto } from './dto/verify-consent.dto';
import { RequireActorType } from '../common/decorators/require-actor-type.decorator';
import { RequireScope } from '../common/decorators/require-scope.decorator';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { Actor } from '../common/actor/actor.types';

@Controller('consent')
export class ConsentController {
  constructor(
    private readonly consentService: ConsentService,
    private readonly consentVerification: ConsentVerificationService,
  ) {}

  @RequireActorType('STAFF_USER', 'PATIENT')
  @Post()
  create(@Body() dto: CreateConsentDto, @CurrentActor() actor: Actor) {
    return this.consentService.create(dto, actor);
  }

  // A facility's own view of the consent it holds — scoped to the caller's
  // organization as grantee, never client-suppliable.
  @RequireActorType('STAFF_USER')
  @Get()
  listForOrganization(@CurrentActor() actor: Actor) {
    return this.consentService.listForOrganization(actor);
  }

  @Delete(':id')
  revoke(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.consentService.revoke(id, actor);
  }

  @Get(':patientId')
  listForPatient(
    @Param('patientId') patientId: string,
    @CurrentActor() actor: Actor,
  ) {
    return this.consentService.listForPatient(patientId, actor);
  }

  // The gate every downstream service calls. Never cached — see
  // ARCHITECTURE.md §4.
  @RequireActorType('STAFF_USER', 'SERVICE_CREDENTIAL')
  @RequireScope('CONSENT_VERIFY')
  @Header('Cache-Control', 'no-store')
  @Post('verify')
  verify(@Body() dto: VerifyConsentDto, @CurrentActor() actor: Actor) {
    if (actor.type !== 'STAFF_USER' && actor.type !== 'SERVICE_CREDENTIAL') {
      throw new ForbiddenException('Not permitted');
    }
    return this.consentVerification.verify({
      patientId: dto.patientId,
      scope: dto.scope,
      granteeType: 'FACILITY',
      granteeId: actor.organizationId,
      requestedByActorType: actor.type,
      requestedByActorId:
        actor.type === 'STAFF_USER' ? actor.staffUserId : actor.credentialId,
      requestedByOrganizationId: actor.organizationId,
    });
  }
}
