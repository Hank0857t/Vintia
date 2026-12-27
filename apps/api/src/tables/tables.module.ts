import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ChecksService } from './checks.service';
import {
  ChecksController,
  SessionsController,
  TablesController,
} from './tables.controller';
import { TablesService } from './tables.service';

@Module({
  imports: [BillingModule],
  controllers: [TablesController, SessionsController, ChecksController],
  providers: [TablesService, ChecksService],
  exports: [TablesService, ChecksService],
})
export class TablesModule {}
