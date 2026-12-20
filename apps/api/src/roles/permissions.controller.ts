import { Controller, Get } from '@nestjs/common';
import { PERMISSIONS } from '@vintia/shared';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { RolesService, type PermissionNodeResponse } from './roles.service';

@Controller('permisos')
export class PermissionsController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.roles.ver)
  getTree(): Promise<PermissionNodeResponse[]> {
    return this.roles.getPermissionTree();
  }
}
