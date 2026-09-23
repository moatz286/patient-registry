import { Module } from '@nestjs/common';
import { HomeVisitsController } from './home-visits.controller';
import { HomeVisitRequestsService } from './home-visit-requests.service';
import { HomeVisitDispatchService } from './home-visit-dispatch.service';
import { HomeVisitWatchdogService } from './home-visit-watchdog.service';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [NotificationsModule],
  controllers: [HomeVisitsController],
  providers: [
    HomeVisitRequestsService,
    HomeVisitDispatchService,
    HomeVisitWatchdogService,
  ],
  exports: [HomeVisitRequestsService, HomeVisitDispatchService],
})
export class HomeVisitsModule {}
