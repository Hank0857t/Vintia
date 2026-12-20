import { Global, Module } from '@nestjs/common';
import { ActivityListener } from './activity.listener';
import { ActivityService } from './activity.service';

@Global()
@Module({
  providers: [ActivityService, ActivityListener],
  exports: [ActivityService],
})
export class ActivityModule {}
