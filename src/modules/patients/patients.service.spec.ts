import { ForbiddenException } from '@nestjs/common';
import { PatientsService } from './patients.service';
import { Actor } from '../common/actor/actor.types';
import { sha256Hex } from '../common/crypto/hash.util';

describe('PatientsService.getById — full-detail consent gate', () => {
  const patientRow = {
    id: 'patient-1',
    mergedIntoId: null,
    nationalIdEncrypted: {},
    phoneEncrypted: {},
    name: 'Test Patient',
    dob: new Date('1990-01-01'),
    sex: 'MALE',
    idType: 'NATIONAL_ID',
    guardianRelationship: null,
    phoneVerifiedAt: null,
    createdAt: new Date(),
  };

  const buildService = (verifyResult: { allow: boolean }) => {
    const prisma = {
      patient: {
        findUnique: jest.fn().mockResolvedValue(patientRow),
      },
    };
    const auditLog = { record: jest.fn().mockResolvedValue(undefined) };
    const encryption = {
      decrypt: jest.fn().mockResolvedValue('decrypted-value'),
    };
    const consentVerification = {
      verify: jest.fn().mockResolvedValue({
        allow: verifyResult.allow,
        checkedAt: new Date(),
      }),
    };
    const service = new PatientsService(
      prisma as any,
      auditLog as any,
      encryption as any,
      consentVerification as any,
    );
    return { service, consentVerification, auditLog };
  };

  const facilityAdmin: Actor = {
    type: 'STAFF_USER',
    staffUserId: 'staff-1',
    organizationId: 'org-1',
    roles: ['ADMIN'],
    isRegistryAdmin: false,
  };

  const registryAdmin: Actor = {
    type: 'STAFF_USER',
    staffUserId: 'staff-2',
    organizationId: 'registry-org',
    roles: ['ADMIN'],
    isRegistryAdmin: true,
  };

  it('denies full detail to facility staff with no active consent grant', async () => {
    const { service, consentVerification } = buildService({ allow: false });

    await expect(
      service.getById('patient-1', true, facilityAdmin),
    ).rejects.toThrow(ForbiddenException);
    expect(consentVerification.verify).toHaveBeenCalledWith(
      expect.objectContaining({
        patientId: 'patient-1',
        granteeType: 'FACILITY',
        granteeId: 'org-1',
        scope: 'FULL_RECORD',
      }),
    );
  });

  it('allows full detail to facility staff once a consent grant exists', async () => {
    const { service } = buildService({ allow: true });

    const result = await service.getById('patient-1', true, facilityAdmin);

    expect(result).toHaveProperty('nationalId', 'decrypted-value');
  });

  it('never consults consent for a registry admin — platform oversight, not a facility', async () => {
    const { service, consentVerification } = buildService({ allow: false });

    const result = await service.getById('patient-1', true, registryAdmin);

    expect(consentVerification.verify).not.toHaveBeenCalled();
    expect(result).toHaveProperty('nationalId', 'decrypted-value');
  });

  it('never consults consent for a masked (non-full) view', async () => {
    const { service, consentVerification } = buildService({ allow: false });

    const result = await service.getById('patient-1', false, facilityAdmin);

    expect(consentVerification.verify).not.toHaveBeenCalled();
    expect(result).not.toHaveProperty('nationalId');
  });
});

describe('PatientsService.merge', () => {
  const buildService = (
    patients: Record<string, { id: string; mergedIntoId: string | null }>,
  ) => {
    const tx = {
      patient: {
        findUnique: jest.fn(({ where: { id } }: { where: { id: string } }) =>
          Promise.resolve(patients[id] ?? null),
        ),
        update: jest.fn(
          ({
            where: { id },
            data,
          }: {
            where: { id: string };
            data: Record<string, unknown>;
          }) => Promise.resolve({ ...patients[id], ...data }),
        ),
      },
    };
    const prisma = {
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(tx)),
    };
    const auditLog = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new PatientsService(
      prisma as any,
      auditLog as any,
      {} as any,
      {} as any,
    );
    return { service, tx };
  };

  const admin: Actor = {
    type: 'STAFF_USER',
    staffUserId: 'staff-1',
    organizationId: 'registry-org',
    roles: ['ADMIN'],
    isRegistryAdmin: true,
  };

  it('rejects merging a patient into itself without touching the database', async () => {
    const { service, tx } = buildService({});

    await expect(
      service.merge('patient-1', 'patient-1', admin),
    ).rejects.toThrow('Cannot merge a patient into itself');
    expect(tx.patient.findUnique).not.toHaveBeenCalled();
  });

  it('rejects merging into a survivor that has itself already been merged elsewhere', async () => {
    const { service } = buildService({
      'patient-1': { id: 'patient-1', mergedIntoId: null },
      'patient-2': { id: 'patient-2', mergedIntoId: 'patient-3' },
    });

    await expect(
      service.merge('patient-1', 'patient-2', admin),
    ).rejects.toThrow('Target patient has itself been merged elsewhere');
  });

  it('rejects re-merging a loser that has already been merged elsewhere', async () => {
    const { service } = buildService({
      'patient-1': { id: 'patient-1', mergedIntoId: 'patient-9' },
      'patient-2': { id: 'patient-2', mergedIntoId: null },
    });

    await expect(
      service.merge('patient-1', 'patient-2', admin),
    ).rejects.toThrow('Source patient has already been merged elsewhere');
  });

  it('sets mergedIntoId on the loser, keeping the survivor untouched', async () => {
    const { service, tx } = buildService({
      'patient-1': { id: 'patient-1', mergedIntoId: null },
      'patient-2': { id: 'patient-2', mergedIntoId: null },
    });

    const result = await service.merge('patient-1', 'patient-2', admin);

    expect(tx.patient.update).toHaveBeenCalledWith({
      where: { id: 'patient-1' },
      data: { mergedIntoId: 'patient-2' },
    });
    expect(result).toEqual({ mergedId: 'patient-1', survivorId: 'patient-2' });
  });
});

describe('PatientsService.resolveLive — cycle guard', () => {
  it('throws rather than looping forever if the merge chain somehow cycles', async () => {
    const patients: Record<
      string,
      { id: string; mergedIntoId: string | null }
    > = {
      a: { id: 'a', mergedIntoId: 'b' },
      b: { id: 'b', mergedIntoId: 'a' },
    };
    const prisma = {
      patient: {
        findUnique: jest.fn(({ where: { id } }: { where: { id: string } }) =>
          Promise.resolve(patients[id] ?? null),
        ),
      },
    };
    const service = new PatientsService(
      prisma as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await expect(
      service.resolveLive(
        patients.a as unknown as Parameters<typeof service.resolveLive>[0],
      ),
    ).rejects.toThrow(/cycle detected/);
  });
});

describe('PatientsService.verifyPhone — national-ID-squatting mitigation', () => {
  const credentialActor: Actor = {
    type: 'SERVICE_CREDENTIAL',
    credentialId: 'cred-1',
    organizationId: 'org-1',
    scope: ['PATIENT_PHONE_VERIFY'],
  };

  const buildService = (
    patientRow: {
      id: string;
      mergedIntoId: string | null;
      phoneHash: string;
      phoneVerifiedAt: Date | null;
    } | null,
  ) => {
    const prisma = {
      patient: {
        findUnique: jest.fn().mockResolvedValue(patientRow),
      },
    };
    const auditLog = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new PatientsService(
      prisma as any,
      auditLog as any,
      {} as any,
      {} as any,
    );
    return { service, auditLog };
  };

  it('returns UNKNOWN when no patient exists for this national ID', async () => {
    const { service, auditLog } = buildService(null);
    const result = await service.verifyPhone(
      '123-4567-8901',
      '0511111111',
      credentialActor,
    );
    expect(result).toEqual({ result: 'UNKNOWN' });
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: 'ALLOW',
        metadata: { result: 'UNKNOWN' },
      }),
    );
  });

  it('returns UNKNOWN when the phone on file was never itself verified', async () => {
    const { service } = buildService({
      id: 'patient-1',
      mergedIntoId: null,
      phoneHash: sha256Hex('0511111111'),
      phoneVerifiedAt: null,
    });
    const result = await service.verifyPhone(
      '123-4567-8901',
      '0599999999',
      credentialActor,
    );
    expect(result).toEqual({ result: 'UNKNOWN' });
  });

  it('returns MATCH when the candidate phone matches a verified phone-of-record', async () => {
    const { service } = buildService({
      id: 'patient-1',
      mergedIntoId: null,
      phoneHash: sha256Hex('0511111111'),
      phoneVerifiedAt: new Date(),
    });
    const result = await service.verifyPhone(
      '123-4567-8901',
      '0511111111',
      credentialActor,
    );
    expect(result).toEqual({ result: 'MATCH' });
  });

  it('returns MISMATCH and audits it as a DENY when the phones differ', async () => {
    const { service, auditLog } = buildService({
      id: 'patient-1',
      mergedIntoId: null,
      phoneHash: sha256Hex('0511111111'),
      phoneVerifiedAt: new Date(),
    });
    const result = await service.verifyPhone(
      '123-4567-8901',
      '0599999999',
      credentialActor,
    );
    expect(result).toEqual({ result: 'MISMATCH' });
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: 'DENY',
        metadata: { result: 'MISMATCH' },
      }),
    );
  });

  it('never includes the actual phone number in the response', async () => {
    const { service } = buildService({
      id: 'patient-1',
      mergedIntoId: null,
      phoneHash: sha256Hex('0511111111'),
      phoneVerifiedAt: new Date(),
    });
    const result = await service.verifyPhone(
      '123-4567-8901',
      '0599999999',
      credentialActor,
    );
    expect(Object.keys(result)).toEqual(['result']);
  });
});
