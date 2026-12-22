import { Module } from '@nestjs/common';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { WorkAreasController } from './work-areas.controller';
import { WorkAreasService } from './work-areas.service';

@Module({
  controllers: [UsersController, WorkAreasController],
  providers: [UsersService, WorkAreasService],
})
export class UsersModule {}
