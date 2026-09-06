import { Global, Module } from '@nestjs/common';
import { LockoutService } from './lockout.service';

@Global()
@Module({
  providers: [LockoutService],
  exports: [LockoutService],
})
export class LockoutModule {}
