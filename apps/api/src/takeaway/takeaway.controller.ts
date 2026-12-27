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
  annulTakeawaySaleSchema,
  createTakeawaySaleSchema,
  listTakeawaySalesQuerySchema,
  returnTakeawaySaleSchema,
  type AnnulTakeawaySaleInput,
  type CreateTakeawaySaleInput,
  type ListTakeawaySalesQuery,
  type ReturnTakeawaySaleInput,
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
import {
  TakeawayService,
  type TakeawaySaleListResponse,
  type TakeawaySaleResponse,
} from './takeaway.service';

@Controller('mostrador')
export class TakeawayController {
  constructor(private readonly takeaway: TakeawayService) {}

  @Get('ventas')
  @RequireAnyPermissions(
    PERMISSIONS.mostrador.vender,
    PERMISSIONS.mesas.cuentas.cobrar,
  )
  list(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(listTakeawaySalesQuerySchema))
    query: ListTakeawaySalesQuery,
  ): Promise<TakeawaySaleListResponse> {
    return this.takeaway.list(actor, query);
  }

  @Post('ventas/:id/devolver')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mostrador.anular)
  @Idempotent()
  returnItems(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(returnTakeawaySaleSchema))
    body: ReturnTakeawaySaleInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<TakeawaySaleResponse> {
    return this.takeaway.returnItems(id, body, actor, meta);
  }

  @Post('ventas/:id/anular')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mostrador.anular)
  @Idempotent()
  annul(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(annulTakeawaySaleSchema))
    body: AnnulTakeawaySaleInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<TakeawaySaleResponse> {
    return this.takeaway.annul(id, body, actor, meta);
  }

  @Post('ventas')
  @RequireAnyPermissions(
    PERMISSIONS.mostrador.vender,
    PERMISSIONS.mesas.cuentas.cobrar,
  )
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(createTakeawaySaleSchema)) body: CreateTakeawaySaleInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<TakeawaySaleResponse> {
    return this.takeaway.create(body, actor, meta);
  }
}
