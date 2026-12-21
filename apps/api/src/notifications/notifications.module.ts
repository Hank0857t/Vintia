import { Module } from '@nestjs/common';
import { RolesModule } from '../roles/roles.module';
import { NotificationService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsScheduler } from './notifications.scheduler';
import { OrderRecipientsService } from './order-recipients.service';
import { RealtimeGateway } from './realtime.gateway';
import { WebPushService } from './web-push.service';

@Module({
  imports: [RolesModule],
  controllers: [NotificationsController],
  providers: [
    OrderRecipientsService,
    WebPushService,
    RealtimeGateway,
    NotificationService,
    NotificationsScheduler,
  ],
  exports: [OrderRecipientsService, NotificationService, RealtimeGateway, WebPushService],
})
export class NotificationsModule {}
