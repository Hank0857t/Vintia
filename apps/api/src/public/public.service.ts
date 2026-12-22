import { timingSafeEqual } from 'node:crypto';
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
import { EventEmitter2 } from '@nestjs/event-emitter';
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
} from '@vintia/shared';
import {
  calculateLineTotals,
  formatMoney,
  formatQuantity,
  formatRate,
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
  availableQuantitiesByProduct,
  reservedQuantitiesByProduct,
} from '../common/stock-reservations';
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

export interface PublicBrand {
  id: number;
  name: string;
  logoUrl: string | null;
  primaryColor: string;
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
  categoryName: string;
  brandName: string | null;
  area: AreaRef;
  salePrice: string;
  taxRate: string;
  priceIncludesIgv: boolean;
  availableStock: string;
}

export interface CartaResponse {
  items: CartaProduct[];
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
    private readonly events: EventEmitter2,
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
      const products = await tx.product.findMany({ where: { id: { in: productIds } } });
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
      const neededByProduct = new Map<number, number>();
      for (const line of input.items) {
        neededByProduct.set(
          line.productId,
          (neededByProduct.get(line.productId) ?? 0) + line.quantity,
        );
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
        const lineTotals = calculateLineTotals(
          product.salePrice,
          line.quantity,
          product.taxRate,
          product.priceIncludesIgv,
        );
        total = total.plus(lineTotals.lineTotal);
        return {
          productId: product.id,
          name: product.name,
          quantity: line.quantity,
          notes: line.notes ?? null,
          unitPrice: formatMoney(product.salePrice),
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
      return { request, tableNumber: freshTable.number, itemCount, estimatedTotal };
    });

    const payload: TableOpenRequestEvent = {
      branchId: table.branch.id,
      requestId: result.request.id,
      tableId: table.id,
      tableNumber: result.tableNumber,
      alias: input.alias,
      itemCount: result.itemCount,
      estimatedTotal: result.estimatedTotal,
      occurredAt: new Date().toISOString(),
    };
    this.events.emit(DOMAIN_EVENTS.TABLE_OPEN_REQUESTED, payload);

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
    this.assertJoinRateLimit(failureKey);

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
      this.recordJoinFailure(failureKey);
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
          if (!sharedCheck) {
            throw new ConflictException(
              'La mesa no tiene una cuenta abierta. Pide ayuda al personal.',
            );
          }
          checkId = sharedCheck.id;
        } else {
          const ownCheck = await tx.check.findFirst({
            where: { sessionId: session.id, guestId: guest.id, status: 'ABIERTA' },
            orderBy: { id: 'asc' },
            select: { id: true },
          });
          if (ownCheck) {
            checkId = ownCheck.id;
          } else {
            const created = await tx.check.create({
              data: {
                sessionId: session.id,
                guestId: guest.id,
                label: guest.alias,
                status: 'ABIERTA',
                total: new Prisma.Decimal(0),
              },
              select: { id: true },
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
        this.recordJoinFailure(failureKey);
      }
      throw error;
    }
    this.joinFailures.delete(failureKey);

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

    return {
      items,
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
    };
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
          categoryName: product.category.name,
          brandName: product.brand?.name ?? null,
          area: product.area,
          salePrice: formatMoney(product.salePrice),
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

  private assertJoinRateLimit(failureKey: string): void {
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

  private recordJoinFailure(failureKey: string): void {
    const now = Date.now();
    const entry = this.joinFailures.get(failureKey);
    if (!entry || now >= entry.resetAt) {
      this.joinFailures.set(failureKey, {
        count: 1,
        resetAt: now + JOIN_FAILURE_WINDOW_MS,
      });
      return;
    }
    entry.count += 1;
  }
}
