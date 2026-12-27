import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  PERMISSIONS,
  applyCheckDiscountsSchema,
  chargeCheckSchema,
  closeSessionSchema,
  createTableSchema,
  moveItemsSchema,
  openSessionSchema,
  splitCheckSchema,
  updateSessionSchema,
  updateTableSchema,
  type ApplyCheckDiscountsInput,
  type ChargeCheckInput,
  type CloseSessionInput,
  type CreateTableInput,
  type MoveItemsInput,
  type OpenSessionInput,
  type SplitCheckInput,
  type UpdateSessionInput,
  type UpdateTableInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { RequestMetaParam } from '../common/decorators/request-meta.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  ChecksService,
  type MoveItemsResponse,
} from './checks.service';
import type { CheckResponse, SessionResponse } from './table.types';
import {
  TablesService,
  type TableQrImageResponse,
  type TableQrResponse,
  type TableResponse,
} from './tables.service';

@Controller('mesas')
export class TablesController {
  constructor(private readonly tables: TablesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.mesas.ver)
  list(@CurrentUser() actor: AuthUser): Promise<TableResponse[]> {
    return this.tables.list(actor);
  }

  @Post(':id/solicitudes/:requestId/aceptar')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mesas.sesiones.abrir)
  @Idempotent()
  acceptOpenRequest(
    @Param('id', ParseIntPipe) tableId: number,
    @Param('requestId', ParseIntPipe) requestId: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<SessionResponse> {
    return this.tables.acceptOpenRequest(tableId, requestId, actor, meta);
  }

  @Post(':id/solicitudes/:requestId/rechazar')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mesas.sesiones.abrir)
  @Idempotent()
  rejectOpenRequest(
    @Param('id', ParseIntPipe) tableId: number,
    @Param('requestId', ParseIntPipe) requestId: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    return this.tables.rejectOpenRequest(tableId, requestId, actor, meta);
  }

  @Get(':id/qr')
  @RequirePermissions(PERMISSIONS.mesas.qr.generar)
  getQr(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<TableQrResponse> {
    return this.tables.getQr(actor, id);
  }

  @Get(':id/qr/imagen')
  @RequirePermissions(PERMISSIONS.mesas.qr.generar)
  getQrImage(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<TableQrImageResponse> {
    return this.tables.getQrImage(actor, id);
  }

  @Post(':id/qr/regenerar')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mesas.qr.generar)
  @Idempotent()
  regenerateQr(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<TableQrResponse> {
    return this.tables.regenerateQr(id, actor, meta);
  }

  @Post(':id/sesiones')
  @RequirePermissions(PERMISSIONS.mesas.sesiones.abrir)
  @Idempotent()
  openSession(
    @Param('id', ParseIntPipe) tableId: number,
    @Body(new ZodValidationPipe(openSessionSchema)) body: OpenSessionInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<SessionResponse> {
    return this.tables.openSession(tableId, body, actor, meta);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.mesas.ver)
  getById(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<TableResponse> {
    return this.tables.getById(actor, id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.mesas.gestionar)
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(createTableSchema)) body: CreateTableInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<TableResponse> {
    return this.tables.create(body, actor, meta);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.mesas.gestionar)
  @Idempotent()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateTableSchema)) body: UpdateTableInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<TableResponse> {
    return this.tables.update(id, body, actor, meta);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.mesas.gestionar)
  @Idempotent()
  remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    return this.tables.remove(id, actor, meta);
  }
}

@Controller('sesiones')
export class SessionsController {
  constructor(private readonly tables: TablesService) {}

  @Get(':id')
  @RequirePermissions(PERMISSIONS.mesas.ver)
  getSession(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<SessionResponse> {
    return this.tables.getSession(actor, id);
  }

  /** Cambia el modo de cuenta (SHARED/SPLIT) mientras no haya cuentas pagadas. */
  @Patch(':id')
  @RequirePermissions(PERMISSIONS.mesas.sesiones.abrir)
  @Idempotent()
  changeMode(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateSessionSchema)) body: UpdateSessionInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<SessionResponse> {
    return this.tables.changeMode(id, body, actor, meta);
  }

  @Post(':id/cerrar')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mesas.sesiones.cerrar)
  @Idempotent()
  closeSession(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(closeSessionSchema)) body: CloseSessionInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<SessionResponse> {
    return this.tables.closeSession(id, body, actor, meta);
  }
}

@Controller('cuentas')
export class ChecksController {
  constructor(private readonly checks: ChecksService) {}

  @Post('mover-items')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mesas.cuentas.moverItems)
  @Idempotent()
  moveItems(
    @Body(new ZodValidationPipe(moveItemsSchema)) body: MoveItemsInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<MoveItemsResponse> {
    return this.checks.moveItems(body, actor, meta);
  }

  @Post(':id/dividir')
  @RequirePermissions(PERMISSIONS.mesas.cuentas.dividir)
  @Idempotent()
  split(
    @Param('id', ParseIntPipe) checkId: number,
    @Body(new ZodValidationPipe(splitCheckSchema)) body: SplitCheckInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<CheckResponse> {
    return this.checks.split(checkId, body, actor, meta);
  }

  @Post(':id/descuentos')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.descuentos.aplicar)
  @Idempotent()
  applyDiscounts(
    @Param('id', ParseIntPipe) checkId: number,
    @Body(new ZodValidationPipe(applyCheckDiscountsSchema))
    body: ApplyCheckDiscountsInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<CheckResponse> {
    return this.checks.applyDiscounts(checkId, body, actor, meta);
  }

  @Post(':id/cobrar')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mesas.cuentas.cobrar)
  @Idempotent()
  pay(
    @Param('id', ParseIntPipe) checkId: number,
    @Body(new ZodValidationPipe(chargeCheckSchema)) body: ChargeCheckInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<CheckResponse> {
    return this.checks.pay(checkId, body, actor, meta);
  }
}
