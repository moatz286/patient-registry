import { Injectable } from '@nestjs/common';
import { ActorType, AuditOutcome, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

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
}
