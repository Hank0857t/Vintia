import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApisperuIdentityLookup,
  IDENTITY_LOOKUP,
} from './apisperu-identity-lookup';
import { DebtRemindersScheduler } from './debt-reminders.scheduler';
import { DebtRemindersService } from './debt-reminders.service';
import { DocumentLookupCache } from './document-lookup-cache';
import {
  ClientesController,
  CuentasFiadoController,
  FiadosController,
} from './fiados.controller';
import { FiadosService } from './fiados.service';

@Module({
  controllers: [ClientesController, FiadosController, CuentasFiadoController],
  providers: [
    FiadosService,
    DocumentLookupCache,
    DebtRemindersService,
    DebtRemindersScheduler,
    {
      provide: IDENTITY_LOOKUP,
      useFactory: (config: ConfigService) =>
        new ApisperuIdentityLookup((key) => config.get<string>(key)),
      inject: [ConfigService],
    },
  ],
  exports: [FiadosService],
})
export class FiadosModule {}
