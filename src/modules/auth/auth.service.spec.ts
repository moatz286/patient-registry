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
