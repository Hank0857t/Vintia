import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  PERMISSIONS,
  catalogListQuerySchema,
  createUnitSchema,
  updateUnitSchema,
  type CatalogListQuery,
  type CreateUnitInput,
  type UpdateUnitInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { RequestMetaParam } from '../common/decorators/request-meta.decorator';
import {
  RequireAnyPermissions,
  RequirePermissions,
} from '../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { UnitsService, type UnitResponse } from './units.service';

@Controller('unidades')
export class UnitsController {
  constructor(private readonly units: UnitsService) {}

  @Get()
  @RequireAnyPermissions(
    PERMISSIONS.inventario.unidades.ver,
    PERMISSIONS.inventario.productos.ver,
  )
  list(
    @Query(new ZodValidationPipe(catalogListQuerySchema)) query: CatalogListQuery,
  ): Promise<UnitResponse[]> {
    return this.units.list(query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.inventario.unidades.gestionar)
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(createUnitSchema)) body: CreateUnitInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<UnitResponse> {
    return this.units.create(body, actor, meta);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.inventario.unidades.gestionar)
  @Idempotent()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateUnitSchema)) body: UpdateUnitInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<UnitResponse> {
    return this.units.update(id, body, actor, meta);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.inventario.unidades.gestionar)
  @Idempotent()
  remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    return this.units.remove(id, actor, meta);
  }
}
