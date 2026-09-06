import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { Actor } from '../common/actor/actor.types';
import { DuplicateResolution } from './dto/resolve-duplicate.dto';

@Injectable()
export class DuplicatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
  ) {}

  async listPending() {
    return this.prisma.duplicateCandidate.findMany({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
    });
  }

  async resolve(id: string, status: DuplicateResolution, admin: Actor) {
    const candidate = await this.prisma.duplicateCandidate.findUnique({
      where: { id },
    });
    if (!candidate)
      throw new NotFoundException('Duplicate candidate not found');

    const updated = await this.prisma.duplicateCandidate.update({
      where: { id },
      data: {
        status,
        reviewedById:
          admin.type === 'STAFF_USER' ? admin.staffUserId : undefined,
        reviewedAt: new Date(),
      },
    });

    await this.auditLog.record({
      actorType: 'STAFF_USER',
      actorId: admin.type === 'STAFF_USER' ? admin.staffUserId : undefined,
      action: 'DUPLICATE_CANDIDATE_RESOLVED',
      outcome: 'ALLOW',
      metadata: { candidateId: id, status },
    });

    return updated;
  }
}
