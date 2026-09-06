import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard } from '@nestjs/throttler';
import { ActorAuthGuard } from './actor-auth.guard';
import { OrgStatusGuard } from './org-status.guard';
import { AuthorizationGuard } from './authorization.guard';

// Order matters: rate-limit before spending effort on auth, resolve identity,
// then org status, then role/scope authorization.
@Module({
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: ActorAuthGuard },
    { provide: APP_GUARD, useClass: OrgStatusGuard },
    { provide: APP_GUARD, useClass: AuthorizationGuard },
  ],
})
export class GuardsModule {}
