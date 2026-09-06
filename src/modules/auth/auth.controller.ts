import { Body, Controller, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { TokenExchangeDto } from './dto/token-exchange.dto';
import { Public } from '../common/decorators/public.decorator';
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

  // Not @Public() — the caller must present a valid ServiceCredential
  // (Basic auth), which ActorAuthGuard + OrgStatusGuard resolve and check
  // before this handler ever runs.
  @Post('token-exchange')
  tokenExchange(@Body() dto: TokenExchangeDto, @CurrentActor() actor: Actor) {
    return this.authService.tokenExchange(dto, actor);
  }
}
