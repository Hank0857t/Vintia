import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  PERMISSIONS,
  createRoleSchema,
  updateRoleSchema,
  type CreateRoleInput,
  type UpdateRoleInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { RequestMetaParam } from '../common/decorators/request-meta.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { RolesService, type RoleResponse } from './roles.service';

@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.roles.ver)
  list(): Promise<RoleResponse[]> {
    return this.roles.list();
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.roles.ver)
  getById(@Param('id', ParseIntPipe) id: number): Promise<RoleResponse> {
    return this.roles.getById(id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.roles.crear)
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(createRoleSchema)) body: CreateRoleInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<RoleResponse> {
    return this.roles.create(body, actor, meta);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.roles.editar)
  @Idempotent()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateRoleSchema)) body: UpdateRoleInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<RoleResponse> {
    return this.roles.update(id, body, actor, meta);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.roles.eliminar)
  @Idempotent()
  remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    return this.roles.remove(id, actor, meta);
  }
}
