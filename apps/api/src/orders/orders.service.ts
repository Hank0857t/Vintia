import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DiscountType, Prisma } from '@prisma/client';
import type {
  CreateGuestOrderInput,
  CreateOrderInput,
  ListOrdersQuery,
  OrderReasonInput,
  ReassignOrderInput,
  RevertDeliveryInput,
} from '@vintia/shared';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import type { AuthUser, GuestAuthUser, RequestMeta } from '../common/auth/auth-user';
import { createOpenCheck, paidAmountForCheck, recalculateCheckTotal } from '../common/check-totals';
import {
  DOMAIN_EVENTS,
  type OrderItemEvent,
} from '../common/events/domain-events';
import {
  calculateLineTotalsFromNet,
  calculateManualDiscount,
  dec,
  formatMoney,
  formatQuantity,
  roundMoney,
  roundQuantity,
} from '../common/money';
import {
  baseQuantityFor,
  priceForSaleChannel,
  resolvePresentation,
  volumeDiscountPercentForLine,
  type ResolvedPresentation,
} from '../common/presentations';
import { resolveProductOptions } from '../common/product-options';
import {
  lockCheckRow,
  lockOpenCashRegister,
  lockSessionRow,
  lockStockProduct,
  lockStockProducts,
} from '../common/prisma-locks';
import { availableQuantitiesByProduct } from '../common/stock-reservations';
import { OrderRecipientsService } from '../notifications/order-recipients.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  orderItemInclude,
  parseSelectedOptions,
  toOrderItemResponse,
  type OrderItemResponse,
  type OrderItemWithRelations,
  type SelectedOptionResponse,
} from './order.types';
import { OutboxService } from '../common/outbox/outbox.service';

function priceOrderLine(
  product: {
    taxRate: Prisma.Decimal;
    priceIncludesIgv: boolean;
    taxAffectation: 'GRAVADO' | 'EXONERADO' | 'INAFECTO' | 'EXPORTACION' | 'GRATUITO';
    volumeDiscountMinQuantity: Prisma.Decimal | null;
    volumeDiscountPercent: Prisma.Decimal | null;
  },
  unitPrice: Prisma.Decimal,
  quantity: number,
  presentation: ResolvedPresentation,
): {
  baseQuantity: Prisma.Decimal;
  discountType: DiscountType | null;
  discountValue: Prisma.Decimal | null;
  discountQuantity: Prisma.Decimal | null;
  discountAmount: Prisma.Decimal;
  totals: ReturnType<typeof calculateLineTotalsFromNet>;
} {
  const baseQuantity = baseQuantityFor(quantity, presentation.factor);
  const volumePercent = volumeDiscountPercentForLine(
    product,
    presentation,
    dec(quantity),
    baseQuantity,
  );
  const discountType: DiscountType | null = volumePercent ? 'PERCENT' : null;
  const discountValue = volumePercent;
  const discountQuantity = volumePercent ? dec(quantity) : null;
  const discountAmount = calculateManualDiscount(
    unitPrice,
    quantity,
    discountType,
    discountValue,
    discountQuantity,
  );
  const gross = roundMoney(unitPrice.times(dec(quantity)));
  const net = gross.minus(discountAmount).lessThan(0)
    ? new Prisma.Decimal(0)
    : gross.minus(discountAmount);
  return {
    baseQuantity,
    discountType,
    discountValue,
    discountQuantity,
    discountAmount,
    totals: calculateLineTotalsFromNet(
      net,
      product.taxRate,
      product.priceIncludesIgv,
      product.taxAffectation,
    ),
  };
}

export interface CreateOrderResponse {
  sessionId: number;
  checkId: number;
  tableId: number;
  items: OrderItemResponse[];
}

export interface OrderListResponse {
  items: OrderItemResponse[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CreateGuestOrderResponse extends CreateOrderResponse {
  confirmationRequired: boolean;
}

export interface GuestOrderItemResponse {
  id: number;
  productId: number;
  productName: string;
  presentationName: string | null;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
  selectedOptions: SelectedOptionResponse[];
  notes: string | null;
  status: string;
  createdAt: Date;
  acceptedAt: Date | null;
  preparedAt: Date | null;
  readyAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  /** El cliente puede cancelar mientras esté pendiente y dentro de la ventana. */
  canCancel: boolean;
}

export interface GuestOrderListResponse {
  items: GuestOrderItemResponse[];
  cancelWindowMinutes: number;
}

const CUSTOMER_CANCEL_REASON = 'Cancelado por el cliente';
const EXPIRED_PENDING_REASON = 'Pedido vencido automáticamente por tiempo de espera';
const DEFAULT_PENDING_ORDER_TTL_MINUTES = 30;

const DELIVERABLE_STATUSES = ['ACEPTADO', 'EN_PREPARACION', 'LISTO'] as const;
const REASSIGNABLE_STATUSES = ['ACEPTADO', 'EN_PREPARACION', 'LISTO'] as const;

/**
 * Pedidos (`OrderItem`): registro por el personal, aceptación atómica con
 * descuento de stock, preparación, entrega única, reversión de entrega,
 * liberación, reasignación y anulación con movimiento de reversa.
 *
 * Cada transición bloquea primero la fila de la cuenta (`Check`), de modo que
 * los cambios de totales, pagos y estados del pedido quedan serializados. El
 * `ActivityLog` se escribe dentro de la misma transacción; los eventos de
 * dominio se emiten después de confirmar.
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly outbox: OutboxService,
    private readonly recipients: OrderRecipientsService,
  ) {}

  async list(actor: AuthUser, query: ListOrdersQuery): Promise<OrderListResponse> {
    const where: Prisma.OrderItemWhereInput = {};
    where.session = {
      branchId: actor.branchId,
      table: { isVirtual: false },
      ...(query.tableId !== undefined ? { tableId: query.tableId } : {}),
    };
    if (query.status !== undefined) where.status = query.status;
    if (query.sessionId !== undefined) where.sessionId = query.sessionId;
    if (query.checkId !== undefined) where.checkId = query.checkId;

    const [total, items] = await this.prisma.$transaction([
      this.prisma.orderItem.count({ where }),
      this.prisma.orderItem.findMany({
        where,
        include: orderItemInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: items.map(toOrderItemResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async getById(actor: AuthUser, id: number): Promise<OrderItemResponse> {
    const item = await this.prisma.orderItem.findFirst({
      where: { id, session: { branchId: actor.branchId } },
      include: orderItemInclude,
    });
    if (!item) throw new NotFoundException('El pedido no existe.');
    return toOrderItemResponse(item);
  }

  async create(
    sessionId: number,
    input: CreateOrderInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<CreateOrderResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await lockSessionRow(tx, sessionId);
      if (!locked) throw new NotFoundException('La sesión no existe.');
      const session = await tx.tableSession.findUnique({
        where: { id: sessionId },
        include: { table: { select: { id: true, number: true } } },
      });
      if (!session || session.branchId !== actor.branchId) {
        throw new NotFoundException('La sesión no existe.');
      }
      if (session.closedAt) {
        throw new ConflictException('La sesión ya está cerrada.');
      }

      let checkId: number;
      if (input.checkId !== undefined && input.createNewCheck === true) {
        throw new BadRequestException('Indica checkId o createNewCheck, no ambos.');
      }
      if (input.createNewCheck === true) {
        checkId = (await createOpenCheck(tx, sessionId)).id;
      } else if (input.checkId !== undefined) {
        await lockCheckRow(tx, input.checkId);
        const check = await tx.check.findFirst({
          where: { id: input.checkId, sessionId },
        });
        if (!check) {
          throw new BadRequestException('La cuenta indicada no pertenece a esta sesión.');
        }
        if (check.status !== 'ABIERTA') {
          throw new ConflictException('La cuenta no está abierta.');
        }
        checkId = check.id;
      } else {
        const openChecks = await tx.check.findMany({
          where: { sessionId, status: 'ABIERTA' },
          select: { id: true },
          orderBy: { id: 'asc' },
        });
        if (openChecks.length === 0) {
          checkId = (await createOpenCheck(tx, sessionId)).id;
        } else if (openChecks.length > 1) {
          throw new BadRequestException(
            'La sesión tiene varias cuentas abiertas; indica checkId.',
          );
        } else {
          const single = openChecks[0];
          if (!single) {
            checkId = (await createOpenCheck(tx, sessionId)).id;
          } else {
            await lockCheckRow(tx, single.id);
            const freshCheck = await tx.check.findUniqueOrThrow({ where: { id: single.id } });
            if (freshCheck.status !== 'ABIERTA') {
              throw new ConflictException('La cuenta no está abierta.');
            }
            checkId = single.id;
          }
        }
      }

      // Se bloquea la caja abierta después de la cuenta (mismo orden que cobro/aceptación)
      // para que un cierre concurrente no deje el pedido creado con la caja ya cerrada.
      const openRegisterId = await lockOpenCashRegister(tx, actor.branchId);
      if (openRegisterId === null) {
        throw new ConflictException(
          'No hay una caja abierta. Abre la caja antes de registrar pedidos.',
        );
      }

      const productIds = Array.from(new Set(input.items.map((item) => item.productId)));
      const products = await tx.product.findMany({
        where: { id: { in: productIds } },
        include: {
          area: { select: { id: true, name: true, color: true } },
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
          throw new BadRequestException(`El producto "${product.name}" está inactivo.`);
        }
      }

      await lockStockProducts(tx, actor.branchId, productIds);
      const availableByProduct = await availableQuantitiesByProduct(
        tx,
        actor.branchId,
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

      const createdItems: OrderItemWithRelations[] = [];
      const createdAt = new Date();
      for (const resolved of resolvedLines) {
        const { line, product, presentation, selectedOptions } = resolved;
        const saleChannel = line.saleChannel ?? 'LOCAL';
        const unitPrice = priceForSaleChannel(presentation, saleChannel).plus(
          selectedOptions.totalDelta,
        );
        const priced = priceOrderLine(product, unitPrice, line.quantity, presentation);
        const created = await tx.orderItem.create({
          data: {
            sessionId,
            checkId,
            productId: product.id,
            presentationId: presentation.presentationId,
            presentationName: presentation.presentationName,
            factor: presentation.factor,
            baseQuantity: priced.baseQuantity,
            quantity: dec(line.quantity),
            unitPrice,
            saleChannel,
            discountType: priced.discountType,
            discountValue: priced.discountValue,
            discountQuantity: priced.discountQuantity,
            discountAmount: priced.discountAmount,
            discountReason: priced.discountType ? 'Descuento automatico por volumen' : null,
            taxAffectation: product.taxAffectation,
            taxRate: product.taxRate,
            priceIncludesIgv: product.priceIncludesIgv,
            taxableBase: priced.totals.taxableBase,
            igvAmount: priced.totals.igvAmount,
            lineTotal: priced.totals.lineTotal,
            selectedOptions: selectedOptions.snapshot as unknown as Prisma.InputJsonValue,
            notes: line.notes ?? null,
            status: 'PENDIENTE',
            createdByUserId: actor.id,
            confirmedById: actor.id,
            confirmedAt: createdAt,
          },
          include: orderItemInclude,
        });
        createdItems.push(created);

        await this.activity.record(
          this.buildActivity(created, 'order.item.created', actor, meta, {
            productId: created.productId,
            productName: created.product.name,
            presentationId: created.presentationId,
            presentationName: created.presentationName,
            factor: formatQuantity(created.factor),
            baseQuantity: formatQuantity(created.baseQuantity),
            quantity: Number(created.quantity),
            saleChannel: created.saleChannel,
            notes: created.notes,
            areaId: created.product.area.id,
            areaName: created.product.area.name,
            unitPrice: created.unitPrice.toFixed(2),
            lineTotal: created.lineTotal.toFixed(2),
            selectedOptions: parseSelectedOptions(created.selectedOptions),
            checkId,
            createdBy: 'staff',
          }),
          tx,
        );
      }

      await recalculateCheckTotal(tx, checkId);

      for (const item of createdItems) {
        await this.emitOrderEvent(tx, DOMAIN_EVENTS.ORDER_ITEM_CREATED, item, {
          userId: actor.id,
          userName: actor.name,
          notes: item.notes,
        });
      }

      return {
        sessionId,
        checkId,
        tableId: session.tableId,
        items: createdItems,
      };
    });

    return {
      sessionId: result.sessionId,
      checkId: result.checkId,
      tableId: result.tableId,
      items: result.items.map(toOrderItemResponse),
    };
  }

  /**
   * Crea un pedido desde la app del cliente (invitado autenticado por sesión
   * de mesa). El servidor resuelve la cuenta (compartida o propia en modo
   * SPLIT), valida caja abierta, stock y personal disponible, y copia precios
   * e IGV. Si el local exige confirmación, nace `POR_CONFIRMAR`; si no, nace
   * `PENDIENTE` y confirmado automáticamente.
   */
  async createGuestOrder(
    guest: GuestAuthUser,
    input: CreateGuestOrderInput,
    meta: RequestMeta,
  ): Promise<CreateGuestOrderResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      await lockSessionRow(tx, guest.sessionId);
      const session = await tx.tableSession.findUnique({
        where: { id: guest.sessionId },
        include: {
          table: { select: { id: true, number: true, assignedWaiterId: true, isActive: true } },
        },
      });
      if (!session || session.branchId !== guest.branchId) {
        throw new NotFoundException('La sesión de mesa no existe.');
      }
      if (!session.table.isActive) {
        throw new ConflictException('La mesa no está disponible.');
      }
      if (session.closedAt) {
        throw new ConflictException('La mesa ya fue cerrada. ¡Gracias por tu visita!');
      }
      const freshGuest = await tx.guest.findFirst({
        where: { id: guest.id, sessionId: session.id },
        select: { id: true, alias: true, ageConfirmedAt: true },
      });
      if (!freshGuest) throw new NotFoundException('El invitado no pertenece a la sesión.');
      if (!freshGuest.ageConfirmedAt) {
        throw new ConflictException('Debes declarar que eres mayor de 18 años para pedir.');
      }

      const settings = await tx.localSettings.findUnique({
        where: { branchId: session.branchId },
        select: {
          requireOrderConfirmation: true,
          blockQrOrdersWithoutStaff: true,
        },
      });
      const requireConfirmation = settings?.requireOrderConfirmation ?? true;
      const blockWithoutStaff = settings?.blockQrOrdersWithoutStaff ?? true;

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
          where: { sessionId: session.id, guestId: freshGuest.id, status: 'ABIERTA' },
          orderBy: { id: 'asc' },
          select: { id: true },
        });
        if (ownCheck) {
          checkId = ownCheck.id;
        } else {
          const createdCheck = await createOpenCheck(tx, session.id, {
            label: freshGuest.alias,
            guestId: freshGuest.id,
          });
          checkId = createdCheck.id;
        }
      }

      await lockCheckRow(tx, checkId);
      const check = await tx.check.findUnique({ where: { id: checkId } });
      if (!check || check.status !== 'ABIERTA') {
        throw new ConflictException('La cuenta no está abierta.');
      }

      const openRegisterId = await lockOpenCashRegister(tx, session.branchId);
      if (openRegisterId === null) {
        throw new ConflictException('Pronto te atenderemos. La caja está cerrada en este momento.');
      }

      const productIds = Array.from(new Set(input.items.map((item) => item.productId)));
      const products = await tx.product.findMany({
        where: { id: { in: productIds } },
        include: {
          area: { select: { id: true, name: true, color: true } },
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

      const areaNames = Array.from(
        new Set(
          input.items.map((line) => {
            const product = productById.get(line.productId);
            if (!product) throw new BadRequestException('Producto inválido.');
            return product.area.name;
          }),
        ),
      );
      if (blockWithoutStaff) {
        for (const areaName of areaNames) {
          const hasStaff = await this.recipients.hasEligibleStaff(
            session.branchId,
            areaName,
            session.table.assignedWaiterId,
            tx,
          );
          if (!hasStaff) {
            throw new ConflictException(
              'Pronto te atenderemos. En este momento no hay personal disponible para recibir pedidos.',
            );
          }
        }
      }

      await lockStockProducts(tx, session.branchId, productIds);
      const availableByProduct = await availableQuantitiesByProduct(
        tx,
        session.branchId,
        productIds,
      );
      const resolvedLines = input.items.map((line) => {
        const product = productById.get(line.productId);
        if (!product) throw new BadRequestException('Producto invalido.');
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

      const status: 'POR_CONFIRMAR' | 'PENDIENTE' = requireConfirmation
        ? 'POR_CONFIRMAR'
        : 'PENDIENTE';
      const now = new Date();
      const createdItems: OrderItemWithRelations[] = [];
      for (const line of input.items) {
        const product = productById.get(line.productId);
        if (!product) throw new BadRequestException('Producto inválido.');
        const presentation = resolvePresentation(product, line.presentationId);
        const saleChannel = line.saleChannel ?? 'LOCAL';
        const selectedOptions = resolveProductOptions(product, line.optionIds);
        const unitPrice = priceForSaleChannel(presentation, saleChannel).plus(
          selectedOptions.totalDelta,
        );
        const priced = priceOrderLine(product, unitPrice, line.quantity, presentation);
        const created = await tx.orderItem.create({
          data: {
            sessionId: session.id,
            checkId,
            productId: product.id,
            presentationId: presentation.presentationId,
            presentationName: presentation.presentationName,
            factor: presentation.factor,
            baseQuantity: priced.baseQuantity,
            quantity: dec(line.quantity),
            unitPrice,
            saleChannel,
            discountType: priced.discountType,
            discountValue: priced.discountValue,
            discountQuantity: priced.discountQuantity,
            discountAmount: priced.discountAmount,
            discountReason: priced.discountType ? 'Descuento automatico por volumen' : null,
            taxAffectation: product.taxAffectation,
            taxRate: product.taxRate,
            priceIncludesIgv: product.priceIncludesIgv,
            taxableBase: priced.totals.taxableBase,
            igvAmount: priced.totals.igvAmount,
            lineTotal: priced.totals.lineTotal,
            selectedOptions: selectedOptions.snapshot as unknown as Prisma.InputJsonValue,
            notes: line.notes ?? null,
            status,
            createdByGuestId: freshGuest.id,
            confirmedById: null,
            confirmedAt: requireConfirmation ? null : now,
          },
          include: orderItemInclude,
        });
        createdItems.push(created);
        await this.recordGuestActivity(tx, created, guest, meta, 'order.item.created', {
          productId: created.productId,
          productName: created.product.name,
          presentationId: created.presentationId,
          presentationName: created.presentationName,
          factor: formatQuantity(created.factor),
          baseQuantity: formatQuantity(created.baseQuantity),
          quantity: Number(created.quantity),
          saleChannel: created.saleChannel,
          notes: created.notes,
          areaId: created.product.area.id,
          areaName: created.product.area.name,
          unitPrice: created.unitPrice.toFixed(2),
          lineTotal: created.lineTotal.toFixed(2),
          selectedOptions: parseSelectedOptions(created.selectedOptions),
          checkId,
          createdBy: 'guest',
          guestId: freshGuest.id,
          guestAlias: freshGuest.alias,
          status,
        });
      }

      await recalculateCheckTotal(tx, checkId);
      const guestEventAction = requireConfirmation
        ? DOMAIN_EVENTS.ORDER_ITEM_CONFIRMATION_REQUESTED
        : DOMAIN_EVENTS.ORDER_ITEM_CREATED;
      for (const item of createdItems) {
        await this.emitOrderEvent(tx, guestEventAction, item, {
          userId: null,
          userName: guest.alias,
          notes: item.notes,
          createdBy: 'guest',
          guestAlias: guest.alias,
        });
      }
      return {
        sessionId: session.id,
        checkId,
        tableId: session.tableId,
        items: createdItems,
        confirmationRequired: requireConfirmation,
      };
    });

    return {
      sessionId: result.sessionId,
      checkId: result.checkId,
      tableId: result.tableId,
      items: result.items.map(toOrderItemResponse),
      confirmationRequired: result.confirmationRequired,
    };
  }

  async listGuestOrders(guest: GuestAuthUser): Promise<GuestOrderListResponse> {
    const settings = await this.prisma.localSettings.findUnique({
      where: { branchId: guest.branchId },
      select: { customerCancelWindowMinutes: true },
    });
    const cancelWindowMinutes = settings?.customerCancelWindowMinutes ?? 2;
    const now = Date.now();
    const items = await this.prisma.orderItem.findMany({
      where: { sessionId: guest.sessionId, createdByGuestId: guest.id },
      include: orderItemInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return {
      cancelWindowMinutes,
      items: items.map((item) => this.toGuestOrderItem(item, cancelWindowMinutes, now)),
    };
  }

  async cancelGuestOrder(
    guest: GuestAuthUser,
    id: number,
    meta: RequestMeta,
  ): Promise<GuestOrderItemResponse> {
    const settings = await this.prisma.localSettings.findUnique({
      where: { branchId: guest.branchId },
      select: { customerCancelWindowMinutes: true },
    });
    const cancelWindowMinutes = settings?.customerCancelWindowMinutes ?? 2;

    const cancelled = await this.prisma.$transaction(async (tx) => {
      const initial = await tx.orderItem.findFirst({
        where: { id, sessionId: guest.sessionId, createdByGuestId: guest.id },
        include: orderItemInclude,
      });
      if (!initial) throw new NotFoundException('El pedido no existe.');
      await lockCheckRow(tx, initial.checkId);
      const item = await this.reloadItem(tx, id);
      if (item.checkId !== initial.checkId) {
        throw new ConflictException(
          'El pedido cambió de cuenta mientras se procesaba. Intenta nuevamente.',
        );
      }
      if (item.session.closedAt) {
        throw new ConflictException('La mesa ya fue cerrada.');
      }
      if (item.check.status !== 'ABIERTA') {
        throw new ConflictException('La cuenta ya no está abierta.');
      }
      if (item.status !== 'POR_CONFIRMAR' && item.status !== 'PENDIENTE') {
        throw new ConflictException(
          'El pedido ya fue tomado por el personal y no se puede cancelar.',
        );
      }
      const now = new Date();
      if (now.getTime() - item.createdAt.getTime() > cancelWindowMinutes * 60_000) {
        throw new ConflictException(
          `El tiempo para cancelar el pedido expiró (${cancelWindowMinutes} min).`,
        );
      }

      const updated = await tx.orderItem.updateMany({
        where: {
          id,
          createdByGuestId: guest.id,
          status: { in: ['POR_CONFIRMAR', 'PENDIENTE'] },
        },
        data: {
          status: 'ANULADO',
          cancelledById: null,
          cancelledAt: now,
          cancelReason: CUSTOMER_CANCEL_REASON,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException(
          'El pedido ya fue tomado por el personal y no se puede cancelar.',
        );
      }
      const guestNewTotal = await recalculateCheckTotal(tx, item.checkId);
      const guestPaid = await paidAmountForCheck(tx, item.checkId);
      if (guestNewTotal.lessThan(guestPaid)) {
        throw new ConflictException(
          `La cuenta ya tiene pagos registrados por S/ ${formatMoney(guestPaid)}; el pedido no se puede cancelar sin dejar el total por debajo de lo pagado.`,
        );
      }
      await this.recordGuestActivity(tx, item, guest, meta, 'order.item.cancelled', {
        reason: CUSTOMER_CANCEL_REASON,
        productId: item.productId,
        productName: item.product.name,
        quantity: Number(item.quantity),
        checkId: item.checkId,
        previousStatus: item.status,
        newStatus: 'ANULADO',
        createdBy: 'guest',
        guestId: guest.id,
        guestAlias: guest.alias,
      });
      const cancelled = await this.reloadItem(tx, id);
      await this.emitOrderEvent(tx, DOMAIN_EVENTS.ORDER_ITEM_CANCELLED, cancelled, {
        userId: null,
        userName: guest.alias,
        reason: CUSTOMER_CANCEL_REASON,
        createdBy: 'guest',
        guestAlias: guest.alias,
      });
      return cancelled;
    });

    return this.toGuestOrderItem(cancelled, cancelWindowMinutes, Date.now());
  }

/**
 * Confirma un pedido QR que nació `POR_CONFIRMAR`: lo pasa a `PENDIENTE`
   * (atómico) y recién entonces emite `order.item.created` para notificar.
   */
  async confirm(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    const confirmed = await this.prisma.$transaction(async (tx) => {
      const item = await this.lockContextAndReload(tx, actor, id);
      this.assertSessionAndCheckOpen(item);
      if (item.status === 'PENDIENTE') {
        throw new ConflictException('Este pedido ya fue confirmado.');
      }
      if (item.status !== 'POR_CONFIRMAR') {
        throw new ConflictException(
          `Este pedido no está pendiente de confirmación (estado actual: ${item.status}).`,
        );
      }
      const now = new Date();
      const updated = await tx.orderItem.updateMany({
        where: { id, status: 'POR_CONFIRMAR' },
        data: { status: 'PENDIENTE', confirmedById: actor.id, confirmedAt: now },
      });
      if (updated.count === 0) {
        throw new ConflictException('Este pedido ya fue procesado por otro empleado.');
      }
      await this.activity.record(
        this.buildActivity(item, 'order.item.confirmed', actor, meta, {
          productId: item.productId,
          productName: item.product.name,
          quantity: Number(item.quantity),
          checkId: item.checkId,
          previousStatus: 'POR_CONFIRMAR',
          newStatus: 'PENDIENTE',
        }),
        tx,
      );
      const confirmed = await this.reloadItem(tx, id);
      await this.emitOrderEvent(tx, DOMAIN_EVENTS.ORDER_ITEM_CONFIRMED, confirmed, {
        userId: actor.id,
        userName: actor.name,
      });
      await this.emitOrderEvent(tx, DOMAIN_EVENTS.ORDER_ITEM_CREATED, confirmed, {
        userId: actor.id,
        userName: actor.name,
        notes: confirmed.notes,
        createdBy: confirmed.createdByGuestId ? 'guest' : 'staff',
        guestAlias: confirmed.createdByGuest?.alias ?? null,
      });
      return confirmed;
    });

    return toOrderItemResponse(confirmed);
  }

  async accept(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    const accepted = await this.prisma.$transaction(async (tx) => {
      const item = await this.lockContextAndReload(tx, actor, id);
      this.assertSessionAndCheckOpen(item);
      if (item.status !== 'PENDIENTE') this.throwNotPending(item);

      // Aceptar descuenta stock y registra una VENTA: exige caja abierta y se
      // serializa con el cierre de caja. La cuenta ya está bloqueada (orden:
      // cuenta -> caja -> stock, igual que el cobro).
      const openRegisterId = await lockOpenCashRegister(tx, actor.branchId);
      if (openRegisterId === null) {
        throw new ConflictException(
          'No hay una caja abierta. Abre la caja antes de aceptar pedidos.',
        );
      }

      await lockStockProduct(tx, actor.branchId, item.productId);
      const level = await tx.stockLevel.findUnique({
        where: {
          productId_branchId: { productId: item.productId, branchId: actor.branchId },
        },
      });
      const available = level?.quantity ?? new Prisma.Decimal(0);
      const needed = item.baseQuantity;
      if (available.lessThan(needed)) {
        throw new ConflictException(
          `No hay stock suficiente para "${item.product.name}" (disponible: ${formatQuantity(available)}).`,
        );
      }

      const now = new Date();
      const updated = await tx.orderItem.updateMany({
        where: { id, status: 'PENDIENTE' },
        data: {
          status: 'ACEPTADO',
          acceptedById: actor.id,
          acceptedAt: now,
          stockDeductedAt: now,
        },
      });
      if (updated.count === 0) {
        const fresh = await this.reloadItem(tx, id);
        this.throwNotPending(fresh);
        throw new ConflictException('El pedido ya no está pendiente.');
      }

      await tx.stockLevel.update({
        where: {
          productId_branchId: { productId: item.productId, branchId: actor.branchId },
        },
        data: { quantity: available.minus(needed) },
      });
      await tx.inventoryMovement.create({
        data: {
          branchId: actor.branchId,
          productId: item.productId,
          type: 'VENTA',
          quantity: needed.negated(),
          reason: `Venta pedido #${id}`,
          orderItemId: id,
          createdById: actor.id,
        },
      });

      await this.activity.record(
        this.buildActivity(item, 'order.item.accepted', actor, meta, {
          productId: item.productId,
          productName: item.product.name,
          presentationId: item.presentationId,
          presentationName: item.presentationName,
          baseQuantity: formatQuantity(item.baseQuantity),
          quantity: Number(item.quantity),
          checkId: item.checkId,
          previousStatus: 'PENDIENTE',
          newStatus: 'ACEPTADO',
          stockBefore: formatQuantity(available),
          stockAfter: formatQuantity(available.minus(needed)),
        }),
        tx,
      );

      const accepted = await this.reloadItem(tx, id);
      await this.emitOrderEvent(tx, DOMAIN_EVENTS.ORDER_ITEM_ACCEPTED, accepted, {
        userId: actor.id,
        userName: actor.name,
      });
      return accepted;
    });

    return toOrderItemResponse(accepted);
  }

  async release(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    const released = await this.prisma.$transaction(async (tx) => {
      const item = await this.lockContextAndReload(tx, actor, id);
      this.assertSessionAndCheckOpen(item);
      if (item.status === 'PENDIENTE') {
        throw new ConflictException('El pedido ya está pendiente.');
      }
      if (item.status !== 'ACEPTADO') {
        throw new ConflictException(
          'Solo se puede liberar un pedido aceptado que aún no se prepara.',
        );
      }

      const updated = await tx.orderItem.updateMany({
        where: { id, status: 'ACEPTADO' },
        data: {
          status: 'PENDIENTE',
          acceptedById: null,
          acceptedAt: null,
          preparedById: null,
          preparedAt: null,
          readyAt: null,
          stockDeductedAt: null,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException('El pedido ya no está pendiente de preparación.');
      }

      const stockReversed = await this.reverseStock(
        tx,
        actor,
        item,
        `Liberación pedido #${id}`,
      );

      await this.activity.record(
        this.buildActivity(item, 'order.item.released', actor, meta, {
          productId: item.productId,
          productName: item.product.name,
          quantity: Number(item.quantity),
          checkId: item.checkId,
          previousStatus: 'ACEPTADO',
          newStatus: 'PENDIENTE',
          previousAcceptedById: item.acceptedById,
          previousAcceptedByName: item.acceptedBy?.name ?? null,
          stockReversed,
        }),
        tx,
      );

      const released = await this.reloadItem(tx, id);
      await this.emitOrderEvent(tx, DOMAIN_EVENTS.ORDER_ITEM_RELEASED, released, {
        userId: actor.id,
        userName: actor.name,
      });
      return released;
    });

    return toOrderItemResponse(released);
  }

  async reassign(
    id: number,
    input: ReassignOrderInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    const reassigned = await this.prisma.$transaction(async (tx) => {
      const item = await this.lockContextAndReload(tx, actor, id);
      this.assertSessionAndCheckOpen(item);
      if (!(REASSIGNABLE_STATUSES as readonly string[]).includes(item.status)) {
        throw new ConflictException(
          'Solo se puede reasignar un pedido aceptado y no entregado.',
        );
      }

      const membership = await tx.userBranch.findUnique({
        where: { userId_branchId: { userId: input.userId, branchId: actor.branchId } },
        select: { user: { select: { id: true, name: true, isActive: true } } },
      });
      if (!membership || !membership.user.isActive) {
        throw new BadRequestException(
          'El empleado indicado no existe, está inactivo o no pertenece a este local.',
        );
      }
      if (item.acceptedById === membership.user.id) {
        return item;
      }

      await tx.orderItem.update({
        where: { id },
        data: { acceptedById: membership.user.id },
      });

      await this.activity.record(
        this.buildActivity(item, 'order.item.reassigned', actor, meta, {
          productId: item.productId,
          productName: item.product.name,
          quantity: Number(item.quantity),
          checkId: item.checkId,
          previousAcceptedById: item.acceptedById,
          previousAcceptedByName: item.acceptedBy?.name ?? null,
          newAcceptedById: membership.user.id,
          newAcceptedByName: membership.user.name,
        }),
        tx,
      );

      const reassigned = await this.reloadItem(tx, id);
      await this.emitOrderEvent(tx, DOMAIN_EVENTS.ORDER_ITEM_REASSIGNED, reassigned, {
        userId: actor.id,
        userName: actor.name,
      });
      return reassigned;
    });

    return toOrderItemResponse(reassigned);
  }

  async prepare(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    const prepared = await this.prisma.$transaction(async (tx) => {
      const item = await this.lockContextAndReload(tx, actor, id);
      this.assertSessionAndCheckOpen(item);
      const now = new Date();
      const updated = await tx.orderItem.updateMany({
        where: { id, status: 'ACEPTADO' },
        data: { status: 'EN_PREPARACION', preparedById: actor.id, preparedAt: now },
      });
      if (updated.count === 0) {
        const fresh = await this.reloadItem(tx, id);
        if (fresh.status === 'PENDIENTE') {
          throw new ConflictException('Primero acepta el pedido antes de prepararlo.');
        }
        if (fresh.status === 'EN_PREPARACION') {
          throw new ConflictException('El pedido ya está en preparación.');
        }
        if (fresh.status === 'ANULADO') {
          throw new ConflictException('El pedido fue anulado.');
        }
        if (fresh.status === 'ENTREGADO') {
          throw new ConflictException('El pedido ya fue entregado.');
        }
        throw new ConflictException(
          `El pedido ya no está aceptado (estado actual: ${fresh.status}).`,
        );
      }

      await this.activity.record(
        this.buildActivity(item, 'order.item.preparing', actor, meta, {
          productId: item.productId,
          productName: item.product.name,
          quantity: Number(item.quantity),
          checkId: item.checkId,
          previousStatus: 'ACEPTADO',
          newStatus: 'EN_PREPARACION',
        }),
        tx,
      );

      const prepared = await this.reloadItem(tx, id);
      await this.emitOrderEvent(tx, DOMAIN_EVENTS.ORDER_ITEM_PREPARING, prepared, {
        userId: actor.id,
        userName: actor.name,
      });
      return prepared;
    });

    return toOrderItemResponse(prepared);
  }

  async ready(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    const ready = await this.prisma.$transaction(async (tx) => {
      const item = await this.lockContextAndReload(tx, actor, id);
      this.assertSessionAndCheckOpen(item);
      const updated = await tx.orderItem.updateMany({
        where: { id, status: 'EN_PREPARACION' },
        data: { status: 'LISTO', readyAt: new Date() },
      });
      if (updated.count === 0) {
        const fresh = await this.reloadItem(tx, id);
        if (fresh.status === 'ACEPTADO') {
          throw new ConflictException('Primero marca el pedido en preparación.');
        }
        if (fresh.status === 'LISTO') {
          throw new ConflictException('El pedido ya está listo.');
        }
        if (fresh.status === 'PENDIENTE') {
          throw new ConflictException('Primero acepta el pedido.');
        }
        if (fresh.status === 'ANULADO') {
          throw new ConflictException('El pedido fue anulado.');
        }
        if (fresh.status === 'ENTREGADO') {
          throw new ConflictException('El pedido ya fue entregado.');
        }
        throw new ConflictException(
          `El pedido no está en preparación (estado actual: ${fresh.status}).`,
        );
      }

      await this.activity.record(
        this.buildActivity(item, 'order.item.ready', actor, meta, {
          productId: item.productId,
          productName: item.product.name,
          quantity: Number(item.quantity),
          checkId: item.checkId,
          previousStatus: 'EN_PREPARACION',
          newStatus: 'LISTO',
        }),
        tx,
      );

      const ready = await this.reloadItem(tx, id);
      await this.emitOrderEvent(tx, DOMAIN_EVENTS.ORDER_ITEM_READY, ready, {
        userId: actor.id,
        userName: actor.name,
      });
      return ready;
    });

    return toOrderItemResponse(ready);
  }

  async deliver(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    const delivered = await this.prisma.$transaction(async (tx) => {
      const item = await this.lockContextAndReload(tx, actor, id);
      this.assertSessionAndCheckOpen(item);
      if (item.status === 'ENTREGADO') {
        throw new ConflictException(
          `Este pedido ya fue entregado por ${item.deliveredBy?.name ?? 'otro empleado'}.`,
        );
      }
      if (item.status === 'PENDIENTE') {
        throw new ConflictException('Primero acepta el pedido antes de entregarlo.');
      }
      if (item.status === 'ANULADO') {
        throw new ConflictException('El pedido fue anulado.');
      }
      if (!(DELIVERABLE_STATUSES as readonly string[]).includes(item.status)) {
        throw new ConflictException(
          `El pedido no se puede entregar en su estado actual (${item.status}).`,
        );
      }

      const updated = await tx.orderItem.updateMany({
        where: { id, status: { in: [...DELIVERABLE_STATUSES] } },
        data: {
          status: 'ENTREGADO',
          deliveredById: actor.id,
          deliveredAt: new Date(),
        },
      });
      if (updated.count === 0) {
        const fresh = await this.reloadItem(tx, id);
        if (fresh.status === 'ENTREGADO') {
          throw new ConflictException(
            `Este pedido ya fue entregado por ${fresh.deliveredBy?.name ?? 'otro empleado'}.`,
          );
        }
        throw new ConflictException(
          `El pedido no se puede entregar en su estado actual (${fresh.status}).`,
        );
      }

      await this.activity.record(
        this.buildActivity(item, 'order.item.delivered', actor, meta, {
          productId: item.productId,
          productName: item.product.name,
          quantity: Number(item.quantity),
          checkId: item.checkId,
          previousStatus: item.status,
          newStatus: 'ENTREGADO',
          acceptedById: item.acceptedById,
          acceptedByName: item.acceptedBy?.name ?? null,
        }),
        tx,
      );

      const delivered = await this.reloadItem(tx, id);
      await this.emitOrderEvent(tx, DOMAIN_EVENTS.ORDER_ITEM_DELIVERED, delivered, {
        userId: actor.id,
        userName: actor.name,
      });
      return delivered;
    });

    return toOrderItemResponse(delivered);
  }

  async revertDelivery(
    id: number,
    input: RevertDeliveryInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    const reverted = await this.prisma.$transaction(async (tx) => {
      const item = await this.lockContextAndReload(tx, actor, id);
      this.assertSessionAndCheckOpen(item);
      if (item.status !== 'ENTREGADO') {
        throw new ConflictException(
          'Solo se puede revertir la entrega de un pedido entregado.',
        );
      }

      const revertQuantity =
        input.quantity !== undefined ? dec(input.quantity) : item.quantity;
      if (revertQuantity.greaterThan(item.quantity)) {
        throw new BadRequestException(
          `La cantidad a revertir (${formatQuantity(revertQuantity)}) supera la entregada (${formatQuantity(item.quantity)}).`,
        );
      }

      const previousStatus = item.readyAt
        ? 'LISTO'
        : item.preparedAt
          ? 'EN_PREPARACION'
          : 'ACEPTADO';

      if (revertQuantity.lessThan(item.quantity)) {
        const remainingQuantity = roundQuantity(item.quantity.minus(revertQuantity));
        const baseDiscountQuantity = item.discountType
          ? (item.discountQuantity ?? item.quantity)
          : new Prisma.Decimal(0);
        let revertedDiscountQuantity = new Prisma.Decimal(0);
        let remainingDiscountQuantity = new Prisma.Decimal(0);
        if (item.discountType) {
          revertedDiscountQuantity = roundQuantity(
            baseDiscountQuantity.times(revertQuantity).div(item.quantity),
          );
          if (revertedDiscountQuantity.greaterThan(revertQuantity)) {
            revertedDiscountQuantity = revertQuantity;
          }
          remainingDiscountQuantity = roundQuantity(
            baseDiscountQuantity.minus(revertedDiscountQuantity),
          );
          if (remainingDiscountQuantity.greaterThan(remainingQuantity)) {
            remainingDiscountQuantity = remainingQuantity;
          }
        }
        let revertedDiscountValue = item.discountValue;
        let remainingDiscountValue = item.discountValue;
        if (item.discountType === 'FIXED' && item.discountValue !== null) {
          if (revertedDiscountQuantity.lessThanOrEqualTo(0)) {
            revertedDiscountValue = null;
            remainingDiscountValue = item.discountValue;
          } else if (remainingDiscountQuantity.lessThanOrEqualTo(0)) {
            revertedDiscountValue = item.discountValue;
            remainingDiscountValue = null;
          } else {
            const totalDiscountQuantity = revertedDiscountQuantity.plus(
              remainingDiscountQuantity,
            );
            revertedDiscountValue = roundMoney(
              item.discountValue.times(revertedDiscountQuantity).div(totalDiscountQuantity),
            );
            remainingDiscountValue = roundMoney(
              item.discountValue.minus(revertedDiscountValue),
            );
          }
        }
        const revertedDiscount =
          item.discountType && revertedDiscountQuantity.greaterThan(0)
            ? {
                type: item.discountType,
                value: revertedDiscountValue,
                quantity: revertedDiscountQuantity,
              }
            : { type: null, value: null, quantity: null };
        const remainingDiscount =
          item.discountType && remainingDiscountQuantity.greaterThan(0)
            ? {
                type: item.discountType,
                value: remainingDiscountValue,
                quantity: remainingDiscountQuantity,
              }
            : { type: null, value: null, quantity: null };

        const created = await tx.orderItem.create({
          data: {
            sessionId: item.sessionId,
            checkId: item.checkId,
            productId: item.productId,
            presentationId: item.presentationId,
            presentationName: item.presentationName,
            factor: item.factor,
            baseQuantity: baseQuantityFor(revertQuantity, item.factor),
            quantity: revertQuantity,
            unitPrice: item.unitPrice,
            saleChannel: item.saleChannel,
            discountType: revertedDiscount.type,
            discountValue: revertedDiscount.value,
            discountQuantity: revertedDiscount.quantity,
            discountReason: revertedDiscount.type ? item.discountReason : null,
            taxAffectation: item.taxAffectation,
            taxRate: item.taxRate,
            priceIncludesIgv: item.priceIncludesIgv,
            selectedOptions:
              item.selectedOptions === null
                ? Prisma.JsonNull
                : (item.selectedOptions as Prisma.InputJsonValue),
            notes: item.notes,
            status: previousStatus,
            createdByGuestId: item.createdByGuestId,
            createdByUserId: item.createdByUserId,
            confirmedById: item.confirmedById,
            confirmedAt: item.confirmedAt,
            acceptedById: item.acceptedById,
            acceptedAt: item.acceptedAt,
            preparedById: item.preparedById,
            preparedAt: item.preparedAt,
            readyAt: item.readyAt,
            deliveredById: null,
            deliveredAt: null,
            escalatedAt: item.escalatedAt,
            stockDeductedAt: item.stockDeductedAt,
            splitFromId: item.id,
            createdAt: item.createdAt,
          },
          select: { id: true },
        });
        await tx.orderItem.update({
          where: { id: item.id },
          data: {
            quantity: remainingQuantity,
            baseQuantity: baseQuantityFor(remainingQuantity, item.factor),
            discountType: remainingDiscount.type,
            discountValue: remainingDiscount.value,
            discountQuantity: remainingDiscount.quantity,
            discountReason: remainingDiscount.type ? item.discountReason : null,
          },
        });
        await recalculateCheckTotal(tx, item.checkId);
        const revertedItem = await this.reloadItem(tx, created.id);
        await this.activity.record(
          this.buildActivity(
            revertedItem,
            'order.item.delivery_reverted',
            actor,
            meta,
            {
              reason: input.reason,
              productId: item.productId,
              productName: item.product.name,
              quantity: Number(revertQuantity),
              remainingQuantity: Number(remainingQuantity),
              checkId: item.checkId,
              previousStatus: 'ENTREGADO',
              newStatus: previousStatus,
              splitFromId: item.id,
              previousDeliveredById: item.deliveredById,
              previousDeliveredByName: item.deliveredBy?.name ?? null,
            },
          ),
          tx,
        );
        await this.emitOrderEvent(
          tx,
          DOMAIN_EVENTS.ORDER_ITEM_DELIVERY_REVERTED,
          revertedItem,
          { userId: actor.id, userName: actor.name, reason: input.reason },
        );
        return revertedItem;
      }

      const updated = await tx.orderItem.updateMany({
        where: { id, status: 'ENTREGADO' },
        data: { status: previousStatus, deliveredById: null, deliveredAt: null },
      });
      if (updated.count === 0) {
        throw new ConflictException('El pedido ya no está entregado.');
      }

      await this.activity.record(
        this.buildActivity(item, 'order.item.delivery_reverted', actor, meta, {
          reason: input.reason,
          productId: item.productId,
          productName: item.product.name,
          quantity: Number(item.quantity),
          checkId: item.checkId,
          previousStatus: 'ENTREGADO',
          newStatus: previousStatus,
          previousDeliveredById: item.deliveredById,
          previousDeliveredByName: item.deliveredBy?.name ?? null,
        }),
        tx,
      );

      const revertedItem = await this.reloadItem(tx, id);
      await this.emitOrderEvent(tx, DOMAIN_EVENTS.ORDER_ITEM_DELIVERY_REVERTED, revertedItem, {
        userId: actor.id,
        userName: actor.name,
        reason: input.reason,
      });
      return revertedItem;
    });

    return toOrderItemResponse(reverted);
  }

  async cancel(
    id: number,
    input: OrderReasonInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<OrderItemResponse> {
    const cancelled = await this.prisma.$transaction(async (tx) => {
      const item = await this.lockContextAndReload(tx, actor, id);
      if (item.session.closedAt) {
        throw new ConflictException('La sesión ya está cerrada.');
      }
      if (item.check.status === 'PAGADA') {
        throw new ConflictException(
          'La cuenta ya fue pagada; no se puede anular el pedido.',
        );
      }
      if (item.check.status === 'ANULADA') {
        throw new ConflictException('La cuenta está anulada.');
      }
      if (item.status === 'ENTREGADO') {
        throw new ConflictException(
          'Un pedido entregado no se puede anular; revierte la entrega primero.',
        );
      }
      if (item.status === 'ANULADO') {
        throw new ConflictException('El pedido ya fue anulado.');
      }
      const updated = await tx.orderItem.updateMany({
        where: { id, status: { notIn: ['ENTREGADO', 'ANULADO'] } },
        data: {
          status: 'ANULADO',
          cancelledById: actor.id,
          cancelledAt: new Date(),
          cancelReason: input.reason,
        },
      });
      if (updated.count === 0) {
        const fresh = await this.reloadItem(tx, id);
        if (fresh.status === 'ENTREGADO') {
          throw new ConflictException(
            'Un pedido entregado no se puede anular; revierte la entrega primero.',
          );
        }
        throw new ConflictException('El pedido ya fue anulado.');
      }

      const stockReversed = await this.reverseStock(
        tx,
        actor,
        item,
        `Anulación pedido #${id}: ${input.reason}`,
      );
      const newTotal = await recalculateCheckTotal(tx, item.checkId);
      const paid = await paidAmountForCheck(tx, item.checkId);
      if (newTotal.lessThan(paid)) {
        throw new ConflictException(
          `El total de la cuenta quedaría por debajo de lo ya pagado (S/ ${formatMoney(paid)}). No se puede anular este pedido.`,
        );
      }

      await this.activity.record(
        this.buildActivity(item, 'order.item.cancelled', actor, meta, {
          reason: input.reason,
          productId: item.productId,
          productName: item.product.name,
          quantity: Number(item.quantity),
          checkId: item.checkId,
          previousStatus: item.status,
          newStatus: 'ANULADO',
          stockReversed,
        }),
        tx,
      );

      const cancelled = await this.reloadItem(tx, id);
      await this.emitOrderEvent(tx, DOMAIN_EVENTS.ORDER_ITEM_CANCELLED, cancelled, {
        userId: actor.id,
        userName: actor.name,
        reason: input.reason,
      });
      return cancelled;
    });

    return toOrderItemResponse(cancelled);
  }

  /**
   * Vencimiento de pedidos activos (`POR_CONFIRMAR`/`PENDIENTE`): libera la
   * reserva blanda de stock anulando el pedido con un motivo visible y auditado.
   * TTL por local en `LocalSettings.pendingOrderTtlMinutes` (0 desactiva).
   * No anula si dejaría el total de la cuenta por debajo de lo ya pagado.
   */
  async expireStaleOrders(now: Date = new Date(), branchId?: number): Promise<number> {
    if (branchId !== undefined) {
      const settings = await this.prisma.localSettings.findUnique({
        where: { branchId },
        select: { pendingOrderTtlMinutes: true },
      });
      return this.expireBranchStaleOrders(
        now,
        branchId,
        settings?.pendingOrderTtlMinutes ?? DEFAULT_PENDING_ORDER_TTL_MINUTES,
      );
    }
    const branches = await this.prisma.branch.findMany({
      select: { id: true, settings: { select: { pendingOrderTtlMinutes: true } } },
    });
    let expiredCount = 0;
    for (const branch of branches) {
      expiredCount += await this.expireBranchStaleOrders(
        now,
        branch.id,
        branch.settings?.pendingOrderTtlMinutes ?? DEFAULT_PENDING_ORDER_TTL_MINUTES,
      );
    }
    return expiredCount;
  }

  private async expireBranchStaleOrders(
    now: Date,
    branchId: number,
    ttlMinutes: number,
  ): Promise<number> {
    if (ttlMinutes <= 0) return 0;
    const cutoff = new Date(now.getTime() - ttlMinutes * 60_000);
    const candidates = await this.prisma.orderItem.findMany({
      where: {
        status: { in: ['POR_CONFIRMAR', 'PENDIENTE'] },
        createdAt: { lte: cutoff },
        session: { closedAt: null, branchId },
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
    let expiredCount = 0;
    for (const candidate of candidates) {
      const expired = await this.prisma.$transaction(async (tx) => {
        const initial = await tx.orderItem.findUnique({
          where: { id: candidate.id },
          select: { checkId: true },
        });
        if (!initial) return null;
        await lockCheckRow(tx, initial.checkId);
        const item = await this.reloadItem(tx, candidate.id);
        if (item.checkId !== initial.checkId) return null;
        if (item.status !== 'POR_CONFIRMAR' && item.status !== 'PENDIENTE') return null;
        if (item.createdAt.getTime() > cutoff.getTime()) return null;
        if (item.session.closedAt || item.check.status !== 'ABIERTA') return null;

        const remaining = await tx.orderItem.aggregate({
          where: { checkId: item.checkId, status: { not: 'ANULADO' }, id: { not: item.id } },
          _sum: { lineTotal: true },
        });
        const projectedTotal = remaining._sum.lineTotal ?? new Prisma.Decimal(0);
        const paid = await paidAmountForCheck(tx, item.checkId);
        if (projectedTotal.lessThan(paid)) return null;

        const updated = await tx.orderItem.updateMany({
          where: { id: item.id, status: { in: ['POR_CONFIRMAR', 'PENDIENTE'] } },
          data: {
            status: 'ANULADO',
            cancelledById: null,
            cancelledAt: now,
            cancelReason: EXPIRED_PENDING_REASON,
          },
        });
        if (updated.count === 0) return null;
        await recalculateCheckTotal(tx, item.checkId);
        await this.activity.record(
          {
            branchId: item.session.branchId,
            actorType: 'SYSTEM',
            actorId: null,
            actorName: 'Sistema (vencimiento automático)',
            action: 'order.item.cancelled',
            entityType: 'OrderItem',
            entityId: String(item.id),
            tableId: item.session.tableId,
            sessionId: item.sessionId,
            metadata: {
              automatic: true,
              reason: EXPIRED_PENDING_REASON,
              ttlMinutes,
              productId: item.productId,
              productName: item.product.name,
              quantity: Number(item.quantity),
              checkId: item.checkId,
              previousStatus: item.status,
              newStatus: 'ANULADO',
            },
            ip: null,
            deviceInfo: null,
          },
          tx,
        );
        const expiredItem = await this.reloadItem(tx, item.id);
        await this.emitOrderEvent(tx, DOMAIN_EVENTS.ORDER_ITEM_CANCELLED, expiredItem, {
          userId: null,
          userName: 'Sistema (vencimiento automático)',
          reason: EXPIRED_PENDING_REASON,
        });
        return expiredItem;
      });

      if (expired) {
        expiredCount += 1;
      }
    }
    return expiredCount;
  }

  // ------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------

  private async findItemForActor(
    tx: Prisma.TransactionClient,
    actor: AuthUser,
    id: number,
  ): Promise<OrderItemWithRelations> {
    const item = await tx.orderItem.findFirst({
      where: { id, session: { branchId: actor.branchId } },
      include: orderItemInclude,
    });
    if (!item) throw new NotFoundException('El pedido no existe.');
    return item;
  }

  /**
   * Bloquea la cuenta del pedido y recarga el ítem: todas las transiciones
   * de un mismo pedido/cuenta quedan serializadas por la fila de `Check`.
   *
   * Si entre la lectura inicial y el bloqueo otro empleado movió el ítem a otra
   * cuenta (`moveItems`), no se opera con el lock equivocado: se responde `409`
   * para reintentar y la transacción revierte. No se intenta bloquear la cuenta
   * nueva mientras se retiene la anterior para evitar interbloqueos con
   * `moveItems`, que bloquea ambas cuentas en orden ascendente.
   */
  private async lockContextAndReload(
    tx: Prisma.TransactionClient,
    actor: AuthUser,
    id: number,
  ): Promise<OrderItemWithRelations> {
    const initial = await this.findItemForActor(tx, actor, id);
    await lockCheckRow(tx, initial.checkId);
    const item = await this.reloadItem(tx, id);
    if (item.checkId !== initial.checkId) {
      throw new ConflictException(
        'El pedido cambió de cuenta mientras se procesaba. Intenta nuevamente.',
      );
    }
    return item;
  }

  private async reloadItem(
    tx: Prisma.TransactionClient,
    id: number,
  ): Promise<OrderItemWithRelations> {
    return tx.orderItem.findUniqueOrThrow({ where: { id }, include: orderItemInclude });
  }

  private assertSessionAndCheckOpen(item: OrderItemWithRelations): void {
    if (item.session.closedAt) {
      throw new ConflictException('La sesión ya está cerrada.');
    }
    if (item.check.status === 'PAGADA') {
      throw new ConflictException('La cuenta ya fue pagada.');
    }
    if (item.check.status === 'ANULADA') {
      throw new ConflictException('La cuenta está anulada.');
    }
  }

  private throwNotPending(item: OrderItemWithRelations): never {
    if (item.status === 'POR_CONFIRMAR') {
      throw new ConflictException('Este pedido aún no fue confirmado por el personal.');
    }
    if (item.acceptedBy) {
      throw new ConflictException(`Este pedido ya fue tomado por ${item.acceptedBy.name}.`);
    }
    if (item.status === 'ANULADO') {
      throw new ConflictException('Este pedido fue anulado.');
    }
    if (item.status === 'ENTREGADO') {
      throw new ConflictException('Este pedido ya fue entregado.');
    }
    throw new ConflictException(
      `El pedido ya no está pendiente (estado actual: ${item.status}).`,
    );
  }

  /**
   * Devuelve al stock la cantidad de un pedido aceptado creando un movimiento
   * `REVERSA` (nunca se edita el movimiento `VENTA` original).
   */
  private async reverseStock(
    tx: Prisma.TransactionClient,
    actor: AuthUser,
    item: OrderItemWithRelations,
    reason: string,
  ): Promise<boolean> {
    if (!item.stockDeductedAt) return false;
    await lockStockProduct(tx, actor.branchId, item.productId);
    const level = await tx.stockLevel.findUnique({
      where: {
        productId_branchId: { productId: item.productId, branchId: actor.branchId },
      },
    });
    const current = level?.quantity ?? new Prisma.Decimal(0);
    const quantity = item.baseQuantity;
    const next = current.plus(quantity);
    await tx.stockLevel.upsert({
      where: {
        productId_branchId: { productId: item.productId, branchId: actor.branchId },
      },
      update: { quantity: next },
      create: {
        productId: item.productId,
        branchId: actor.branchId,
        quantity: next,
        minStock: new Prisma.Decimal(0),
      },
    });
    await tx.inventoryMovement.create({
      data: {
        branchId: actor.branchId,
        productId: item.productId,
        type: 'REVERSA',
        quantity,
        reason,
        orderItemId: item.id,
        createdById: actor.id,
      },
    });
    return true;
  }

  private async recordGuestActivity(
    tx: Prisma.TransactionClient,
    item: OrderItemWithRelations,
    guest: GuestAuthUser,
    meta: RequestMeta,
    action: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await this.activity.record(
      {
        branchId: item.session.branchId,
        actorType: 'GUEST',
        actorId: String(guest.id),
        actorName: guest.alias,
        action,
        entityType: 'OrderItem',
        entityId: String(item.id),
        tableId: item.session.tableId,
        sessionId: item.sessionId,
        metadata: {
          ...metadata,
          productId: item.productId,
          productName: item.product.name,
          quantity: Number(item.quantity),
          checkId: item.checkId,
        },
        ip: meta.ip,
        deviceInfo: meta.deviceInfo,
      },
      tx,
    );
  }

  private toGuestOrderItem(
    item: OrderItemWithRelations,
    cancelWindowMinutes: number,
    nowMs: number,
  ): GuestOrderItemResponse {
    const cancellableStatus = item.status === 'POR_CONFIRMAR' || item.status === 'PENDIENTE';
    const canCancel =
      cancellableStatus &&
      item.session.closedAt === null &&
      nowMs - item.createdAt.getTime() <= cancelWindowMinutes * 60_000;
    return {
      id: item.id,
      productId: item.productId,
      productName: item.product.name,
      presentationName: item.presentationName,
      quantity: Number(item.quantity),
      unitPrice: formatMoney(item.unitPrice),
      lineTotal: formatMoney(item.lineTotal),
      selectedOptions: parseSelectedOptions(item.selectedOptions),
      notes: item.notes,
      status: item.status,
      createdAt: item.createdAt,
      acceptedAt: item.acceptedAt,
      preparedAt: item.preparedAt,
      readyAt: item.readyAt,
      deliveredAt: item.deliveredAt,
      cancelledAt: item.cancelledAt,
      cancelReason: item.cancelReason,
      canCancel,
    };
  }

  private buildActivity(
    item: OrderItemWithRelations,
    action: string,
    actor: AuthUser,
    meta: RequestMeta,
    metadata: Record<string, unknown>,
  ): ActivityRecordInput {
    return {
      branchId: actor.branchId,
      actorType: 'USER',
      actorId: String(actor.id),
      actorName: actor.name,
      action,
      entityType: 'OrderItem',
      entityId: String(item.id),
      tableId: item.session.tableId,
      sessionId: item.sessionId,
      metadata,
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    };
  }

  private async emitOrderEvent(
    tx: Prisma.TransactionClient,
    action: string,
    item: OrderItemWithRelations,
    extra: Partial<OrderItemEvent> = {},
  ): Promise<void> {
    const payload: OrderItemEvent = {
      branchId: item.session.branchId,
      orderItemId: item.id,
      sessionId: item.sessionId,
      tableId: item.session.tableId,
      tableNumber: item.session.table.number,
      checkId: item.checkId,
      productId: item.productId,
      productName: item.product.name,
      presentationName: item.presentationName,
      quantity: Number(item.quantity),
      area: item.product.area,
      status: item.status,
      occurredAt: new Date().toISOString(),
      ...extra,
    };
    await this.outbox.enqueueInTx(tx, action, payload);
  }
}
