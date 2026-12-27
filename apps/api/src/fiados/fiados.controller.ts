import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  PERMISSIONS,
  createCustomerSchema,
  fiadoCheckSchema,
  fiadoSplitSchema,
  listCustomerDebtsQuerySchema,
  listCustomersQuerySchema,
  lookupDocumentSchema,
  payCustomerDebtSchema,
  returnCustomerDebtSchema,
  updateCustomerSchema,
  type CreateCustomerInput,
  type FiadoCheckInput,
  type FiadoSplitInput,
  type ListCustomerDebtsQuery,
  type ListCustomersQuery,
  type LookupDocumentInput,
  type PayCustomerDebtInput,
  type ReturnCustomerDebtInput,
  type UpdateCustomerInput,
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
import type { CheckResponse } from '../tables/table.types';
import {
  FiadosService,
  type CustomerDebtListResponse,
  type CustomerDebtResponse,
  type CustomerListResponse,
  type CustomerResponse,
  type DocumentLookupResponse,
  type SplitFiadoResponse,
} from './fiados.service';

@Controller('clientes')
export class ClientesController {
  constructor(private readonly fiados: FiadosService) {}

  @Get()
  @RequireAnyPermissions(
    PERMISSIONS.fiados.clientes.ver,
    PERMISSIONS.fiados.ver,
    PERMISSIONS.fiados.autorizar,
    PERMISSIONS.fiados.cobrar,
  )
  list(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(listCustomersQuerySchema)) query: ListCustomersQuery,
  ): Promise<CustomerListResponse> {
    return this.fiados.listCustomers(actor, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.fiados.clientes.gestionar)
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(createCustomerSchema)) body: CreateCustomerInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<CustomerResponse> {
    return this.fiados.createCustomer(body, actor, meta);
  }

  @Post('consultar-documento')
  @HttpCode(200)
  @RequireAnyPermissions(
    PERMISSIONS.fiados.clientes.gestionar,
    PERMISSIONS.fiados.autorizar,
  )
  @Idempotent()
  lookupDocument(
    @Body(new ZodValidationPipe(lookupDocumentSchema)) body: LookupDocumentInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<DocumentLookupResponse> {
    return this.fiados.lookupDocument(body, actor, meta);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.fiados.clientes.gestionar)
  @Idempotent()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateCustomerSchema)) body: UpdateCustomerInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<CustomerResponse> {
    return this.fiados.updateCustomer(id, body, actor, meta);
  }
}

@Controller('fiados')
export class FiadosController {
  constructor(private readonly fiados: FiadosService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.fiados.ver)
  list(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(listCustomerDebtsQuerySchema))
    query: ListCustomerDebtsQuery,
  ): Promise<CustomerDebtListResponse> {
    return this.fiados.listDebts(actor, query);
  }

  @Post(':id/pagos')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.fiados.cobrar)
  @Idempotent()
  pay(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(payCustomerDebtSchema)) body: PayCustomerDebtInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<CustomerDebtResponse> {
    return this.fiados.payDebt(id, body, actor, meta);
  }

  @Post(':id/devoluciones')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.fiados.cobrar)
  @Idempotent()
  returnDebt(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(returnCustomerDebtSchema)) body: ReturnCustomerDebtInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<CustomerDebtResponse> {
    return this.fiados.returnDebt(id, body, actor, meta);
  }
}

@Controller('cuentas')
export class CuentasFiadoController {
  constructor(private readonly fiados: FiadosService) {}

  @Post(':id/fiar')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.fiados.autorizar)
  @Idempotent()
  fiar(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(fiadoCheckSchema)) body: FiadoCheckInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<CheckResponse> {
    return this.fiados.fiarCheck(id, body, actor, meta);
  }

  @Post(':id/fiar-repartido')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.fiados.autorizar)
  @Idempotent()
  fiarRepartido(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(fiadoSplitSchema)) body: FiadoSplitInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<SplitFiadoResponse> {
    return this.fiados.fiarSplitCheck(id, body, actor, meta);
  }
}
