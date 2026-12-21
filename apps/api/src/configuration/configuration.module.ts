import { Module } from '@nestjs/common';
import {
  BrandingController,
  ConfigurationController,
} from './configuration.controller';
import { ConfigurationService } from './configuration.service';

@Module({
  controllers: [ConfigurationController, BrandingController],
  providers: [ConfigurationService],
})
export class ConfigurationModule {}
