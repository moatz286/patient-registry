import { Module } from '@nestjs/common';
import { FcmService } from './fcm/fcm.service';
import { NotificationsService } from './notifications.service';

@Module({
  providers: [FcmService, NotificationsService],
  exports: [NotificationsService, FcmService],
})
export class NotificationsModule {}
