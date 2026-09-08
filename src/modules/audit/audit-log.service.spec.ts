import { AuditLogService } from './audit-log.service';

describe('AuditLogService.query', () => {
  const buildService = (entries: unknown[], total: number) => {
    const prisma = {
      accessAuditLog: {
        findMany: jest.fn().mockResolvedValue(entries),
        count: jest.fn().mockResolvedValue(total),
      },
    };
    const service = new AuditLogService(prisma as any);
    return { service, prisma };
  };

  it('defaults to page 1 with a limit of 50, ordered newest first', async () => {
    const { service, prisma } = buildService([], 0);

    await service.query({});

    expect(prisma.accessAuditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: { occurredAt: 'desc' },
        skip: 0,
        take: 50,
      }),
    );
  });

  it('translates page/limit into the correct offset', async () => {
    const { service, prisma } = buildService([], 0);

    await service.query({ page: 3, limit: 20 });

    expect(prisma.accessAuditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 40, take: 20 }),
    );
  });

  it('passes every filter straight through to the where clause', async () => {
    const { service, prisma } = buildService([], 0);

    await service.query({
      organizationId: 'org-1',
      actorType: 'STAFF_USER',
      outcome: 'DENY',
      action: 'CONSENT_VERIFY',
      targetPatientId: 'patient-1',
    });

    expect(prisma.accessAuditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: 'org-1',
          actorType: 'STAFF_USER',
          outcome: 'DENY',
          action: 'CONSENT_VERIFY',
          targetPatientId: 'patient-1',
        },
      }),
    );
  });

  it('returns entries alongside the total count and echoed pagination', async () => {
    const entries = [{ id: 'a' }, { id: 'b' }];
    const { service } = buildService(entries, 137);

    const result = await service.query({ page: 2, limit: 10 });

    expect(result).toEqual({ entries, total: 137, page: 2, limit: 10 });
  });
});
