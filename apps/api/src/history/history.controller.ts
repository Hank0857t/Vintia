import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  PERMISSIONS,
  historyExportQuerySchema,
  historyListQuerySchema,
  type HistoryExportQuery,
  type HistoryListQuery,
} from '@vintia/shared';
import type { AuthUser } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  HistoryService,
  type HistoryListResponse,
} from './history.service';

@Controller('historial')
export class HistoryController {
  constructor(private readonly history: HistoryService) {}

  /** Exporta el historial filtrado a CSV (UTF-8 con BOM; máx. 5000 filas). */
  @Get('exportar')
  @RequirePermissions(PERMISSIONS.historial.exportar)
  async exportCsv(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(historyExportQuerySchema)) query: HistoryExportQuery,
    @Res() response: Response,
  ): Promise<void> {
    const file = await this.history.exportCsv(actor, query);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    if (file.truncated) response.setHeader('X-Export-Truncated', 'true');
    response.send(file.content);
  }

  /** Historial propio del usuario autenticado. */
  @Get('mio')
  @RequirePermissions(PERMISSIONS.historial.verPropio)
  listMine(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(historyListQuerySchema)) query: HistoryListQuery,
  ): Promise<HistoryListResponse> {
    return this.history.listMine(actor, query);
  }

  /** Historial general del local con filtros y paginación. */
  @Get()
  @RequirePermissions(PERMISSIONS.historial.ver)
  list(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(historyListQuerySchema)) query: HistoryListQuery,
  ): Promise<HistoryListResponse> {
    return this.history.list(actor, query);
  }
}
