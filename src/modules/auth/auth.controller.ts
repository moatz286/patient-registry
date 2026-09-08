import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { TokenExchangeDto } from './dto/token-exchange.dto';
import { Public } from '../common/decorators/public.decorator';
import { RequireActorType } from '../common/decorators/require-actor-type.decorator';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { Actor } from '../common/actor/actor.types';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  // Userinfo-style self-lookup for a StaffUser session — same pattern as the
  // registry's GET /patients/me. Without this, a frontend has no way to
  // learn its own organizationId/roles after login (the staff JWT carries
  // only { sub, actorType }), which every org-scoped screen needs.
  @RequireActorType('STAFF_USER')
  @Get('me')
  me(@CurrentActor() actor: Actor) {
    if (actor.type !== 'STAFF_USER') {
      throw new ForbiddenException('Not permitted');
    }
    return this.authService.getMe(actor.staffUserId);
  }

  // Not @Public() — the caller must present a valid ServiceCredential
  // (Basic auth), which ActorAuthGuard + OrgStatusGuard resolve and check
  // before this handler ever runs.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('token-exchange')
  tokenExchange(@Body() dto: TokenExchangeDto, @CurrentActor() actor: Actor) {
    return this.authService.tokenExchange(dto, actor);
  }
}
