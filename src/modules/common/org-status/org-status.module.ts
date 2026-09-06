import { Global, Module } from '@nestjs/common';
import { OrgStatusService } from './org-status.service';

@Global()
@Module({
  providers: [OrgStatusService],
  exports: [OrgStatusService],
})
export class OrgStatusModule {}
