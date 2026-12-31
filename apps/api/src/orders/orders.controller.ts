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
  createOrderSchema,
  listOrdersQuerySchema,
  orderReasonSchema,
  reassignOrderSchema,
  revertDeliverySchema,
  type CreateOrderInput,
  type ListOrdersQuery,
  type OrderReasonInput,
  type ReassignOrderInput,
  type RevertDeliveryInput,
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
import type { OrderItemResponse } from './order.types';
import {
  OrdersService,
  type CreateOrderResponse,
  type OrderListResponse,
} from './orders.service';

@Controller('pedidos')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @RequireAnyPermissions(
    PERMISSIONS.mesas.pedidos.aceptar,
    PERMISSIONS.mesas.pedidos.confirmar,
    PERMISSIONS.notificaciones.pedidos.recibir,
  )
  list(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(listOrdersQuerySchema)) query: ListOrdersQuery,
  ): Promise<OrderListResponse> {
    return this.orders.list(actor, query);
  }

  @Get(':id')
  @RequireAnyPermissions(
    PERMISSIONS.mesas.pedidos.aceptar,
    PERMISSIONS.mesas.pedidos.confirmar,
    PERMISSIONS.notificaciones.pedidos.recibir,
  )
  getById(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<OrderItemResponse> {
    return this.orders.getById(actor, id);
  }

  @Post(':id/confirmar')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mesas.pedidos.confirmar)
  @Idempotent()
  confirm(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    return this.orders.confirm(id, actor, meta);
  }

  @Post(':id/aceptar')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mesas.pedidos.aceptar)
  @Idempotent()
  accept(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    return this.orders.accept(id, actor, meta);
  }

  @Post(':id/liberar')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mesas.pedidos.liberar)
  @Idempotent()
  release(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    return this.orders.release(id, actor, meta);
  }

  @Post(':id/reasignar')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mesas.pedidos.reasignar)
  @Idempotent()
  reassign(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(reassignOrderSchema)) body: ReassignOrderInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    return this.orders.reassign(id, body, actor, meta);
  }

  /** Pasa un pedido aceptado a `EN_PREPARACION` (barra/cocina). */
  @Post(':id/preparar')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mesas.pedidos.aceptar)
  @Idempotent()
  prepare(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    return this.orders.prepare(id, actor, meta);
  }

  /** Marca `LISTO` un pedido en preparación (paso opcional antes de entregar). */
  @Post(':id/listo')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mesas.pedidos.aceptar)
  @Idempotent()
  ready(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    return this.orders.ready(id, actor, meta);
  }

  @Post(':id/entregar')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mesas.pedidos.entregar)
  @Idempotent()
  deliver(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    return this.orders.deliver(id, actor, meta);
  }

  @Post(':id/revertir-entrega')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mesas.pedidos.revertirEntrega)
  @Idempotent()
  revertDelivery(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(revertDeliverySchema)) body: RevertDeliveryInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    return this.orders.revertDelivery(id, body, actor, meta);
  }

  @Post(':id/anular')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.mesas.pedidos.anular)
  @Idempotent()
  cancel(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(orderReasonSchema)) body: OrderReasonInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    return this.orders.cancel(id, body, actor, meta);
  }
}

/** Registro de pedidos por el personal sobre una sesión de mesa abierta. */
@Controller('sesiones')
export class SessionOrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post(':id/pedidos')
  @RequirePermissions(PERMISSIONS.mesas.pedidos.registrar)
  @Idempotent()
  create(
    @Param('id', ParseIntPipe) sessionId: number,
    @Body(new ZodValidationPipe(createOrderSchema)) body: CreateOrderInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<CreateOrderResponse> {
    return this.orders.create(sessionId, body, actor, meta);
  }
}
