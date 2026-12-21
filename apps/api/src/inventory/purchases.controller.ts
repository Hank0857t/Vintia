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
  annulPurchaseSchema,
  createPurchaseSchema,
  listPurchasesQuerySchema,
  type AnnulPurchaseInput,
  type CreatePurchaseInput,
  type ListPurchasesQuery,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { RequestMetaParam } from '../common/decorators/request-meta.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  PurchasesService,
  type PurchaseListResponse,
  type PurchaseResponse,
} from './purchases.service';

@Controller('compras')
export class PurchasesController {
  constructor(private readonly purchases: PurchasesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.inventario.compras.ver)
  list(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(listPurchasesQuerySchema)) query: ListPurchasesQuery,
  ): Promise<PurchaseListResponse> {
    return this.purchases.list(actor, query);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.inventario.compras.ver)
  getById(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<PurchaseResponse> {
    return this.purchases.getById(actor, id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.inventario.compras.crear)
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(createPurchaseSchema)) body: CreatePurchaseInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<PurchaseResponse> {
    return this.purchases.create(body, actor, meta);
  }

  @Post(':id/anular')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.inventario.compras.anular)
  @Idempotent()
  annul(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(annulPurchaseSchema)) body: AnnulPurchaseInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<PurchaseResponse> {
    return this.purchases.annul(id, body, actor, meta);
  }
}
