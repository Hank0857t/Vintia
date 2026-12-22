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
  createAreaSchema,
  updateAreaSchema,
  type CatalogListQuery,
  type CreateAreaInput,
  type UpdateAreaInput,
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
import { AreasService, type AreaResponse } from './areas.service';

@Controller('areas')
export class AreasController {
  constructor(private readonly areas: AreasService) {}

  @Get()
  @RequireAnyPermissions(
    PERMISSIONS.inventario.areas.ver,
    PERMISSIONS.inventario.productos.ver,
  )
  list(
    @Query(new ZodValidationPipe(catalogListQuerySchema)) query: CatalogListQuery,
  ): Promise<AreaResponse[]> {
    return this.areas.list(query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.inventario.areas.gestionar)
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(createAreaSchema)) body: CreateAreaInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<AreaResponse> {
    return this.areas.create(body, actor, meta);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.inventario.areas.gestionar)
  @Idempotent()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateAreaSchema)) body: UpdateAreaInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<AreaResponse> {
    return this.areas.update(id, body, actor, meta);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.inventario.areas.gestionar)
  @Idempotent()
  remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    return this.areas.remove(id, actor, meta);
  }
}
