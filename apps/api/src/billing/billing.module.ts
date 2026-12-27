import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApisperuBillingProvider } from './apisperu-billing.provider';
import { BillingController } from './billing.controller';
import { BillingOutboxListener } from './billing-outbox.listener';
import { BILLING_PROVIDER } from './billing-provider';
import { BillingService } from './billing.service';

@Module({
  controllers: [BillingController],
  providers: [
    BillingService,
    BillingOutboxListener,
    {
      provide: BILLING_PROVIDER,
      useFactory: (config: ConfigService) =>
        new ApisperuBillingProvider((key) => config.get<string>(key)),
      inject: [ConfigService],
    },
  ],
  exports: [BillingService],
})
export class BillingModule {}
