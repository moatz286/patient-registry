import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { HomeVisitOfferResponse, HomeVisitStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { HomeVisitDispatchService } from './home-visit-dispatch.service';
import { HOME_VISIT_WATCHDOG_CANDIDATE_LIMIT } from './home-visit.constants';

/** Cron cadence pattern mirrored from sudarad's WatchdogService, but tighter
 *  — this is real-time dispatch (minutes matter), not a multi-day claim
 *  workflow, so offer-expiry runs every minute rather than every 30. */
@Injectable()
export class HomeVisitWatchdogService {
  private readonly logger = new Logger(HomeVisitWatchdogService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatch: HomeVisitDispatchService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async checkExpiredOffers(): Promise<void> {
    const expired = await this.prisma.homeVisitOffer.findMany({
      where: {
        response: HomeVisitOfferResponse.PENDING,
        expiresAt: { lt: new Date() },
      },
      take: HOME_VISIT_WATCHDOG_CANDIDATE_LIMIT,
    });
    if (expired.length === 0) return;

    for (const offer of expired) {
      await this.prisma.homeVisitOffer.update({
        where: { id: offer.id },
        data: {
          response: HomeVisitOfferResponse.EXPIRED,
          respondedAt: new Date(),
        },
      });
      this.logger.log(
        `Offer ${offer.id} expired without a response — re-dispatching request ${offer.requestId}`,
      );
      // Re-run dispatch to offer the next-ranked candidate; a no-op if the
      // request was cancelled/matched by some other path in the meantime
      // (dispatch() itself checks status === REQUESTED).
      await this.dispatch.dispatch(offer.requestId);
    }
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async checkOverdueRequests(): Promise<void> {
    const overdue = await this.prisma.homeVisitRequest.findMany({
      where: {
        slaDeadline: { lt: new Date() },
        slaBreached: false,
        status: {
          notIn: [
            HomeVisitStatus.COMPLETED,
            HomeVisitStatus.CANCELLED,
            HomeVisitStatus.UNMATCHED,
          ],
        },
      },
      take: HOME_VISIT_WATCHDOG_CANDIDATE_LIMIT,
    });
    if (overdue.length === 0) return;

    for (const request of overdue) {
      await this.prisma.homeVisitRequest.update({
        where: { id: request.id },
        data: { slaBreached: true },
      });
      // No "bump and reopen" the way sudarad's reboundOverdueStudies does —
      // a home visit already en route/in progress can't be reassigned
      // mid-visit the way an unclaimed radiology study can. This just flags
      // the breach for visibility; the visit itself keeps running.
      this.notifications.logSlaBreach(request);
    }
  }
}
