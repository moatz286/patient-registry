import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  HomeVisitOfferResponse,
  HomeVisitPriceTier,
  HomeVisitServiceType,
  HomeVisitStatus,
  HomeVisitUrgency,
  Technician,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { NotificationsService } from '../notifications/notifications.service';
import { haversineDistanceKm } from '../common/matching/geo.util';
import { HOME_VISIT_RESPONSE_WINDOW_MINUTES } from './home-visit.constants';

interface RankedTechnician {
  technician: Technician;
  score: number;
  distanceKm: number;
}

/** Matching/dispatch — modeled on the shape of sudarad's
 *  DistributionService.scoreRadiologist (additive per-candidate score,
 *  sorted descending), with distance as the new dominant term since (unlike
 *  remote radiology reads) a home visit is fundamentally geographic. */
@Injectable()
export class HomeVisitDispatchService {
  private readonly logger = new Logger(HomeVisitDispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Query-level hard filters — an EMERGENCY request can never even see a
   *  technician without hasPortableScanner=true, per the locked-in
   *  requirement (no loaner/exception path). Technicians already offered
   *  this request and DECLINED/EXPIRED are excluded so the same request is
   *  never re-offered to them. A technician with no location ping yet is
   *  excluded outright — matching without a real position isn't meaningful
   *  for a home visit. */
  private async getEligibleTechnicians(
    requestId: string,
    urgency: HomeVisitUrgency,
  ): Promise<Technician[]> {
    return this.prisma.technician.findMany({
      where: {
        status: 'ACTIVE',
        isAvailable: true,
        lastKnownLat: { not: null },
        lastKnownLng: { not: null },
        ...(urgency === HomeVisitUrgency.EMERGENCY
          ? { isEmergencyPool: true, hasPortableScanner: true }
          : {}),
        offers: {
          none: {
            requestId,
            response: {
              in: [
                HomeVisitOfferResponse.DECLINED,
                HomeVisitOfferResponse.EXPIRED,
              ],
            },
          },
        },
      },
    });
  }

  private rankTechnicians(
    technicians: Technician[],
    requestLat: number,
    requestLng: number,
    urgency: HomeVisitUrgency,
  ): RankedTechnician[] {
    return technicians
      .map((technician) => {
        const distanceKm = haversineDistanceKm(
          technician.lastKnownLat!,
          technician.lastKnownLng!,
          requestLat,
          requestLng,
        );
        // Dominant term: 100 at 0km, floored at 0 past 100km away.
        const distanceScore = Math.max(0, 100 - distanceKm);
        const ratingScore = (technician.rating / 5) * 20;
        // Soft preference only for ROUTINE — EMERGENCY has already hard-filtered
        // to scanner-equipped technicians, so this would be a no-op there.
        const scannerBonus =
          urgency === HomeVisitUrgency.ROUTINE && technician.hasPortableScanner
            ? 10
            : 0;
        return {
          technician,
          distanceKm,
          score: distanceScore + ratingScore + scannerBonus,
        };
      })
      .sort((a, b) => b.score - a.score);
  }

  /** Offers the request to the single best-ranked remaining candidate.
   *  Idempotent-ish: a no-op if the request is no longer awaiting dispatch,
   *  or if a PENDING offer already exists (avoids a duplicate offer if this
   *  is called concurrently by both the create() path and a watchdog tick). */
  async dispatch(requestId: string): Promise<void> {
    const request = await this.prisma.homeVisitRequest.findUnique({
      where: { id: requestId },
    });
    if (!request || request.status !== HomeVisitStatus.REQUESTED) return;

    const existingPending = await this.prisma.homeVisitOffer.findFirst({
      where: { requestId, response: HomeVisitOfferResponse.PENDING },
    });
    if (existingPending) return;

    const eligible = await this.getEligibleTechnicians(
      requestId,
      request.urgency,
    );
    // Defense-in-depth: getEligibleTechnicians' `where` clause is the
    // primary enforcement of the locked-in "EMERGENCY never reaches an
    // unequipped technician" rule, but ranking picks a single winner from
    // whatever that query returns with no further check of its own — a
    // future change to the query (e.g. a careless added OR-branch) would
    // otherwise silently regress the guarantee. Re-asserting it here means
    // that regression fails closed (falls through to markUnmatched) instead
    // of quietly offering the wrong technician.
    const safeEligible =
      request.urgency === HomeVisitUrgency.EMERGENCY
        ? eligible.filter((t) => t.isEmergencyPool && t.hasPortableScanner)
        : eligible;
    const ranked = this.rankTechnicians(
      safeEligible,
      request.lat,
      request.lng,
      request.urgency,
    );

    if (ranked.length === 0) {
      await this.markUnmatched(requestId);
      return;
    }

    const best = ranked[0].technician;
    const offer = await this.prisma.homeVisitOffer.create({
      data: {
        requestId,
        technicianId: best.id,
        expiresAt: new Date(
          Date.now() + HOME_VISIT_RESPONSE_WINDOW_MINUTES * 60_000,
        ),
      },
    });

    await this.notifications.sendHomeVisitOffered(best, request);
    await this.auditLog.record({
      actorType: 'TECHNICIAN',
      actorId: best.id,
      action: 'HOME_VISIT_OFFER_CREATED',
      outcome: 'ALLOW',
      metadata: {
        requestId,
        offerId: offer.id,
        distanceKm: ranked[0].distanceKm,
      },
    });
  }

  async respondToOffer(
    offerId: string,
    accept: boolean,
    technicianId: string,
  ): Promise<{ status: string }> {
    const offer = await this.prisma.homeVisitOffer.findUnique({
      where: { id: offerId },
    });
    if (!offer) throw new NotFoundException('Offer not found');
    if (offer.technicianId !== technicianId)
      throw new ForbiddenException('Not permitted');
    if (offer.response !== HomeVisitOfferResponse.PENDING) {
      throw new BadRequestException('This offer has already been responded to');
    }
    if (offer.expiresAt < new Date()) {
      await this.prisma.homeVisitOffer.update({
        where: { id: offerId },
        data: {
          response: HomeVisitOfferResponse.EXPIRED,
          respondedAt: new Date(),
        },
      });
      throw new BadRequestException('This offer has expired');
    }

    if (!accept) {
      await this.prisma.homeVisitOffer.update({
        where: { id: offerId },
        data: {
          response: HomeVisitOfferResponse.DECLINED,
          respondedAt: new Date(),
        },
      });
      await this.auditLog.record({
        actorType: 'TECHNICIAN',
        actorId: technicianId,
        action: 'HOME_VISIT_OFFER_DECLINED',
        outcome: 'ALLOW',
        metadata: { requestId: offer.requestId, offerId },
      });
      await this.dispatch(offer.requestId);
      return { status: 'DECLINED' };
    }

    const technician = await this.prisma.technician.findUnique({
      where: { id: technicianId },
    });
    if (!technician) throw new NotFoundException('Technician not found');

    const request = await this.prisma.homeVisitRequest.findUnique({
      where: { id: offer.requestId },
    });
    if (!request) throw new NotFoundException('Home visit request not found');
    if (request.status !== HomeVisitStatus.REQUESTED) {
      throw new BadRequestException('This request is no longer available');
    }

    // ROUTINE+ULTRASOUND is the one case priceTier wasn't deterministic at
    // creation (see HomeVisitRequestsService.create) — finalize it now
    // against the technician actually matched. Every other combination was
    // already forced at creation and stays unchanged.
    const priceTier =
      request.urgency === HomeVisitUrgency.ROUTINE &&
      request.serviceType === HomeVisitServiceType.ULTRASOUND
        ? technician.hasPortableScanner
          ? HomeVisitPriceTier.TECHNICIAN_OWNED_SCANNER
          : HomeVisitPriceTier.PLATFORM_ARRANGED
        : request.priceTier;

    await this.prisma.$transaction([
      this.prisma.homeVisitOffer.update({
        where: { id: offerId },
        data: {
          response: HomeVisitOfferResponse.ACCEPTED,
          respondedAt: new Date(),
        },
      }),
      this.prisma.homeVisitRequest.update({
        where: { id: offer.requestId },
        data: { status: HomeVisitStatus.MATCHED, technicianId, priceTier },
      }),
      // Any other still-PENDING offer for this request (shouldn't normally
      // exist since dispatch() only ever creates one at a time, but this
      // keeps the invariant airtight against a race) is expired outright.
      this.prisma.homeVisitOffer.updateMany({
        where: {
          requestId: offer.requestId,
          id: { not: offerId },
          response: HomeVisitOfferResponse.PENDING,
        },
        data: {
          response: HomeVisitOfferResponse.EXPIRED,
          respondedAt: new Date(),
        },
      }),
    ]);

    if (request.patientId) {
      const patient = await this.prisma.patient.findUnique({
        where: { id: request.patientId },
      });
      if (patient)
        await this.notifications.sendHomeVisitMatched(
          patient,
          technician,
          request.id,
        );
    }

    await this.auditLog.record({
      actorType: 'TECHNICIAN',
      actorId: technicianId,
      action: 'HOME_VISIT_OFFER_ACCEPTED',
      outcome: 'ALLOW',
      metadata: { requestId: offer.requestId, offerId },
    });

    return { status: 'MATCHED' };
  }

  async listPendingOffersForTechnician(technicianId: string) {
    const offers = await this.prisma.homeVisitOffer.findMany({
      where: {
        technicianId,
        response: HomeVisitOfferResponse.PENDING,
        expiresAt: { gt: new Date() },
      },
      include: { request: true },
      orderBy: { offeredAt: 'desc' },
    });

    const technician = await this.prisma.technician.findUnique({
      where: { id: technicianId },
    });

    // Only what's needed to decide whether to accept — no street address
    // (that's decrypted only once accepted, see HomeVisitRequestsService.toView).
    return offers.map((offer) => ({
      offerId: offer.id,
      requestId: offer.requestId,
      serviceType: offer.request.serviceType,
      ultrasoundArea: offer.request.ultrasoundArea,
      urgency: offer.request.urgency,
      distanceKm:
        technician?.lastKnownLat != null && technician?.lastKnownLng != null
          ? Math.round(
              haversineDistanceKm(
                technician.lastKnownLat,
                technician.lastKnownLng,
                offer.request.lat,
                offer.request.lng,
              ) * 10,
            ) / 10
          : null,
      expiresAt: offer.expiresAt,
    }));
  }

  async markUnmatched(requestId: string): Promise<void> {
    const request = await this.prisma.homeVisitRequest.findUnique({
      where: { id: requestId },
    });
    if (!request || request.status !== HomeVisitStatus.REQUESTED) return;

    await this.prisma.homeVisitRequest.update({
      where: { id: requestId },
      data: { status: HomeVisitStatus.UNMATCHED },
    });

    if (request.patientId) {
      const patient = await this.prisma.patient.findUnique({
        where: { id: request.patientId },
      });
      if (patient) await this.notifications.sendHomeVisitUnmatched(patient);
    }

    this.logger.warn(
      `Home-visit request ${requestId} could not be matched — no eligible technician`,
    );
    await this.auditLog.record({
      actorType: 'PATIENT',
      actorId: request.patientId ?? undefined,
      organizationId: request.requestingOrgId ?? undefined,
      action: 'HOME_VISIT_UNMATCHED',
      outcome: 'DENY',
      metadata: { requestId },
    });
  }
}
