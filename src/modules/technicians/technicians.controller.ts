import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Patch,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { TechniciansService } from './technicians.service';
import { CreateTechnicianDto } from './dto/create-technician.dto';
import { RequestTechnicianOtpDto } from './dto/request-technician-otp.dto';
import { VerifyTechnicianOtpDto } from './dto/verify-technician-otp.dto';
import { UpdateTechnicianLocationDto } from './dto/update-technician-location.dto';
import { UpdateTechnicianAvailabilityDto } from './dto/update-technician-availability.dto';
import { UpdateTechnicianEquipmentDto } from './dto/update-technician-equipment.dto';
import { Public } from '../common/decorators/public.decorator';
import { RequireActorType } from '../common/decorators/require-actor-type.decorator';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { Actor } from '../common/actor/actor.types';

@Controller('technicians')
export class TechniciansController {
  constructor(private readonly technicians: TechniciansService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  @Post('signup')
  signup(@Body() dto: CreateTechnicianDto) {
    return this.technicians.signup(dto);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('otp/request')
  requestOtp(@Body() dto: RequestTechnicianOtpDto) {
    return this.technicians.requestOtp(dto.phone);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('otp/verify')
  verifyOtp(@Body() dto: VerifyTechnicianOtpDto) {
    return this.technicians.verifyOtp(dto.phone, dto.code);
  }

  @RequireActorType('TECHNICIAN')
  @Get('me')
  getSelf(@CurrentActor() actor: Actor) {
    if (actor.type !== 'TECHNICIAN')
      throw new ForbiddenException('Not permitted');
    return this.technicians.getSelf(actor.technicianId);
  }

  @RequireActorType('TECHNICIAN')
  @Patch('me/availability')
  updateAvailability(
    @Body() dto: UpdateTechnicianAvailabilityDto,
    @CurrentActor() actor: Actor,
  ) {
    if (actor.type !== 'TECHNICIAN')
      throw new ForbiddenException('Not permitted');
    return this.technicians.updateAvailability(
      actor.technicianId,
      dto.isAvailable,
    );
  }

  @RequireActorType('TECHNICIAN')
  @Patch('me/equipment')
  updateEquipment(
    @Body() dto: UpdateTechnicianEquipmentDto,
    @CurrentActor() actor: Actor,
  ) {
    if (actor.type !== 'TECHNICIAN')
      throw new ForbiddenException('Not permitted');
    return this.technicians.updateEquipment(
      actor.technicianId,
      dto.hasPortableScanner,
    );
  }

  @RequireActorType('TECHNICIAN')
  @Patch('me/location')
  updateLocation(
    @Body() dto: UpdateTechnicianLocationDto,
    @CurrentActor() actor: Actor,
  ) {
    if (actor.type !== 'TECHNICIAN')
      throw new ForbiddenException('Not permitted');
    return this.technicians.updateLocation(
      actor.technicianId,
      dto.lat,
      dto.lng,
    );
  }

  @RequireActorType('TECHNICIAN')
  @Post('me/fcm-token')
  registerFcmToken(@Body('token') token: string, @CurrentActor() actor: Actor) {
    if (actor.type !== 'TECHNICIAN')
      throw new ForbiddenException('Not permitted');
    return this.technicians.registerFcmToken(actor.technicianId, token);
  }
}
