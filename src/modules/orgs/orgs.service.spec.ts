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

describe('OrgsService.createOrgStaff', () => {
  const registryAdmin: Actor = {
    type: 'STAFF_USER',
    staffUserId: 'registry-admin-1',
    organizationId: 'registry-org',
    roles: ['ADMIN'],
    isRegistryAdmin: true,
  };
  const org = { id: 'org-1', orgType: 'HOSPITAL' as const };

  const buildService = (
    overrides: { organization?: typeof org | null; existingStaff?: any } = {},
  ) => {
    const prisma = {
      organization: {
        findUnique: jest
          .fn()
          .mockResolvedValue(
            overrides.organization === undefined ? org : overrides.organization,
          ),
      },
      staffUser: {
        findUnique: jest
          .fn()
          .mockResolvedValue(
            overrides.existingStaff === undefined
              ? null
              : overrides.existingStaff,
          ),
        create: jest
          .fn()
          .mockImplementation(
            ({ data }: { data: { email: string; roles: string[] } }) => ({
              id: 'new-staff-1',
              email: data.email,
              roles: data.roles,
            }),
          ),
        update: jest
          .fn()
          .mockImplementation(({ data }: { data: { roles: string[] } }) => ({
            id: 'existing-staff-1',
            email: 'admin@sudarad.io',
            roles: data.roles,
          })),
      },
    };
    const auditLog = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new OrgsService(prisma as any, auditLog as any);
    return { service, prisma, auditLog };
  };

  it('creates a fresh ORG_ADMIN staff user when none exists for this email', async () => {
    const { service, prisma, auditLog } = buildService();
    const result = await service.createOrgStaff(
      'org-1',
      { email: 'admin@sudarad.io', password: 'a-strong-password-1' },
      registryAdmin,
    );
    expect(result.roles).toEqual(['ADMIN']);
    expect(prisma.staffUser.create).toHaveBeenCalled();
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'STAFF_CREATED_BY_REGISTRY_ADMIN' }),
    );
  });

  it('resets the password of an existing staff user in the same org instead of erroring', async () => {
    const { service, prisma, auditLog } = buildService({
      existingStaff: {
        id: 'existing-staff-1',
        organizationId: 'org-1',
        email: 'admin@sudarad.io',
      },
    });
    const result = await service.createOrgStaff(
      'org-1',
      { email: 'admin@sudarad.io', password: 'a-strong-password-1' },
      registryAdmin,
    );
    expect(result.id).toBe('existing-staff-1');
    expect(prisma.staffUser.update).toHaveBeenCalled();
    expect(prisma.staffUser.create).not.toHaveBeenCalled();
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'STAFF_PASSWORD_RESET_BY_REGISTRY_ADMIN',
      }),
    );
  });

  it('rejects when the email already belongs to a staff user in a different organization', async () => {
    const { service } = buildService({
      existingStaff: {
        id: 'other-staff',
        organizationId: 'org-2',
        email: 'admin@sudarad.io',
      },
    });
    await expect(
      service.createOrgStaff(
        'org-1',
        { email: 'admin@sudarad.io', password: 'a-strong-password-1' },
        registryAdmin,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects a role not on the target org-type allowlist', async () => {
    const { service } = buildService();
    await expect(
      service.createOrgStaff(
        'org-1',
        {
          email: 'admin@sudarad.io',
          password: 'a-strong-password-1',
          roles: ['NOT_A_REAL_ROLE'],
        },
        registryAdmin,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('404s when the target organization does not exist', async () => {
    const { service } = buildService({ organization: null });
    await expect(
      service.createOrgStaff(
        'org-1',
        { email: 'admin@sudarad.io', password: 'a-strong-password-1' },
        registryAdmin,
      ),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('OrgsService.updateCredentialScope', () => {
  const admin: Actor = {
    type: 'STAFF_USER',
    staffUserId: 'admin-1',
    organizationId: 'org-1',
    roles: ['ADMIN'],
    isRegistryAdmin: false,
  };
  const otherOrgAdmin: Actor = { ...admin, organizationId: 'org-2' };
  const credential = {
    id: 'cred-1',
    organizationId: 'org-1',
    clientId: 'client-1',
    scope: ['PATIENT_LOOKUP'],
    revokedAt: null as Date | null,
  };

  const buildService = (
    overrides: { credential?: typeof credential | null } = {},
  ) => {
    const prisma = {
      serviceCredential: {
        findUnique: jest
          .fn()
          .mockResolvedValue(
            overrides.credential === undefined
              ? credential
              : overrides.credential,
          ),
        update: jest
          .fn()
          .mockImplementation(({ data }: { data: { scope: string[] } }) => ({
            id: 'cred-1',
            clientId: 'client-1',
            scope: data.scope,
          })),
      },
    };
    const auditLog = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new OrgsService(prisma as any, auditLog as any);
    return { service, prisma, auditLog };
  };

  it('adds a new scope to an existing credential without touching its secret', async () => {
    const { service, prisma, auditLog } = buildService();
    const result = await service.updateCredentialScope(
      'org-1',
      'cred-1',
      { scope: ['PATIENT_LOOKUP', 'PATIENT_PHONE_VERIFY'] },
      admin,
    );
    expect(result.scope).toEqual(['PATIENT_LOOKUP', 'PATIENT_PHONE_VERIFY']);
    expect(prisma.serviceCredential.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cred-1' },
        data: { scope: ['PATIENT_LOOKUP', 'PATIENT_PHONE_VERIFY'] },
      }),
    );
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'CREDENTIAL_SCOPE_UPDATED' }),
    );
  });

  it('rejects an unrecognized scope value', async () => {
    const { service } = buildService();
    await expect(
      service.updateCredentialScope(
        'org-1',
        'cred-1',
        { scope: ['NOT_A_REAL_SCOPE'] } as any,
        admin,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects updating a revoked credential', async () => {
    const { service } = buildService({
      credential: { ...credential, revokedAt: new Date() },
    });
    await expect(
      service.updateCredentialScope(
        'org-1',
        'cred-1',
        { scope: ['PATIENT_LOOKUP'] },
        admin,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('404s when the credential does not belong to this organization', async () => {
    const { service } = buildService({ credential: null });
    await expect(
      service.updateCredentialScope(
        'org-1',
        'cred-1',
        { scope: ['PATIENT_LOOKUP'] },
        admin,
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('rejects a caller acting outside their own organization', async () => {
    const { service } = buildService();
    await expect(
      service.updateCredentialScope(
        'org-1',
        'cred-1',
        { scope: ['PATIENT_LOOKUP'] },
        otherOrgAdmin,
      ),
    ).rejects.toThrow();
  });
});
