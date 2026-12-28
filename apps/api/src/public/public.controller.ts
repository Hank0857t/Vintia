import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  createGuestOrderSchema,
  guestJoinSchema,
  tableOpenRequestSchema,
  type CreateGuestOrderInput,
  type GuestJoinInput,
  type TableOpenRequestInput,
} from '@vintia/shared';
import type {
  CreateGuestOrderResponse,
  GuestOrderItemResponse,
  GuestOrderListResponse,
} from '../orders/orders.service';
import type { GuestAuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentGuest } from '../common/decorators/current-guest.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { Public } from '../common/decorators/public.decorator';
import { RequestMetaParam } from '../common/decorators/request-meta.decorator';
import { GuestAuthGuard } from '../common/guards/guest-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  PublicService,
  type CartaResponse,
  type GuestJoinResponse,
  type PublicBrand,
  type PublicCartaResponse,
  type PublicTableResponse,
  type TableOpenRequestResponse,
} from './public.service';
import {
  RouletteService,
  type RouletteSpinResponse,
  type RouletteStatusResponse,
} from './roulette.service';

@Controller('publico')
@Public()
export class PublicController {
  constructor(
    private readonly publicService: PublicService,
    private readonly rouletteService: RouletteService,
  ) {}

  @Get('mesas/:qrToken')
  getTable(@Param('qrToken') qrToken: string): Promise<PublicTableResponse> {
    return this.publicService.getTableByQr(qrToken);
  }

  /** Marca del local por defecto para el login y pantallas sin sesión. */
  @Get('marca')
  getBrand(): Promise<PublicBrand> {
    return this.publicService.getPublicBrand();
  }

  /** Carta pública por QR (sin login de invitado): marca del local, mesa y productos. */
  @Get('mesas/:qrToken/carta')
  getPublicCarta(
    @Param('qrToken') qrToken: string,
    @Query('deviceId') deviceId?: string,
  ): Promise<PublicCartaResponse> {
    return this.publicService.getCartaByQr(qrToken, deviceId);
  }

  @Post('mesas/:qrToken/solicitud-apertura')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  requestTableOpen(
    @Param('qrToken') qrToken: string,
    @Body(new ZodValidationPipe(tableOpenRequestSchema)) body: TableOpenRequestInput,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<TableOpenRequestResponse> {
    return this.publicService.requestTableOpen(qrToken, body, meta);
  }

  @Post('mesas/:qrToken/unirse')
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  join(
    @Param('qrToken') qrToken: string,
    @Body(new ZodValidationPipe(guestJoinSchema)) body: GuestJoinInput,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<GuestJoinResponse> {
    return this.publicService.joinTable(qrToken, body, meta);
  }

  @Get('carta')
  @UseGuards(GuestAuthGuard)
  getCarta(@CurrentGuest() guest: GuestAuthUser): Promise<CartaResponse> {
    return this.publicService.getCarta(guest);
  }

  @Get('pedidos')
  @UseGuards(GuestAuthGuard)
  listOrders(@CurrentGuest() guest: GuestAuthUser): Promise<GuestOrderListResponse> {
    return this.publicService.listOrders(guest);
  }

  @Post('pedidos')
  @UseGuards(GuestAuthGuard)
  @Idempotent()
  createOrder(
    @Body(new ZodValidationPipe(createGuestOrderSchema)) body: CreateGuestOrderInput,
    @CurrentGuest() guest: GuestAuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<CreateGuestOrderResponse> {
    return this.publicService.createOrder(guest, body, meta);
  }

  @Post('pedidos/:id/cancelar')
  @HttpCode(200)
  @UseGuards(GuestAuthGuard)
  @Idempotent()
  cancelOrder(
    @Param('id', ParseIntPipe) id: number,
    @CurrentGuest() guest: GuestAuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<GuestOrderItemResponse> {
    return this.publicService.cancelOrder(guest, id, meta);
  }

  @Get('ruleta')
  @UseGuards(GuestAuthGuard)
  getRoulette(@CurrentGuest() guest: GuestAuthUser): Promise<RouletteStatusResponse> {
    return this.rouletteService.getStatus(guest);
  }

  @Post('ruleta/girar')
  @HttpCode(200)
  @UseGuards(GuestAuthGuard)
  @Idempotent()
  spinRoulette(
    @CurrentGuest() guest: GuestAuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<RouletteSpinResponse> {
    return this.rouletteService.spin(guest, meta);
  }
}
