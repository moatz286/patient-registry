import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Patch,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { HomeVisitRequestsService } from './home-visit-requests.service';
import { HomeVisitDispatchService } from './home-visit-dispatch.service';
import { CreateHomeVisitRequestDto } from './dto/create-home-visit-request.dto';
import { RespondToOfferDto } from './dto/respond-to-offer.dto';
import { UpdateVisitProgressDto } from './dto/update-visit-progress.dto';
import { CancelHomeVisitRequestDto } from './dto/cancel-home-visit-request.dto';
import { RateHomeVisitDto } from './dto/rate-home-visit.dto';
import { RequireActorType } from '../common/decorators/require-actor-type.decorator';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { Actor } from '../common/actor/actor.types';

const MAX_RESULT_UPLOAD_BYTES = 25 * 1024 * 1024;

@Controller('home-visits')
export class HomeVisitsController {
  constructor(
    private readonly requests: HomeVisitRequestsService,
    private readonly dispatch: HomeVisitDispatchService,
  ) {}

  // `offers/mine` and `offers/:offerId/respond` are two- and three-segment
  // paths, so they never collide with the single-segment `:id` routes below
  // regardless of declaration order — unlike the `me`-before-`:id` ordering
  // elsewhere in this codebase, no special ordering is needed here.
  @RequireActorType('TECHNICIAN')
  @Get('offers/mine')
  listMyOffers(@CurrentActor() actor: Actor) {
    if (actor.type !== 'TECHNICIAN')
      throw new ForbiddenException('Not permitted');
    return this.dispatch.listPendingOffersForTechnician(actor.technicianId);
  }

  @RequireActorType('TECHNICIAN')
  @Post('offers/:offerId/respond')
  respondToOffer(
    @Param('offerId') offerId: string,
    @Body() dto: RespondToOfferDto,
    @CurrentActor() actor: Actor,
  ) {
    if (actor.type !== 'TECHNICIAN')
      throw new ForbiddenException('Not permitted');
    return this.dispatch.respondToOffer(
      offerId,
      dto.accept,
      actor.technicianId,
    );
  }

  @RequireActorType('PATIENT', 'STAFF_USER')
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @Post()
  create(@Body() dto: CreateHomeVisitRequestDto, @CurrentActor() actor: Actor) {
    return this.requests.create(dto, actor);
  }

  @RequireActorType('PATIENT', 'STAFF_USER', 'TECHNICIAN')
  @Get()
  listMine(@CurrentActor() actor: Actor) {
    return this.requests.listMine(actor);
  }

  @RequireActorType('PATIENT', 'STAFF_USER', 'TECHNICIAN')
  @Get(':id')
  findOne(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.requests.findOne(id, actor);
  }

  @RequireActorType('PATIENT', 'STAFF_USER', 'TECHNICIAN')
  @Post(':id/cancel')
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelHomeVisitRequestDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.requests.cancel(id, dto.reason, actor);
  }

  @RequireActorType('PATIENT')
  @Post(':id/rate')
  rate(
    @Param('id') id: string,
    @Body() dto: RateHomeVisitDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.requests.rate(id, dto.rating, dto.comment, actor);
  }

  @RequireActorType('TECHNICIAN')
  @Patch(':id/progress')
  updateProgress(
    @Param('id') id: string,
    @Body() dto: UpdateVisitProgressDto,
    @CurrentActor() actor: Actor,
  ) {
    if (actor.type !== 'TECHNICIAN')
      throw new ForbiddenException('Not permitted');
    return this.requests.updateProgress(id, dto.status, actor.technicianId);
  }

  @RequireActorType('TECHNICIAN')
  @Throttle({ default: { limit: 30, ttl: 3_600_000 } })
  @Post(':id/results')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_RESULT_UPLOAD_BYTES } }),
  )
  uploadResults(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentActor() actor: Actor,
  ) {
    if (actor.type !== 'TECHNICIAN')
      throw new ForbiddenException('Not permitted');
    if (!file) throw new BadRequestException('No file uploaded');
    return this.requests.uploadResults(id, actor.technicianId, file);
  }

  @RequireActorType('PATIENT', 'STAFF_USER', 'TECHNICIAN')
  @Get(':id/results')
  listResults(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.requests.listResultUrls(id, actor);
  }
}
