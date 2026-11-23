import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/public.decorator';
import { RefreshSessionDto } from './dto/refresh-session.dto';
import { PatientSessionsService } from './patient-sessions.service';

@Controller('patient-sessions')
export class PatientSessionsController {
  constructor(private readonly sessions: PatientSessionsService) {}

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(200)
  @Post('refresh')
  refresh(@Body() dto: RefreshSessionDto) {
    return this.sessions.refresh(dto.refreshToken);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('logout')
  logout(@Body() dto: RefreshSessionDto) {
    return this.sessions.logout(dto.refreshToken);
  }
}
