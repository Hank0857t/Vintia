import { Module } from '@nestjs/common';
import { PermissionsController } from './permissions.controller';
import { PermissionsGateway } from './permissions.gateway';
import { PermissionsService } from './permissions.service';
import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';

@Module({
  controllers: [RolesController, PermissionsController],
  providers: [RolesService, PermissionsService, PermissionsGateway],
  exports: [PermissionsService],
})
export class RolesModule {}
