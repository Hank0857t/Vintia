import { createHash, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  Prisma,
  type AccountMode,
  type TableOpenRequestStatus,
} from '@prisma/client';
import type {
  AreaRef,
  CreateGuestOrderInput,
  GuestJoinInput,
  TableOpenRequestInput,
  TaxAffectation,
} from '@vintia/shared';
import {
  calculateLineTotalsFromNet,
  calculateManualDiscount,
  dec,
  formatMoney,
  formatQuantity,
  formatRate,
  roundMoney,
} from '../common/money';
import type { GuestAuthUser, RequestMeta } from '../common/auth/auth-user';
import type { GuestTokenPayload } from '../common/auth/token-payloads';
import {
  DOMAIN_EVENTS,
  type TableOpenRequestEvent,
} from '../common/events/domain-events';
import {
  lockOpenCashRegister,
  lockSessionRow,
  lockStockProducts,
  lockTableRow,
} from '../common/prisma-locks';
import {
  baseQuantityFor,
  priceForSaleChannel,
  resolvePresentation,
  volumeDiscountPercentForLine,
} from '../common/presentations';
import { resolveProductOptions } from '../common/product-options';
import {
  availableQuantitiesByProduct,
  reservedQuantitiesByProduct,
} from '../common/stock-reservations';
import { createOpenCheck } from '../common/check-totals';
import { ActivityService } from '../activity/activity.service';
import { OrderRecipientsService } from '../notifications/order-recipients.service';
import {
  OrdersService,
  type CreateGuestOrderResponse,
  type GuestOrderItemResponse,
  type GuestOrderListResponse,
} from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { parseDurationToSeconds } from '../auth/auth.utils';
import { OutboxService } from '../common/outbox/outbox.service';
import { RedisService } from '../common/redis/redis.service';

export interface PublicBrand {
  id: number;
  name: string;
  logoUrl: string | null;
  primaryColor: string;
  loginImageUrl: string | null;
}

export interface PublicTableResponse {
  branch: PublicBrand;
  table: {
    number: string;
    name: string | null;
    zone: string | null;
    capacity: number | null;
  };
  sessionOpen: boolean;
  accountMode: AccountMode | null;
}

export interface GuestJoinResponse {
  token: string;
  tokenType: 'Bearer';
  expiresIn: number;
  guest: { id: number; alias: string };
  session: {
    id: number;
    tableId: number;
    tableNumber: string;
    tableName: string | null;
    zone: string | null;
    accountMode: AccountMode;
    checkId: number;
  };
  branch: PublicBrand;
}

export interface PublicCartaResponse {
  branch: PublicBrand;
  table: {
    number: string;
    name: string | null;
    zone: string | null;
    capacity: number | null;
  };
  sessionOpen: boolean;
  accountMode: AccountMode | null;
  items: CartaProduct[];
  /** Productos destacados: los más pedidos disponibles en este local. */
  destacados: CartaProduct[];
  orderingEnabled: boolean;
  orderingMessage: string | null;
  requestOpenEnabled: boolean;
  requestOpenMessage: string | null;
  openRequest: {
    id: number;
    status: TableOpenRequestStatus;
    alias: string;
  } | null;
  confirmationRequired: boolean;
  customerCancelWindowMinutes: number;
}

export interface TableOpenRequestResponse {
  id: number;
  status: TableOpenRequestStatus;
  tableNumber: string;
  itemCount: number;
  estimatedTotal: string;
}

export interface CartaProduct {
  id: number;
  name: string;
  description: string | null;
  imageUrl: string | null;
  categoryName: string;
  brandName: string | null;
  area: AreaRef;
  taxAffectation: TaxAffectation;
  salePrice: string;
  takeawayPrice: string;
  volumeDiscountMinQuantity: string | null;
  volumeDiscountPercent: string | null;
  unit: string;
  unitName: string;
  presentations: Array<{
    id: number;
    name: string;
    factor: string;
    salePrice: string;
    takeawayPrice: string;
    volumeDiscountMinQuantity: string | null;
    volumeDiscountPercent: string | null;
  }>;
  optionGroups: Array<{
    id: number;
    name: string;
    required: boolean;
    multiple: boolean;
    options: Array<{ id: number; name: string; priceDelta: string }>;
  }>;
  taxRate: string;
  priceIncludesIgv: boolean;
  availableStock: string;
}

export interface CartaResponse {
  items: CartaProduct[];
  /** Productos destacados: los más pedidos disponibles en este local. */
  destacados: CartaProduct[];
  orderingEnabled: boolean;
  orderingMessage: string | null;
  confirmationRequired: boolean;
  session: {
    id: number;
    tableId: number;
    tableNumber: string;
    tableName: string | null;
    zone: string | null;
    accountMode: AccountMode;
    guestAlias: string;
  };
}

const MAX_JOIN_FAILURES = 5;
const JOIN_FAILURE_WINDOW_MS = 10 * 60 * 1000;

function safePinEquals(expected: string, provided: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Endpoints públicos de la app del cliente: lectura de la mesa por QR, ingreso
 * con PIN de sesión + alias + declaración de edad, carta, pedidos y
 * cancelación dentro de la ventana configurada. Precios, stock y totales se
 * calculan siempre en el servidor.
 */
@Injectable()
export class PublicService {
  private readonly joinFailures = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly activity: ActivityService,
    private readonly orders: OrdersService,
    private readonly recipients: OrderRecipientsService,
    private readonly outbox: OutboxService,
    private readonly redis: RedisService,
  ) {}

  async getTableByQr(qrToken: string): Promise<PublicTableResponse> {
    const table = await this.findTableByToken(qrToken);
    const [brand, openSession] = await Promise.all([
      this.getBrand(table.branch),
      this.prisma.tableSession.findFirst({
        where: { tableId: table.id, closedAt: null },
        orderBy: { openedAt: 'desc' },
        select: { accountMode: true },
      }),
    ]);
    return {
      branch: brand,
      table: {
        number: table.number,
        name: table.name,
        zone: table.zone,
        capacity: table.capacity,
      },
      sessionOpen: openSession !== null,
      accountMode: openSession?.accountMode ?? null,
    };
  }

  /** Carta pública por QR: el cliente ve la carta con la marca del local sin PIN. */
  async getCartaByQr(qrToken: string, deviceId?: string): Promise<PublicCartaResponse> {
    const table = await this.findTableByToken(qrToken);
    const normalizedDevice = deviceId?.trim().slice(0, 100) ?? '';
    const [brand, session, settings, items, openRegister, latestRequest] = await Promise.all([
      this.getBrand(table.branch),
      this.prisma.tableSession.findFirst({
        where: { tableId: table.id, closedAt: null },
        orderBy: { openedAt: 'desc' },
        select: { id: true, accountMode: true },
      }),
      this.prisma.localSettings.findUnique({
        where: { branchId: table.branch.id },
        select: {
          requireOrderConfirmation: true,
          blockQrOrdersWithoutStaff: true,
          customerCancelWindowMinutes: true,
        },
      }),
      this.loadCartaProducts(table.branch.id),
      this.prisma.cashRegister.findFirst({
        where: { branchId: table.branch.id, status: 'ABIERTA' },
        select: { id: true },
      }),
      normalizedDevice.length >= 8
        ? this.prisma.tableOpenRequest.findFirst({
            where: { tableId: table.id, deviceId: normalizedDevice },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: { id: true, status: true, alias: true },
          })
        : Promise.resolve(null),
    ]);

    let ordering: { orderingEnabled: boolean; orderingMessage: string | null } = {
      orderingEnabled: false,
      orderingMessage: null,
    };
    let requestOpenEnabled = false;
    let requestOpenMessage: string | null = null;
    if (session) {
      ordering = await this.resolveOrdering(
        table.branch.id,
        table.assignedWaiterId,
        settings,
        true,
      );
    } else if (openRegister) {
      requestOpenEnabled = true;
    } else {
      requestOpenMessage = 'La caja está cerrada. Pide al personal que abra la mesa.';
    }
    const destacados = await this.loadFeaturedProducts(table.branch.id, items);

    return {
      branch: brand,
      table: {
        number: table.number,
        name: table.name,
        zone: table.zone,
        capacity: table.capacity,
      },
      sessionOpen: session !== null,
      accountMode: session?.accountMode ?? null,
      items,
      destacados,
      orderingEnabled: ordering.orderingEnabled,
      orderingMessage: ordering.orderingMessage,
      requestOpenEnabled,
      requestOpenMessage,
      openRequest: latestRequest,
      confirmationRequired: settings?.requireOrderConfirmation ?? true,
      customerCancelWindowMinutes: settings?.customerCancelWindowMinutes ?? 2,
    };
  }

  /** Crea o actualiza la solicitud de apertura de una mesa libre para un dispositivo. */
  async requestTableOpen(
    qrToken: string,
    input: TableOpenRequestInput,
    meta: RequestMeta,
  ): Promise<TableOpenRequestResponse> {
    const table = await this.findTableByToken(qrToken);
    const deviceId = input.deviceId.trim();
    const result = await this.prisma.$transaction(async (tx) => {
      await lockTableRow(tx, table.id);
      const freshTable = await tx.table.findFirst({
        where: { id: table.id, branchId: table.branch.id },
        select: { id: true, number: true, isActive: true, branchId: true },
      });
      if (!freshTable || !freshTable.isActive) {
        throw new NotFoundException('La mesa no está disponible.');
      }
      const openSession = await tx.tableSession.findFirst({
        where: { tableId: freshTable.id, closedAt: null },
        select: { id: true },
      });
      if (openSession) {
        throw new ConflictException(
          'La mesa ya está abierta. Actualiza la carta e intenta pedir de nuevo.',
        );
      }
      const openRegisterId = await lockOpenCashRegister(tx, freshTable.branchId);
      if (openRegisterId === null) {
        throw new ConflictException(
          'La caja está cerrada. Pide al personal que abra la mesa.',
        );
      }

      const productIds = Array.from(new Set(input.items.map((item) => item.productId)));
      const products = await tx.product.findMany({
        where: { id: { in: productIds } },
        include: {
          presentations: {
            select: {
              id: true,
              name: true,
              factor: true,
              salePrice: true,
              takeawayPrice: true,
              volumeDiscountMinQuantity: true,
              volumeDiscountPercent: true,
              isActive: true,
            },
          },
          optionGroups: {
            orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
            include: { options: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] } },
          },
        },
      });
      const productById = new Map(products.map((product) => [product.id, product]));
      for (const line of input.items) {
        const product = productById.get(line.productId);
        if (!product) {
          throw new BadRequestException(`El producto ${line.productId} no existe.`);
        }
        if (!product.isActive) {
          throw new BadRequestException(`El producto "${product.name}" no está disponible.`);
        }
      }
      await lockStockProducts(tx, freshTable.branchId, productIds);
      const availableByProduct = await availableQuantitiesByProduct(
        tx,
        freshTable.branchId,
        productIds,
      );
      const resolvedLines = input.items.map((line) => {
        const product = productById.get(line.productId);
        if (!product) {
          throw new BadRequestException(`El producto ${line.productId} no existe.`);
        }
        const presentation = resolvePresentation(product, line.presentationId);
        const baseQuantity = baseQuantityFor(line.quantity, presentation.factor);
        const selectedOptions = resolveProductOptions(product, line.optionIds);
        return { line, product, presentation, baseQuantity, selectedOptions };
      });
      const neededByProduct = new Map<number, Prisma.Decimal>();
      for (const resolved of resolvedLines) {
        const current =
          neededByProduct.get(resolved.line.productId) ?? new Prisma.Decimal(0);
        neededByProduct.set(resolved.line.productId, current.plus(resolved.baseQuantity));
      }
      for (const [productId, needed] of neededByProduct) {
        const available = availableByProduct.get(productId) ?? new Prisma.Decimal(0);
        if (available.lessThan(needed)) {
          const product = productById.get(productId);
          throw new ConflictException(
            `No hay stock suficiente para "${product?.name ?? `#${productId}`}" (disponible: ${formatQuantity(available)}).`,
          );
        }
      }

      let total = new Prisma.Decimal(0);
      const snapshots = input.items.map((line) => {
        const product = productById.get(line.productId);
        if (!product) throw new BadRequestException('Producto inválido.');
        const presentation = resolvePresentation(product, line.presentationId);
        const saleChannel = line.saleChannel ?? 'LOCAL';
        const selectedOptions = resolveProductOptions(product, line.optionIds);
        const unitPrice = priceForSaleChannel(presentation, saleChannel).plus(
          selectedOptions.totalDelta,
        );
        const baseQuantity = baseQuantityFor(line.quantity, presentation.factor);
        const volumePercent = volumeDiscountPercentForLine(
          product,
          presentation,
          dec(line.quantity),
          baseQuantity,
        );
        const discountAmount = calculateManualDiscount(
          unitPrice,
          line.quantity,
          volumePercent ? 'PERCENT' : null,
          volumePercent,
          volumePercent ? dec(line.quantity) : null,
        );
        const gross = roundMoney(unitPrice.times(dec(line.quantity)));
        const net = gross.minus(discountAmount).lessThan(0)
          ? new Prisma.Decimal(0)
          : gross.minus(discountAmount);
        const lineTotals = calculateLineTotalsFromNet(
          net,
          product.taxRate,
          product.priceIncludesIgv,
          product.taxAffectation,
        );
        total = total.plus(lineTotals.lineTotal);
        return {
          productId: product.id,
          name: product.name,
          presentationId: presentation.presentationId,
          presentationName: presentation.presentationName,
          factor: formatQuantity(presentation.factor),
          quantity: line.quantity,
          baseQuantity: formatQuantity(baseQuantity),
          saleChannel,
          notes: line.notes ?? null,
          selectedOptions: selectedOptions.snapshot,
          unitPrice: formatMoney(unitPrice),
          lineTotal: formatMoney(lineTotals.lineTotal),
        };
      });
      const itemsJson = snapshots as unknown as Prisma.InputJsonValue;
      const now = new Date();
      const existing = await tx.tableOpenRequest.findFirst({
        where: { tableId: freshTable.id, deviceId, status: 'PENDIENTE' },
        orderBy: { id: 'desc' },
      });
      const request = existing
        ? await tx.tableOpenRequest.update({
            where: { id: existing.id },
            data: {
              alias: input.alias,
              ageConfirmedAt: now,
              items: itemsJson,
              estimatedTotal: total,
            },
          })
        : await tx.tableOpenRequest.create({
            data: {
              branchId: freshTable.branchId,
              tableId: freshTable.id,
              alias: input.alias,
              deviceId,
              ageConfirmedAt: now,
              items: itemsJson,
              estimatedTotal: total,
            },
          });
      const itemCount = input.items.reduce((sum, line) => sum + line.quantity, 0);
      const estimatedTotal = formatMoney(total);
      await this.activity.record(
        {
          branchId: freshTable.branchId,
          actorType: 'GUEST',
          actorId: deviceId,
          actorName: input.alias,
          action: 'table.open_requested',
          entityType: 'TableOpenRequest',
          entityId: String(request.id),
          tableId: freshTable.id,
          metadata: {
            tableNumber: freshTable.number,
            alias: input.alias,
            itemCount,
            estimatedTotal,
            items: snapshots,
          },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );
      const payload: TableOpenRequestEvent = {
        branchId: freshTable.branchId,
        requestId: request.id,
        tableId: freshTable.id,
        tableNumber: freshTable.number,
        alias: input.alias,
        itemCount,
        estimatedTotal,
        occurredAt: new Date().toISOString(),
      };
      await this.outbox.enqueueInTx(tx, DOMAIN_EVENTS.TABLE_OPEN_REQUESTED, payload);
      return { request, tableNumber: freshTable.number, itemCount, estimatedTotal };
    });

    return {
      id: result.request.id,
      status: result.request.status,
      tableNumber: result.tableNumber,
      itemCount: result.itemCount,
      estimatedTotal: result.estimatedTotal,
    };
  }

  async joinTable(
    qrToken: string,
    input: GuestJoinInput,
    meta: RequestMeta,
  ): Promise<GuestJoinResponse> {
    const failureKey = `${qrToken}:${input.deviceId}`;
    await this.assertJoinRateLimit(failureKey);

    const table = await this.findTableByToken(qrToken);
    const preview = await this.prisma.tableSession.findFirst({
      where: { tableId: table.id, closedAt: null },
      orderBy: { openedAt: 'desc' },
      select: { id: true, pin: true },
    });
    if (!preview) {
      throw new ConflictException(
        'La mesa aún no está abierta. Pide al personal que abra la mesa.',
      );
    }
    if (input.pin !== undefined && !safePinEquals(preview.pin, input.pin)) {
      await this.recordJoinFailure(failureKey);
      throw new UnauthorizedException('PIN incorrecto. Verifica el PIN que muestra el personal.');
    }

    let result: {
      guestId: number;
      alias: string;
      sessionId: number;
      tableId: number;
      tableNumber: string;
      tableName: string | null;
      zone: string | null;
      accountMode: AccountMode;
      checkId: number;
      branchId: number;
      branchName: string;
    };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        await lockSessionRow(tx, preview.id);
        const session = await tx.tableSession.findUnique({
          where: { id: preview.id },
          include: {
            table: { select: { id: true, number: true, name: true, zone: true, isActive: true } },
          },
        });
        if (!session) throw new NotFoundException('La sesión de mesa no existe.');
        if (session.closedAt) {
          throw new ConflictException('La mesa ya fue cerrada. ¡Gracias por tu visita!');
        }
        if (!session.table.isActive || session.branchId !== table.branch.id) {
          throw new ConflictException('La mesa no está disponible.');
        }
        if (input.pin !== undefined && session.pin !== input.pin) {
          throw new UnauthorizedException('PIN incorrecto. Verifica el PIN que muestra el personal.');
        }

        const now = new Date();
        const existingGuest = await tx.guest.findUnique({
          where: { sessionId_deviceId: { sessionId: session.id, deviceId: input.deviceId } },
        });
        const guest = existingGuest
          ? await tx.guest.update({
              where: { id: existingGuest.id },
              data: {
                alias: input.alias,
                ageConfirmedAt: existingGuest.ageConfirmedAt ?? now,
                lastSeenAt: now,
              },
            })
          : await tx.guest.create({
              data: {
                sessionId: session.id,
                alias: input.alias,
                deviceId: input.deviceId,
                ageConfirmedAt: now,
                lastSeenAt: now,
              },
            });
        if (!session.ageConfirmedAt) {
          await tx.tableSession.update({
            where: { id: session.id },
            data: { ageConfirmedAt: now },
          });
        }

        let checkId: number;
        if (session.accountMode === 'SHARED') {
          const sharedCheck = await tx.check.findFirst({
            where: { sessionId: session.id, status: 'ABIERTA' },
            orderBy: { id: 'asc' },
            select: { id: true },
          });
          checkId = sharedCheck
            ? sharedCheck.id
            : (await createOpenCheck(tx, session.id)).id;
        } else {
          const ownCheck = await tx.check.findFirst({
            where: { sessionId: session.id, guestId: guest.id, status: 'ABIERTA' },
            orderBy: { id: 'asc' },
            select: { id: true },
          });
          if (ownCheck) {
            checkId = ownCheck.id;
          } else {
            const created = await createOpenCheck(tx, session.id, {
              label: guest.alias,
              guestId: guest.id,
            });
            checkId = created.id;
          }
        }

        await this.activity.record(
          {
            branchId: session.branchId,
            actorType: 'GUEST',
            actorId: String(guest.id),
            actorName: guest.alias,
            action: 'guest.joined',
            entityType: 'Guest',
            entityId: String(guest.id),
            tableId: session.tableId,
            sessionId: session.id,
            metadata: {
              tableNumber: session.table.number,
              alias: guest.alias,
              deviceId: input.deviceId,
              accountMode: session.accountMode,
              checkId,
            },
            ip: meta.ip,
            deviceInfo: meta.deviceInfo,
          },
          tx,
        );

        return {
          guestId: guest.id,
          alias: guest.alias,
          sessionId: session.id,
          tableId: session.tableId,
          tableNumber: session.table.number,
          tableName: session.table.name,
          zone: session.table.zone,
          accountMode: session.accountMode,
          checkId,
          branchId: session.branchId,
          branchName: table.branch.name,
        };
      });
    } catch (error: unknown) {
      if (error instanceof UnauthorizedException) {
        await this.recordJoinFailure(failureKey);
      }
      throw error;
    }
    await this.clearJoinFailures(failureKey);

    const expiresIn = parseDurationToSeconds(
      this.config.get<string>('JWT_GUEST_EXPIRES_IN') ?? '6h',
      21_600,
    );
    const token = await this.jwtService.signAsync(
      {
        sub: result.guestId,
        sessionId: result.sessionId,
        tableId: result.tableId,
        branchId: result.branchId,
        type: 'guest',
      } satisfies GuestTokenPayload,
      {
        secret: this.config.getOrThrow<string>('JWT_GUEST_SECRET'),
        expiresIn,
      },
    );

    const brand = await this.getBrand({ id: result.branchId, name: result.branchName });
    return {
      token,
      tokenType: 'Bearer',
      expiresIn,
      guest: { id: result.guestId, alias: result.alias },
      session: {
        id: result.sessionId,
        tableId: result.tableId,
        tableNumber: result.tableNumber,
        tableName: result.tableName,
        zone: result.zone,
        accountMode: result.accountMode,
        checkId: result.checkId,
      },
      branch: brand,
    };
  }

  async getCarta(guest: GuestAuthUser): Promise<CartaResponse> {
    const [session, settings, items] = await Promise.all([
      this.prisma.tableSession.findUnique({
        where: { id: guest.sessionId },
        select: {
          id: true,
          tableId: true,
          accountMode: true,
          table: { select: { number: true, name: true, zone: true, assignedWaiterId: true } },
        },
      }),
      this.prisma.localSettings.findUnique({
        where: { branchId: guest.branchId },
        select: { requireOrderConfirmation: true, blockQrOrdersWithoutStaff: true },
      }),
      this.loadCartaProducts(guest.branchId),
    ]);
    if (!session) throw new NotFoundException('La sesión de mesa no existe.');

    const ordering = await this.resolveOrdering(
      guest.branchId,
      session.table.assignedWaiterId,
      settings,
      true,
    );
    const destacados = await this.loadFeaturedProducts(guest.branchId, items);

    return {
      items,
      destacados,
      orderingEnabled: ordering.orderingEnabled,
      orderingMessage: ordering.orderingMessage,
      confirmationRequired: settings?.requireOrderConfirmation ?? true,
      session: {
        id: session.id,
        tableId: session.tableId,
        tableNumber: session.table.number,
        tableName: session.table.name,
        zone: session.table.zone,
        accountMode: session.accountMode,
        guestAlias: guest.alias,
      },
    };
  }

  async createOrder(
    guest: GuestAuthUser,
    input: CreateGuestOrderInput,
    meta: RequestMeta,
  ): Promise<CreateGuestOrderResponse> {
    return this.orders.createGuestOrder(guest, input, meta);
  }

  async listOrders(guest: GuestAuthUser): Promise<GuestOrderListResponse> {
    return this.orders.listGuestOrders(guest);
  }

  async cancelOrder(
    guest: GuestAuthUser,
    orderItemId: number,
    meta: RequestMeta,
  ): Promise<GuestOrderItemResponse> {
    return this.orders.cancelGuestOrder(guest, orderItemId, meta);
  }

  private async getBrand(branch: { id: number; name: string }): Promise<PublicBrand> {
    const settings = await this.prisma.localSettings.findUnique({
      where: { branchId: branch.id },
      select: {
        businessName: true,
        tradeName: true,
        logoUrl: true,
        loginImageUrl: true,
        primaryColor: true,
      },
    });
    return {
      id: branch.id,
      name:
        settings?.tradeName?.trim() ||
        settings?.businessName?.trim() ||
        branch.name,
      logoUrl: settings?.logoUrl ?? null,
      primaryColor: settings?.primaryColor ?? '#f59e0b',
      loginImageUrl: settings?.loginImageUrl ?? null,
    };
  }

  /** Marca del local por defecto (sin sesión) para el login y pantallas públicas. */
  async getPublicBrand(): Promise<PublicBrand> {
    const branch = await this.prisma.branch.findFirst({
      where: { isActive: true },
      orderBy: { id: 'asc' },
      select: { id: true, name: true },
    });
    if (!branch) {
      throw new NotFoundException('No hay un local activo configurado.');
    }
    return this.getBrand(branch);
  }

  /** Los más pedidos del local, limitados a productos disponibles en la carta actual. */
  private async loadFeaturedProducts(
    branchId: number,
    items: CartaProduct[],
  ): Promise<CartaProduct[]> {
    if (items.length === 0) return [];
    const grouped = await this.prisma.orderItem.groupBy({
      by: ['productId'],
      where: { status: { not: 'ANULADO' }, session: { branchId } },
      _sum: { quantity: true },
      orderBy: [{ _sum: { quantity: 'desc' } }, { productId: 'asc' }],
      take: 6,
    });
    const byId = new Map(items.map((item) => [item.id, item]));
    const featured: CartaProduct[] = [];
    for (const row of grouped) {
      const product = byId.get(row.productId);
      if (product) featured.push(product);
    }
    return featured;
  }

  private async loadCartaProducts(branchId: number): Promise<CartaProduct[]> {
    const products = await this.prisma.product.findMany({
      where: {
        isActive: true,
        stockLevels: {
          some: { branchId, quantity: { gt: 0 } },
        },
        // El filtro fino de disponible (stock − reservas) se hace al mapear.
      },
      include: {
        category: { select: { name: true } },
        brand: { select: { name: true } },
        area: { select: { id: true, name: true, color: true } },
        unit: { select: { name: true, abbreviation: true } },
        presentations: {
          where: { isActive: true },
          select: {
            id: true,
            name: true,
            factor: true,
            salePrice: true,
            takeawayPrice: true,
            volumeDiscountMinQuantity: true,
            volumeDiscountPercent: true,
          },
          orderBy: [{ factor: 'asc' }, { id: 'asc' }],
        },
        optionGroups: {
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          include: { options: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] } },
        },
        stockLevels: { where: { branchId }, select: { quantity: true } },
      },
      orderBy: [{ category: { name: 'asc' } }, { name: 'asc' }],
    });
    const reserved = await reservedQuantitiesByProduct(
      this.prisma,
      branchId,
      products.map((product) => product.id),
    );
    return products
      .map((product) => {
        const level = product.stockLevels[0];
        const physical = level?.quantity ?? new Prisma.Decimal(0);
        const held = reserved.get(product.id) ?? new Prisma.Decimal(0);
        const available = physical.minus(held);
        return {
          id: product.id,
          name: product.name,
          description: product.description,
          imageUrl: product.imageUrl,
          categoryName: product.category.name,
          brandName: product.brand?.name ?? null,
          area: product.area,
          taxAffectation: product.taxAffectation,
          salePrice: formatMoney(product.salePrice),
          takeawayPrice: formatMoney(product.takeawayPrice ?? product.salePrice),
          volumeDiscountMinQuantity:
            product.volumeDiscountMinQuantity === null
              ? null
              : formatQuantity(product.volumeDiscountMinQuantity),
          volumeDiscountPercent:
            product.volumeDiscountPercent === null
              ? null
              : formatRate(product.volumeDiscountPercent),
          unit: product.unit.abbreviation,
          unitName: product.unit.name,
          presentations: product.presentations.map((presentation) => ({
            id: presentation.id,
            name: presentation.name,
            factor: formatQuantity(presentation.factor),
            salePrice: formatMoney(presentation.salePrice),
            takeawayPrice: formatMoney(presentation.takeawayPrice ?? presentation.salePrice),
            volumeDiscountMinQuantity:
              presentation.volumeDiscountMinQuantity === null
                ? null
                : formatQuantity(presentation.volumeDiscountMinQuantity),
            volumeDiscountPercent:
              presentation.volumeDiscountPercent === null
                ? null
                : formatRate(presentation.volumeDiscountPercent),
          })),
          optionGroups: product.optionGroups
            .filter((group) => group.options.length > 0)
            .map((group) => ({
              id: group.id,
              name: group.name,
              required: group.required,
              multiple: group.multiple,
              options: group.options.map((option) => ({
                id: option.id,
                name: option.name,
                priceDelta: formatMoney(option.priceDelta),
              })),
            })),
          taxRate: formatRate(product.taxRate),
          priceIncludesIgv: product.priceIncludesIgv,
          availableStock: formatQuantity(available),
          available,
        };
      })
      .filter((product) => product.available.greaterThan(0))
      .map(({ available: _available, ...product }) => product);
  }

  private async resolveOrdering(
    branchId: number,
    assignedWaiterId: number | null,
    settings: {
      requireOrderConfirmation: boolean;
      blockQrOrdersWithoutStaff: boolean;
    } | null,
    sessionOpen: boolean,
  ): Promise<{ orderingEnabled: boolean; orderingMessage: string | null }> {
    if (!sessionOpen) {
      return {
        orderingEnabled: false,
        orderingMessage:
          'La mesa aún no está abierta. Pide al personal que la abra para poder pedir.',
      };
    }
    const openRegister = await this.prisma.cashRegister.findFirst({
      where: { branchId, status: 'ABIERTA' },
      select: { id: true },
    });
    if (!openRegister) {
      return {
        orderingEnabled: false,
        orderingMessage: 'Estamos cerrando la caja. Pronto te atenderemos.',
      };
    }
    const blockWithoutStaff = settings?.blockQrOrdersWithoutStaff ?? true;
    if (blockWithoutStaff) {
      const areas = await this.prisma.area.findMany({
        where: { isActive: true },
        select: { name: true },
      });
      let hasStaff = false;
      for (const area of areas) {
        if (await this.recipients.hasEligibleStaff(branchId, area.name, assignedWaiterId)) {
          hasStaff = true;
          break;
        }
      }
      if (!hasStaff) {
        return {
          orderingEnabled: false,
          orderingMessage:
            'Pronto te atenderemos. En este momento no hay personal disponible para recibir pedidos.',
        };
      }
    }
    return { orderingEnabled: true, orderingMessage: null };
  }

  private async findTableByToken(qrToken: string): Promise<{
    id: number;
    number: string;
    name: string | null;
    zone: string | null;
    capacity: number | null;
    assignedWaiterId: number | null;
    branch: { id: number; name: string };
  }> {
    if (qrToken.length < 8 || qrToken.length > 64) {
      throw new NotFoundException('El QR de la mesa no es válido.');
    }
    const table = await this.prisma.table.findUnique({
      where: { qrToken },
      select: {
        id: true,
        number: true,
        name: true,
        zone: true,
        capacity: true,
        assignedWaiterId: true,
        isActive: true,
        branch: { select: { id: true, name: true } },
      },
    });
    if (!table || !table.isActive) {
      throw new NotFoundException('El QR de la mesa no es válido o la mesa está inactiva.');
    }
    return table;
  }

  private redisJoinKey(failureKey: string): string {
    const digest = createHash('sha256').update(failureKey).digest('hex').slice(0, 32);
    return `vintia:join-failures:${digest}`;
  }

  private async assertJoinRateLimit(failureKey: string): Promise<void> {
    if (this.redis.isEnabled()) {
      const raw = await this.redis.get(this.redisJoinKey(failureKey));
      if (raw !== null) {
        if (Number(raw) >= MAX_JOIN_FAILURES) {
          throw new HttpException(
            'Demasiados intentos de PIN. Espera unos minutos antes de intentar nuevamente.',
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }
        return;
      }
    }
    const entry = this.joinFailures.get(failureKey);
    if (!entry) return;
    if (Date.now() >= entry.resetAt) {
      this.joinFailures.delete(failureKey);
      return;
    }
    if (entry.count >= MAX_JOIN_FAILURES) {
      throw new HttpException(
        'Demasiados intentos de PIN. Espera unos minutos antes de intentar nuevamente.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async recordJoinFailure(failureKey: string): Promise<void> {
    if (this.redis.isEnabled()) {
      const hits = await this.redis.incrementWindowed(
        this.redisJoinKey(failureKey),
        JOIN_FAILURE_WINDOW_MS,
      );
      if (hits !== null) return;
    }
    const now = Date.now();
    const entry = this.joinFailures.get(failureKey);
    if (!entry || now >= entry.resetAt) {
      this.joinFailures.set(failureKey, {
        count: 1,
        resetAt: now + JOIN_FAILURE_WINDOW_MS,
      });
    } else {
      entry.count += 1;
    }
    if (this.joinFailures.size > 1000) {
      for (const [key, value] of this.joinFailures) {
        if (now >= value.resetAt) this.joinFailures.delete(key);
      }
      while (this.joinFailures.size > 1000) {
        const oldest = this.joinFailures.keys().next().value;
        if (oldest === undefined) break;
        this.joinFailures.delete(oldest);
      }
    }
  }

  private async clearJoinFailures(failureKey: string): Promise<void> {
    this.joinFailures.delete(failureKey);
    if (this.redis.isEnabled()) {
      await this.redis.deleteKeys([this.redisJoinKey(failureKey)]);
    }
  }
}
