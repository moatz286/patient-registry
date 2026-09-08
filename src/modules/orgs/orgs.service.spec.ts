import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { OrgsService } from './orgs.service';
import { Actor } from '../common/actor/actor.types';

describe('OrgsService.updateStaffRoles / listStaff', () => {
  const admin: Actor = {
    type: 'STAFF_USER',
    staffUserId: 'admin-1',
    organizationId: 'org-1',
    roles: ['ADMIN'],
    isRegistryAdmin: false,
  };

  const otherOrgAdmin: Actor = { ...admin, organizationId: 'org-2' };

  const org = { id: 'org-1', orgType: 'HOSPITAL' as const };
  const target = { id: 'staff-2', organizationId: 'org-1' };

  const buildService = (
    overrides: {
      remainingAdmins?: number;
      organization?: typeof org | null;
      staffUser?: typeof target | null;
    } = {},
  ) => {
    const prisma = {
      organization: {
        findUnique: jest.fn().mockResolvedValue(overrides.organization ?? org),
      },
      staffUser: {
        findUnique: jest
          .fn()
          .mockResolvedValue(
            overrides.staffUser === undefined ? target : overrides.staffUser,
          ),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(overrides.remainingAdmins ?? 1),
        update: jest
          .fn()
          .mockImplementation(({ data }: { data: { roles: string[] } }) => ({
            id: 'staff-2',
            email: 's2@example.com',
            roles: data.roles,
          })),
      },
    };
    const auditLog = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new OrgsService(prisma as any, auditLog as any);
    return { service, prisma, auditLog };
  };

  it('rejects a role not on the org-type allowlist', async () => {
    const { service } = buildService();
    await expect(
      service.updateStaffRoles(
        'org-1',
        'staff-2',
        { roles: ['NOT_A_REAL_ROLE'] },
        admin,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects removing the last admin from an organization', async () => {
    const { service } = buildService({ remainingAdmins: 0 });
    await expect(
      service.updateStaffRoles(
        'org-1',
        'staff-2',
        { roles: ['INTAKE_CLERK'] },
        admin,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('allows demoting an admin when another admin remains', async () => {
    const { service, auditLog } = buildService({ remainingAdmins: 1 });
    const result = await service.updateStaffRoles(
      'org-1',
      'staff-2',
      { roles: ['INTAKE_CLERK'] },
      admin,
    );
    expect(result.roles).toEqual(['INTAKE_CLERK']);
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'STAFF_ROLES_UPDATED' }),
    );
  });

  it('allows granting an elevated role explicitly', async () => {
    const { service } = buildService();
    const result = await service.updateStaffRoles(
      'org-1',
      'staff-2',
      { roles: ['ADMIN', 'CONSENT_MANAGER'] },
      admin,
    );
    expect(result.roles).toEqual(['ADMIN', 'CONSENT_MANAGER']);
  });

  it('rejects a caller acting outside their own organization', async () => {
    const { service } = buildService();
    await expect(
      service.updateStaffRoles(
        'org-1',
        'staff-2',
        { roles: ['ADMIN'] },
        otherOrgAdmin,
      ),
    ).rejects.toThrow();
  });

  it('404s when the target staff user is not in this organization', async () => {
    const { service } = buildService({ staffUser: null });
    await expect(
      service.updateStaffRoles('org-1', 'staff-2', { roles: ['ADMIN'] }, admin),
    ).rejects.toThrow(NotFoundException);
  });
});
