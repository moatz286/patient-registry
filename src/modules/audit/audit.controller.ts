import { Controller, Get, Query } from '@nestjs/common';
import { AuditLogService } from './audit-log.service';
import { QueryAuditLogDto } from './dto/query-audit-log.dto';
import { RegistryAdminOnly } from '../common/decorators/registry-admin-only.decorator';

@Controller('audit')
export class AuditController {
  constructor(private readonly auditLog: AuditLogService) {}

  // Audit review is a registry-admin-only capability (see ARCHITECTURE.md
  // §2's trust boundaries) — never exposed to an org's own staff, who could
  // otherwise see other organizations' activity.
  @RegistryAdminOnly()
  @Get()
  query(@Query() dto: QueryAuditLogDto) {
    return this.auditLog.query(dto);
  }
}
