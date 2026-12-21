import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  PERMISSIONS,
  dashboardPurchasesQuerySchema,
  dashboardRangeQuerySchema,
  dashboardSalesQuerySchema,
  dashboardTopProductsQuerySchema,
  type DashboardPurchasesQuery,
  type DashboardRangeQuery,
  type DashboardSalesQuery,
  type DashboardTopProductsQuery,
} from '@vintia/shared';
import type { AuthUser } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  DashboardService,
  type DashboardCashResponse,
  type DashboardLowStockResponse,
  type DashboardPurchasesResponse,
  type DashboardSalesResponse,
  type DashboardSummaryResponse,
  type DashboardTimesResponse,
  type DashboardTopProductsResponse,
} from './dashboard.service';

@Controller('dashboard')
@RequirePermissions(PERMISSIONS.dashboard.estadisticas.ver)
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('resumen')
  getSummary(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(dashboardRangeQuerySchema)) query: DashboardRangeQuery,
  ): Promise<DashboardSummaryResponse> {
    return this.dashboard.getSummary(actor, query);
  }

  @Get('ventas')
  getSales(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(dashboardSalesQuerySchema)) query: DashboardSalesQuery,
  ): Promise<DashboardSalesResponse> {
    return this.dashboard.getSales(actor, query);
  }

  @Get('productos-top')
  getTopProducts(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(dashboardTopProductsQuerySchema)) query: DashboardTopProductsQuery,
  ): Promise<DashboardTopProductsResponse> {
    return this.dashboard.getTopProducts(actor, query);
  }

  @Get('compras')
  getPurchases(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(dashboardPurchasesQuerySchema)) query: DashboardPurchasesQuery,
  ): Promise<DashboardPurchasesResponse> {
    return this.dashboard.getPurchases(actor, query);
  }

  @Get('caja')
  getCash(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(dashboardRangeQuerySchema)) query: DashboardRangeQuery,
  ): Promise<DashboardCashResponse> {
    return this.dashboard.getCash(actor, query);
  }

  @Get('stock-bajo')
  getLowStock(@CurrentUser() actor: AuthUser): Promise<DashboardLowStockResponse> {
    return this.dashboard.getLowStock(actor);
  }

  @Get('tiempos')
  getTimes(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(dashboardRangeQuerySchema)) query: DashboardRangeQuery,
  ): Promise<DashboardTimesResponse> {
    return this.dashboard.getTimes(actor, query);
  }

  @Get('exportar/excel')
  async exportExcel(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(dashboardRangeQuerySchema)) query: DashboardRangeQuery,
    @Res() response: Response,
  ): Promise<void> {
    const file = await this.dashboard.exportExcel(actor, query);
    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    response.send(file.content);
  }
}
