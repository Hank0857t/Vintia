import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  PERMISSIONS,
  emitBillingSchema,
  listBillingDocumentsQuerySchema,
  listBillingSalesQuerySchema,
  type EmitBillingInput,
  type ListBillingDocumentsQuery,
  type ListBillingSalesQuery,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { RequestMetaParam } from '../common/decorators/request-meta.decorator';
import { RequireAnyPermissions, RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  BillingService,
  type BillingDocumentListResponse,
  type BillingDocumentResponse,
  type BillingDocumentSummary,
  type BillingSalesResponse,
  type EmitBillingResponse,
} from './billing.service';

@Controller('comprobantes')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.facturacion.ver)
  list(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(listBillingDocumentsQuerySchema))
    query: ListBillingDocumentsQuery,
  ): Promise<BillingDocumentListResponse> {
    return this.billing.listDocuments(actor, query);
  }

  @Get('ventas')
  @RequirePermissions(PERMISSIONS.facturacion.ver)
  sales(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(listBillingSalesQuerySchema)) query: ListBillingSalesQuery,
  ): Promise<BillingSalesResponse> {
    return this.billing.listSales(actor, query);
  }

  @Post('emitir')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.facturacion.emitir)
  @Idempotent()
  emit(
    @Body(new ZodValidationPipe(emitBillingSchema)) body: EmitBillingInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<EmitBillingResponse> {
    return this.billing.emitFromSales(body, actor, meta);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.facturacion.ver)
  getById(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
  ): Promise<BillingDocumentResponse> {
    return this.billing.getDocument(actor, id);
  }

  @Get(':id/xml')
  @RequireAnyPermissions(PERMISSIONS.facturacion.ver, PERMISSIONS.facturacion.emitir)
  async getXml(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.billing.getXml(actor, id);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    return new StreamableFile(Buffer.from(file.xml, 'utf8'));
  }

  @Get(':id/pdf')
  @RequireAnyPermissions(PERMISSIONS.facturacion.ver, PERMISSIONS.facturacion.emitir)
  async getPdf(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.billing.getPdf(actor, id, meta);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
    return new StreamableFile(file.data);
  }

  @Post(':id/reintentar')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.facturacion.emitir)
  @Idempotent()
  retry(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<BillingDocumentSummary> {
    return this.billing.retry(id, actor, meta);
  }

  @Post(':id/descartar')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.facturacion.emitir)
  @Idempotent()
  discard(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<BillingDocumentSummary> {
    return this.billing.discard(id, actor, meta);
  }
}
