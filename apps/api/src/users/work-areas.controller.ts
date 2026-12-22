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
  createWorkAreaSchema,
  updateWorkAreaSchema,
  type CatalogListQuery,
  type CreateWorkAreaInput,
  type UpdateWorkAreaInput,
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
import { WorkAreasService, type WorkAreaResponse } from './work-areas.service';

@Controller('areas-trabajo')
export class WorkAreasController {
  constructor(private readonly workAreas: WorkAreasService) {}

  @Get()
  @RequireAnyPermissions(
    PERMISSIONS.usuarios.areasTrabajo.ver,
    PERMISSIONS.usuarios.ver,
    PERMISSIONS.turnos.gestionar,
    PERMISSIONS.asistencia.verTodos,
  )
  list(
    @Query(new ZodValidationPipe(catalogListQuerySchema)) query: CatalogListQuery,
  ): Promise<WorkAreaResponse[]> {
    return this.workAreas.list(query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.usuarios.areasTrabajo.gestionar)
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(createWorkAreaSchema)) body: CreateWorkAreaInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<WorkAreaResponse> {
    return this.workAreas.create(body, actor, meta);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.usuarios.areasTrabajo.gestionar)
  @Idempotent()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateWorkAreaSchema)) body: UpdateWorkAreaInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<WorkAreaResponse> {
    return this.workAreas.update(id, body, actor, meta);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.usuarios.areasTrabajo.gestionar)
  @Idempotent()
  remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    return this.workAreas.remove(id, actor, meta);
  }
}
