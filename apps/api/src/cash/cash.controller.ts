import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  PERMISSIONS,
  closeCashRegisterSchema,
  createCashMovementSchema,
  listCashMovementsQuerySchema,
  openCashRegisterSchema,
  type CloseCashRegisterInput,
  type CreateCashMovementInput,
  type ListCashMovementsQuery,
  type OpenCashRegisterInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { RequestMetaParam } from '../common/decorators/request-meta.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  CashService,
  type CashCurrentResponse,
  type CashMovementDetailResponse,
  type CashMovementListResponse,
  type CashMovementResponse,
  type CashRegisterResponse,
} from './cash.service';

@Controller('caja')
export class CashController {
  constructor(private readonly cash: CashService) {}

  @Post('apertura')
  @RequirePermissions(PERMISSIONS.caja.apertura.ejecutar)
  @Idempotent()
  open(
    @Body(new ZodValidationPipe(openCashRegisterSchema)) body: OpenCashRegisterInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<CashRegisterResponse> {
    return this.cash.open(body, actor, meta);
  }

  @Post('cierre')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.caja.cierre.ejecutar)
  @Idempotent()
  close(
    @Body(new ZodValidationPipe(closeCashRegisterSchema)) body: CloseCashRegisterInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<CashRegisterResponse> {
    return this.cash.close(body, actor, meta);
  }

  @Get('actual')
  @RequirePermissions(PERMISSIONS.caja.movimientos.ver)
  getCurrent(@CurrentUser() actor: AuthUser): Promise<CashCurrentResponse> {
    return this.cash.getCurrent(actor);
  }

  @Get('movimientos')
  @RequirePermissions(PERMISSIONS.caja.movimientos.ver)
  listMovements(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(listCashMovementsQuerySchema)) query: ListCashMovementsQuery,
  ): Promise<CashMovementListResponse> {
    return this.cash.listMovements(actor, query);
  }

  @Get('movimientos/:id/detalle')
  @RequirePermissions(PERMISSIONS.caja.movimientos.ver)
  getMovementDetail(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
  ): Promise<CashMovementDetailResponse> {
    return this.cash.getMovementDetail(actor, id);
  }

  @Post('movimientos')
  @RequirePermissions(PERMISSIONS.caja.movimientos.crear)
  @Idempotent()
  addMovement(
    @Body(new ZodValidationPipe(createCashMovementSchema)) body: CreateCashMovementInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<CashMovementResponse> {
    return this.cash.addMovement(body, actor, meta);
  }
}
