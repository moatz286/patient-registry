import { AuthService } from './auth.service';

describe('AuthService.getMe', () => {
  const buildService = (staffUser: Record<string, unknown> | null) => {
    const prisma = {
      staffUser: {
        findUniqueOrThrow: jest.fn().mockImplementation(() => {
          if (!staffUser) throw new Error('No StaffUser found');
          return Promise.resolve(staffUser);
        }),
      },
    };
    const service = new AuthService(
      prisma as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    return { service, prisma };
  };

  it('returns the staff profile shaped for a userinfo response', async () => {
    const { service, prisma } = buildService({
      id: 'staff-1',
      email: 'admin@example.com',
      roles: ['ADMIN'],
      isRegistryAdmin: true,
      organization: {
        id: 'org-1',
        name: 'Test Org',
        orgType: 'TELERADIOLOGY',
        status: 'ACTIVE',
      },
    });

    const result = await service.getMe('staff-1');

    expect(prisma.staffUser.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'staff-1' },
      include: {
        organization: {
          select: { id: true, name: true, orgType: true, status: true },
        },
      },
    });
    expect(result).toEqual({
      staffUserId: 'staff-1',
      email: 'admin@example.com',
      roles: ['ADMIN'],
      isRegistryAdmin: true,
      organization: {
        id: 'org-1',
        name: 'Test Org',
        orgType: 'TELERADIOLOGY',
        status: 'ACTIVE',
      },
    });
  });

  it('never returns passwordHash or other fields outside the userinfo shape', async () => {
    const { service } = buildService({
      id: 'staff-1',
      email: 'admin@example.com',
      passwordHash: 'super-secret-hash',
      roles: ['ADMIN'],
      isRegistryAdmin: false,
      organization: {
        id: 'org-1',
        name: 'Test Org',
        orgType: 'LAB',
        status: 'ACTIVE',
      },
    });

    const result = await service.getMe('staff-1');

    expect(result).not.toHaveProperty('passwordHash');
    expect(Object.keys(result).sort()).toEqual(
      [
        'email',
        'isRegistryAdmin',
        'organization',
        'roles',
        'staffUserId',
      ].sort(),
    );
  });

  it('propagates a not-found error rather than returning a partial profile', async () => {
    const { service } = buildService(null);

    await expect(service.getMe('missing-staff')).rejects.toThrow(
      'No StaffUser found',
    );
  });
});

describe('AuthService token exchange — provisioning a staff user', () => {
  const ORG = 'org-1';
  const payload = { sub: 'sudarad-user-1', email: 'twilight@gmail.com' } as any;

  const build = (opts: { bySubject?: any; byEmail?: any } = {}) => {
    const prisma: any = {
      staffUser: {
        findUnique: jest.fn().mockImplementation(({ where }: any) => {
          if (where.organizationId_externalSubject)
            return Promise.resolve(opts.bySubject ?? null);
          if (where.email) return Promise.resolve(opts.byEmail ?? null);
          return Promise.resolve(null);
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({ id: 'new-staff' }),
      },
    };
    const auditLog = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new AuthService(
      prisma,
      {} as any,
      auditLog as any,
      {} as any,
      {} as any,
    );
    const run = () => (service as any).findOrProvisionStaffUser(ORG, payload);
    return { prisma, auditLog, run };
  };

  const legacy = (over: any = {}) => ({
    id: 'legacy-1',
    organizationId: ORG,
    email: 'twilight@gmail.com',
    externalSubject: null,
    roles: ['INTAKE_CLERK'],
    isActive: true,
    isRegistryAdmin: false,
    ...over,
  });

  it('returns the record already linked to this subject', async () => {
    const { run, prisma } = build({ bySubject: { id: 'linked' } });
    await expect(run()).resolves.toEqual({ id: 'linked' });
    expect(prisma.staffUser.create).not.toHaveBeenCalled();
  });

  it('adopts a legacy same-org record with the same email instead of failing on the unique email', async () => {
    const { run, prisma } = build({ byEmail: legacy() });
    const out = await run();
    expect(out.id).toBe('legacy-1');
    expect(out.externalSubject).toBe('sudarad-user-1');
    expect(prisma.staffUser.updateMany).toHaveBeenCalledWith({
      where: { id: 'legacy-1', externalSubject: null }, // compare-and-set
      data: { externalSubject: 'sudarad-user-1' },
    });
    expect(prisma.staffUser.create).not.toHaveBeenCalled();
  });

  it.each([
    ['an ADMIN account', legacy({ roles: ['ADMIN'] })],
    ['a registry-admin account', legacy({ isRegistryAdmin: true })],
    [
      'an account bound to a different subject',
      legacy({ externalSubject: 'someone-else' }),
    ],
    ['a deactivated account', legacy({ isActive: false })],
    ['another organization’s account', legacy({ organizationId: 'org-2' })],
  ])(
    'refuses to adopt %s (409, audited), never elevating or hijacking',
    async (_n, existing) => {
      const { run, prisma, auditLog } = build({ byEmail: existing });
      await expect(run()).rejects.toThrow('already uses this email');
      expect(prisma.staffUser.updateMany).not.toHaveBeenCalled();
      expect(prisma.staffUser.create).not.toHaveBeenCalled();
      expect(auditLog.record).toHaveBeenCalledWith(
        expect.objectContaining({
          outcome: 'DENY',
          metadata: { reason: 'EMAIL_ALREADY_IN_USE' },
        }),
      );
    },
  );

  it('a lost compare-and-set race is a conflict, not a silent double-claim', async () => {
    const { run, prisma } = build({ byEmail: legacy() });
    prisma.staffUser.updateMany.mockResolvedValue({ count: 0 });
    await expect(run()).rejects.toThrow('claimed concurrently');
  });

  it('creates a brand-new INTAKE_CLERK when nothing exists (never elevated)', async () => {
    const { run, prisma } = build();
    await run();
    expect(prisma.staffUser.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organizationId: ORG,
        externalSubject: 'sudarad-user-1',
        email: 'twilight@gmail.com',
        roles: ['INTAKE_CLERK'],
      }),
    });
  });
});
