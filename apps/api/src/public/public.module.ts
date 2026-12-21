import { Module } from '@nestjs/common';
import { GuestAuthGuard } from '../common/guards/guest-auth.guard';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrdersModule } from '../orders/orders.module';
import { PublicController } from './public.controller';
import { PublicService } from './public.service';

@Module({
  imports: [OrdersModule, NotificationsModule],
  controllers: [PublicController],
  providers: [PublicService, GuestAuthGuard],
})
export class PublicModule {}
