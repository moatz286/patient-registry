import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { HomeVisitDispatchService } from './home-visit-dispatch.service';

describe('HomeVisitDispatchService', () => {
  const emergencyRequest = {
    id: 'req-1',
    status: 'REQUESTED',
    urgency: 'EMERGENCY',
    patientId: 'patient-1',
    lat: 15.5,
    lng: 32.5,
  };
  const routineRequest = {
    ...emergencyRequest,
    id: 'req-2',
    urgency: 'ROUTINE',
  };

  const scannerTech = {
    id: 'tech-scanner',
    hasPortableScanner: true,
    isEmergencyPool: true,
    rating: 4,
    lastKnownLat: 15.5,
    lastKnownLng: 32.5,
  };

  const buildService = (opts: { eligibleTechnicians?: unknown[] } = {}) => {
    const prisma = {
      homeVisitRequest: {
        findUnique: jest.fn().mockResolvedValue(emergencyRequest),
        update: jest.fn().mockResolvedValue({}),
      },
      homeVisitOffer: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest
          .fn<Promise<{ id: string }>, [{ data: Record<string, unknown> }]>()
          .mockResolvedValue({ id: 'offer-1' }),
        findUnique: jest.fn(),
        update: jest
          .fn<Promise<unknown>, [{ data: Record<string, unknown> }]>()
          .mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({}),
      },
      technician: {
        findMany: jest
          .fn<Promise<unknown[]>, [{ where: Record<string, unknown> }]>()
          .mockResolvedValue(opts.eligibleTechnicians ?? [scannerTech]),
        findUnique: jest.fn().mockResolvedValue(scannerTech),
      },
      patient: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'patient-1', fcmToken: null }),
      },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    };
    const auditLog = { record: jest.fn().mockResolvedValue(undefined) };
    const notifications = {
      sendHomeVisitOffered: jest.fn().mockResolvedValue(undefined),
      sendHomeVisitMatched: jest.fn().mockResolvedValue(undefined),
      sendHomeVisitUnmatched: jest.fn().mockResolvedValue(undefined),
    };
    const service = new HomeVisitDispatchService(
      prisma as any,
      auditLog as any,
      notifications as any,
    );
    return { service, prisma, auditLog, notifications };
  };

  describe('dispatch — emergency hard filter', () => {
    it('queries technicians with isEmergencyPool AND hasPortableScanner both true for an EMERGENCY request', async () => {
      const { service, prisma } = buildService();
      await service.dispatch('req-1');

      const [query] = prisma.technician.findMany.mock.calls[0];
      expect(query.where).toMatchObject({
        isEmergencyPool: true,
        hasPortableScanner: true,
      });
    });

    it('does not hard-filter on scanner/emergency-pool for a ROUTINE request', async () => {
      const { service, prisma } = buildService();
      prisma.homeVisitRequest.findUnique.mockResolvedValue(routineRequest);

      await service.dispatch('req-2');

      const [query] = prisma.technician.findMany.mock.calls[0];
      expect(query.where.isEmergencyPool).toBeUndefined();
      expect(query.where.hasPortableScanner).toBeUndefined();
    });

    it('never offers an EMERGENCY request to an unequipped technician even if returned by a stale/misbehaving query', async () => {
      // The real hard filter lives in the Prisma `where` clause (asserted
      // above) — this locks in the second half of the guarantee: even if
      // that query somehow returned an unequipped technician, the ranking
      // step must not silently accept it as a match. Guards against a
      // future refactor accidentally dropping the filter from the query
      // while still "passing" on an empty result set.
      const unequipped = {
        ...scannerTech,
        id: 'tech-no-scanner',
        hasPortableScanner: false,
      };
      const { service, prisma } = buildService({
        eligibleTechnicians: [unequipped, scannerTech],
      });

      await service.dispatch('req-1');

      const [offerCall] = prisma.homeVisitOffer.create.mock.calls[0];
      const offeredTechnicianId = offerCall.data.technicianId;
      const offeredTechnician = [unequipped, scannerTech].find(
        (t) => t.id === offeredTechnicianId,
      );
      expect(offeredTechnician?.hasPortableScanner).toBe(true);
    });

    it('marks the request UNMATCHED and notifies the patient when no eligible technician exists', async () => {
      const { service, prisma, notifications } = buildService({
        eligibleTechnicians: [],
      });

      await service.dispatch('req-1');

      expect(prisma.homeVisitRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { status: 'UNMATCHED' } }),
      );
      expect(notifications.sendHomeVisitUnmatched).toHaveBeenCalled();
    });

    it('is a no-op if a PENDING offer already exists for the request', async () => {
      const { service, prisma } = buildService();
      prisma.homeVisitOffer.findFirst.mockResolvedValue({
        id: 'existing-offer',
      });

      await service.dispatch('req-1');

      expect(prisma.technician.findMany).not.toHaveBeenCalled();
      expect(prisma.homeVisitOffer.create).not.toHaveBeenCalled();
    });
  });

  describe('respondToOffer', () => {
    const pendingOffer = {
      id: 'offer-1',
      requestId: 'req-1',
      technicianId: 'tech-scanner',
      response: 'PENDING',
      expiresAt: new Date(Date.now() + 60_000),
    };

    it('rejects a technician responding to someone else’s offer', async () => {
      const { service, prisma } = buildService();
      prisma.homeVisitOffer.findUnique.mockResolvedValue(pendingOffer);

      await expect(
        service.respondToOffer('offer-1', true, 'someone-else'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects responding to an already-answered offer', async () => {
      const { service, prisma } = buildService();
      prisma.homeVisitOffer.findUnique.mockResolvedValue({
        ...pendingOffer,
        response: 'ACCEPTED',
      });

      await expect(
        service.respondToOffer('offer-1', true, 'tech-scanner'),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects an expired offer and marks it EXPIRED', async () => {
      const { service, prisma } = buildService();
      prisma.homeVisitOffer.findUnique.mockResolvedValue({
        ...pendingOffer,
        expiresAt: new Date(Date.now() - 1000),
      });

      await expect(
        service.respondToOffer('offer-1', true, 'tech-scanner'),
      ).rejects.toThrow(BadRequestException);
      const [updateCall] = prisma.homeVisitOffer.update.mock.calls[0];
      expect(updateCall.data).toMatchObject({ response: 'EXPIRED' });
    });

    it('re-dispatches to the next candidate on decline', async () => {
      const { service, prisma } = buildService();
      prisma.homeVisitOffer.findUnique.mockResolvedValue(pendingOffer);

      await service.respondToOffer('offer-1', false, 'tech-scanner');

      const [updateCall] = prisma.homeVisitOffer.update.mock.calls[0];
      expect(updateCall.data).toMatchObject({ response: 'DECLINED' });
      // Re-dispatch calls findFirst again looking for a new PENDING offer.
      expect(prisma.homeVisitOffer.findFirst).toHaveBeenCalled();
    });

    it('matches the request to the technician and finalizes priceTier on accept', async () => {
      const { service, prisma } = buildService();
      prisma.homeVisitOffer.findUnique.mockResolvedValue(pendingOffer);
      prisma.homeVisitRequest.findUnique.mockResolvedValue({
        ...routineRequest,
        id: 'req-1',
        serviceType: 'ULTRASOUND',
        priceTier: 'PLATFORM_ARRANGED',
      });

      const result = await service.respondToOffer(
        'offer-1',
        true,
        'tech-scanner',
      );

      expect(result).toEqual({ status: 'MATCHED' });
      expect(prisma.$transaction).toHaveBeenCalled();
    });
  });
});
