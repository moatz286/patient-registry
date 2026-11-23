import { UnauthorizedException } from '@nestjs/common';
import { createHash } from 'crypto';
import {
  FAMILY_MAX_DAYS,
  MAX_ACTIVE_FAMILIES,
  PatientSessionsService,
  REFRESH_TTL_DAYS,
  REUSE_GRACE_MS,
} from './patient-sessions.service';

const sha = (v: string) => createHash('sha256').update(v).digest('hex');
const DAY = 86_400_000;
const NOW = new Date('2030-01-10T12:00:00Z');

function build() {
  const created: any[] = [];
  const prisma: any = {
    patientSession: {
      create: jest.fn().mockImplementation(({ data }) => {
        created.push(data);
        return Promise.resolve(data);
      }),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    patient: { findUnique: jest.fn().mockResolvedValue({ id: 'p1' }) },
  };
  const jwt: any = { signAsync: jest.fn().mockResolvedValue('ACCESS') };
  const patients: any = {
    resolveLive: jest.fn().mockImplementation((p) => Promise.resolve(p)),
  };
  return {
    service: new PatientSessionsService(prisma, jwt, patients),
    prisma,
    jwt,
    patients,
    created,
  };
}

const row = (over: any = {}) => ({
  id: 's1',
  patientId: 'p1',
  familyId: 'fam-1',
  expiresAt: new Date(NOW.getTime() + 10 * DAY),
  familyExpiresAt: new Date(NOW.getTime() + 100 * DAY),
  usedAt: null,
  revokedAt: null,
  ...over,
});

describe('PatientSessionsService.startSession', () => {
  it('stores only a hash, never the raw token, with the right lifetimes', async () => {
    const { service, created } = build();
    const raw = await service.startSession('p1', NOW);
    expect(raw.length).toBeGreaterThanOrEqual(43); // 256 bits
    expect(created[0].tokenHash).toBe(sha(raw));
    expect(JSON.stringify(created[0])).not.toContain(raw);
    expect(created[0].expiresAt.getTime()).toBe(
      NOW.getTime() + REFRESH_TTL_DAYS * DAY,
    );
    expect(created[0].familyExpiresAt.getTime()).toBe(
      NOW.getTime() + FAMILY_MAX_DAYS * DAY,
    );
  });

  it('ends the oldest sessions once a patient has too many devices', async () => {
    const { service, prisma } = build();
    prisma.patientSession.findMany.mockResolvedValue(
      Array.from({ length: MAX_ACTIVE_FAMILIES }, (_, i) => ({
        familyId: `f${i}`,
      })),
    );
    await service.startSession('p1', NOW);
    const revoked = prisma.patientSession.updateMany.mock.calls.map(
      (c: any) => c[0].where.familyId,
    );
    expect(revoked).toEqual(['f0']); // keep MAX-1 old so the new one makes MAX
  });
});

describe('PatientSessionsService.startSession (many devices)', () => {
  it('trims back down even when a patient is already far over the cap', async () => {
    const { service, prisma } = build();
    prisma.patientSession.findMany.mockResolvedValue(
      Array.from({ length: MAX_ACTIVE_FAMILIES + 2 }, (_, i) => ({
        familyId: `f${i}`,
      })),
    );
    await service.startSession('p1', NOW);
    const revoked = prisma.patientSession.updateMany.mock.calls.map(
      (c: any) => c[0].where.familyId,
    );
    expect(revoked).toEqual(['f0', 'f1', 'f2']);
  });

  it('does not revoke anything under the cap', async () => {
    const { service, prisma } = build();
    prisma.patientSession.findMany.mockResolvedValue([{ familyId: 'f0' }]);
    await service.startSession('p1', NOW);
    expect(prisma.patientSession.updateMany).not.toHaveBeenCalled();
  });
});

describe('PatientSessionsService.refresh', () => {
  it('rotates: marks the old token used, issues a new one in the same family, returns a new access token', async () => {
    const { service, prisma, created, jwt } = build();
    prisma.patientSession.findUnique.mockResolvedValue(row());
    const out = await service.refresh('raw-token', NOW);
    expect(prisma.patientSession.updateMany).toHaveBeenCalledWith({
      where: { id: 's1', usedAt: null },
      data: { usedAt: NOW },
    });
    expect(created[0].familyId).toBe('fam-1');
    expect(created[0].tokenHash).toBe(sha(out.refreshToken));
    expect(out.refreshToken).not.toBe('raw-token');
    expect(out.accessToken).toBe('ACCESS');
    expect(jwt.signAsync).toHaveBeenCalledWith(
      { sub: 'p1', actorType: 'PATIENT' },
      { expiresIn: '30m' },
    );
  });

  it('never extends a family past its hard cap', async () => {
    const { service, prisma, created } = build();
    prisma.patientSession.findUnique.mockResolvedValue(
      row({ familyExpiresAt: new Date(NOW.getTime() + 3 * DAY) }),
    );
    await service.refresh('raw-token', NOW);
    expect(created[0].expiresAt.getTime()).toBe(NOW.getTime() + 3 * DAY);
  });

  it.each([
    ['unknown token', null],
    ['revoked', row({ revokedAt: new Date() })],
    ['expired', row({ expiresAt: new Date(NOW.getTime() - 1) })],
  ])('%s → 401 and nothing is issued', async (_n, r) => {
    const { service, prisma, created } = build();
    prisma.patientSession.findUnique.mockResolvedValue(r);
    await expect(service.refresh('raw-token', NOW)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(created).toHaveLength(0);
  });

  it('REUSE of a spent token long after use revokes the whole family (theft signal)', async () => {
    const { service, prisma, created } = build();
    const spent = row({
      usedAt: new Date(NOW.getTime() - REUSE_GRACE_MS - 1000),
    });
    prisma.patientSession.findUnique.mockResolvedValue(spent);
    prisma.patientSession.updateMany
      .mockResolvedValueOnce({ count: 0 }) // claim lost: already used
      .mockResolvedValue({ count: 3 });
    await expect(service.refresh('raw-token', NOW)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(prisma.patientSession.updateMany).toHaveBeenLastCalledWith({
      where: { familyId: 'fam-1', revokedAt: null },
      data: { revokedAt: NOW },
    });
    expect(created).toHaveLength(0);
  });

  it('a near-simultaneous double submit is rejected but does NOT kill the legitimate session', async () => {
    const { service, prisma } = build();
    const justUsed = row({ usedAt: new Date(NOW.getTime() - 1000) });
    prisma.patientSession.findUnique.mockResolvedValue(justUsed);
    prisma.patientSession.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.refresh('raw-token', NOW)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(prisma.patientSession.updateMany).toHaveBeenCalledTimes(1); // only the failed claim
  });

  it('follows a merged patient to the surviving record', async () => {
    const { service, prisma, patients, jwt } = build();
    prisma.patientSession.findUnique.mockResolvedValue(row());
    patients.resolveLive.mockResolvedValue({ id: 'p-live' });
    const out = await service.refresh('raw-token', NOW);
    expect(out.patientId).toBe('p-live');
    expect(jwt.signAsync).toHaveBeenCalledWith(
      { sub: 'p-live', actorType: 'PATIENT' },
      expect.anything(),
    );
  });

  it('a deleted patient revokes the family and is refused', async () => {
    const { service, prisma } = build();
    prisma.patientSession.findUnique.mockResolvedValue(row());
    prisma.patient.findUnique.mockResolvedValue(null);
    await expect(service.refresh('raw-token', NOW)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(prisma.patientSession.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { familyId: 'fam-1', revokedAt: null },
      }),
    );
  });
});

describe('PatientSessionsService.logout', () => {
  it('revokes the whole family and is silent about unknown tokens', async () => {
    const { service, prisma } = build();
    prisma.patientSession.findUnique.mockResolvedValueOnce({
      familyId: 'fam-1',
    });
    await expect(service.logout('raw')).resolves.toEqual({ success: true });
    expect(prisma.patientSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { familyId: 'fam-1', revokedAt: null },
      }),
    );
    prisma.patientSession.findUnique.mockResolvedValueOnce(null);
    await expect(service.logout('nope')).resolves.toEqual({ success: true });
  });
});
