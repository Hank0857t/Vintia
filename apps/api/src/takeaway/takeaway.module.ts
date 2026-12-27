import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { FiadosModule } from '../fiados/fiados.module';
import { TakeawayController } from './takeaway.controller';
import { TakeawayService } from './takeaway.service';

@Module({
  imports: [FiadosModule, BillingModule],
  controllers: [TakeawayController],
  providers: [TakeawayService],
  exports: [TakeawayService],
})
export class TakeawayModule {}
