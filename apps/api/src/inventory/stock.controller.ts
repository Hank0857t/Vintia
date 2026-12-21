import {
  Body,
  Controller,
  Get,
  Post,
  Query,
} from '@nestjs/common';
import {
  PERMISSIONS,
  adjustStockSchema,
  listAdjustmentsQuerySchema,
  listStockQuerySchema,
  type AdjustStockInput,
  type ListAdjustmentsQuery,
  type ListStockQuery,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { RequestMetaParam } from '../common/decorators/request-meta.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  StockService,
  type AdjustmentListResponse,
  type AdjustStockResponse,
  type StockItemResponse,
} from './stock.service';

@Controller('stock')
export class StockController {
  constructor(private readonly stock: StockService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.inventario.stock.ver)
  list(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(listStockQuerySchema)) query: ListStockQuery,
  ): Promise<StockItemResponse[]> {
    return this.stock.list(actor, query);
  }

  @Get('alertas')
  @RequirePermissions(PERMISSIONS.inventario.stock.ver)
  alerts(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(listStockQuerySchema)) query: ListStockQuery,
  ): Promise<StockItemResponse[]> {
    return this.stock.alerts(actor, query);
  }
}

@Controller('ajustes-stock')
export class AdjustmentsController {
  constructor(private readonly stock: StockService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.inventario.ajustes.ver)
  list(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(listAdjustmentsQuerySchema)) query: ListAdjustmentsQuery,
  ): Promise<AdjustmentListResponse> {
    return this.stock.listAdjustments(actor, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.inventario.ajustes.crear)
  @Idempotent()
  adjust(
    @Body(new ZodValidationPipe(adjustStockSchema)) body: AdjustStockInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<AdjustStockResponse> {
    return this.stock.adjust(body, actor, meta);
  }
}
