import { Injectable } from '@nestjs/common';
import { ActorType, AuditOutcome, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { QueryAuditLogDto } from './dto/query-audit-log.dto';

export interface AuditEntry {
  actorType: ActorType;
  actorId?: string;
  organizationId?: string;
  action: string;
  targetPatientId?: string;
  outcome: AuditOutcome;
  metadata?: Prisma.InputJsonValue;
}

/** Writes to AccessAuditLog — an append-only table (see the
 *  lock_down_access_audit_log migration). This is the only place the
 *  service writes to that table; there is no update/delete counterpart. */
@Injectable()
export class AuditLogService {
  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntry): Promise<void> {
    await this.prisma.accessAuditLog.create({
      data: {
        actorType: entry.actorType,
        actorId: entry.actorId,
        organizationId: entry.organizationId,
        action: entry.action,
        targetPatientId: entry.targetPatientId,
        outcome: entry.outcome,
        metadata: entry.metadata,
      },
    });
  }

  /** Registry-admin read path — the console's audit review screen. Offset
   *  pagination is deliberate: this is a low-QPS admin-only query, filtered
   *  by the indexed columns (occurredAt/organizationId/targetPatientId), not
   *  a hot path that needs keyset pagination. */
  async query(dto: QueryAuditLogDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 50;

    const where: Prisma.AccessAuditLogWhereInput = {
      organizationId: dto.organizationId,
      actorType: dto.actorType,
      outcome: dto.outcome,
      action: dto.action,
      targetPatientId: dto.targetPatientId,
    };

    const [entries, total] = await Promise.all([
      this.prisma.accessAuditLog.findMany({
        where,
        orderBy: { occurredAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.accessAuditLog.count({ where }),
    ]);

    return { entries, total, page, limit };
  }
}
