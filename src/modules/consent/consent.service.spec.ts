import { ConsentService } from './consent.service';
import { Actor } from '../common/actor/actor.types';

describe('ConsentService.listForOrganization', () => {
  const buildService = (grants: unknown[]) => {
    const prisma = {
      consentGrant: {
        findMany: jest.fn().mockResolvedValue(grants),
      },
    };
    const service = new ConsentService(prisma as any, {} as any);
    return { service, prisma };
  };

  const staffActor: Actor = {
    type: 'STAFF_USER',
    staffUserId: 'staff-1',
    organizationId: 'org-1',
    roles: ['ADMIN'],
    isRegistryAdmin: false,
  };

  it("scopes the query to the caller's own organization as FACILITY grantee", async () => {
    const { service, prisma } = buildService([]);

    await service.listForOrganization(staffActor);

    expect(prisma.consentGrant.findMany).toHaveBeenCalledWith({
      where: { granteeType: 'FACILITY', granteeId: 'org-1' },
      orderBy: { grantedAt: 'desc' },
    });
  });

  it('returns the grants as-is', async () => {
    const grants = [{ id: 'grant-1' }, { id: 'grant-2' }];
    const { service } = buildService(grants);

    const result = await service.listForOrganization(staffActor);

    expect(result).toEqual(grants);
  });

  it('rejects a PATIENT actor — there is no per-patient use for this endpoint', async () => {
    const { service } = buildService([]);

    await expect(
      service.listForOrganization({ type: 'PATIENT', patientId: 'patient-1' }),
    ).rejects.toThrow('Not permitted');
  });

  it('rejects a SERVICE_CREDENTIAL actor', async () => {
    const { service } = buildService([]);

    await expect(
      service.listForOrganization({
        type: 'SERVICE_CREDENTIAL',
        credentialId: 'cred-1',
        organizationId: 'org-1',
        scope: ['CONSENT_VERIFY'],
      }),
    ).rejects.toThrow('Not permitted');
  });
});
