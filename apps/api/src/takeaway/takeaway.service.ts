import { randomBytes, randomInt } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  PERMISSIONS,
  type CreateTakeawaySaleInput,
  type ListTakeawaySalesQuery,
  type OrderItemStatus,
  type PaymentMethod,
  type ReturnTakeawaySaleInput,
} from '@vintia/shared';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import { assertNoActiveBillingDocument, formatBillingNumber } from '../billing/billing-guards';
import { BillingService, type BillingDocumentSummary } from '../billing/billing.service';
import { can, type AuthUser, type RequestMeta } from '../common/auth/auth-user';
import { FiadosService } from '../fiados/fiados.service';
import {
  DOMAIN_EVENTS,
  type CheckPaidEvent,
} from '../common/events/domain-events';
import {
  calculateLineTotalsFromNet,
  calculateManualDiscount,
  dec,
  formatMoney,
  formatQuantity,
  roundMoney,
  roundQuantity,
  sumMoney,
} from '../common/money';
import {
  baseQuantityFor,
  priceForSaleChannel,
  resolvePresentation,
  volumeDiscountPercentForLine,
} from '../common/presentations';
import { resolveProductOptions } from '../common/product-options';
import { parseSelectedOptions, type SelectedOptionResponse } from '../orders/order.types';
import {
  lockCatalogName,
  lockCheckRow,
  lockOpenCashRegister,
  lockStockProducts,
} from '../common/prisma-locks';
import { availableQuantitiesByProduct } from '../common/stock-reservations';
import { PrismaService } from '../prisma/prisma.service';
import { OutboxService } from '../common/outbox/outbox.service';

export interface TakeawaySaleItemResponse {
  id: number;
  productId: number;
  productName: string;
  presentationId: number | null;
  presentationName: string | null;
  factor: string;
  baseQuantity: string;
  quantity: number;
  unitPrice: string;
  discountAmount: string;
  accountDiscountAmount: string;
  lineTotal: string;
  selectedOptions: SelectedOptionResponse[];
  notes: string | null;
  status: OrderItemStatus;
}

export interface TakeawaySaleDebtResponse {
  id: number;
  totalAmount: string;
  paidAmount: string;
  balance: string;
  status: 'PENDIENTE' | 'PARCIAL' | 'PAGADA' | 'ANULADA';
}

export interface TakeawaySaleResponse {
  id: number;
  checkId: number;
  sessionId: number;
  status: 'ABIERTA' | 'PAGADA' | 'ANULADA';
  total: string;
  netTotal: string;
  refundedAmount: string;
  paymentMethod: PaymentMethod | null;
  reference: string | null;
  cashReceived: string | null;
  changeAmount: string | null;
  paidAt: Date;
  customer: { id: number; name: string; documentNumber: string } | null;
  debt: TakeawaySaleDebtResponse | null;
  billing: BillingDocumentSummary | null;
  items: TakeawaySaleItemResponse[];
}

export interface TakeawaySaleListResponse {
  items: TakeawaySaleResponse[];
  total: number;
  page: number;
  pageSize: number;
}

const saleInclude = {
  session: { include: { table: { select: { id: true, isVirtual: true } } } },
  payments: { orderBy: { id: 'desc' as const }, take: 1 },
  customer: { select: { id: true, name: true, documentNumber: true } },
  customerDebt: {
    select: { id: true, totalAmount: true, paidAmount: true, status: true },
  },
  billingDocuments: {
    where: { status: { not: 'ANULADO' as const } },
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    select: {
      id: true,
      documentType: true,
      serie: true,
      number: true,
      status: true,
      total: true,
      cdrCode: true,
      cdrDescription: true,
      errorMessage: true,
      createdAt: true,
    },
  },
  orderItems: {
    orderBy: { id: 'asc' as const },
    include: { product: { select: { id: true, name: true } } },
  },
} satisfies Prisma.CheckInclude;

type SaleWithRelations = Prisma.CheckGetPayload<{ include: typeof saleInclude }>;

function summaryFromSaleDoc(doc: SaleWithRelations['billingDocuments'][number]): BillingDocumentSummary {
  return {
    id: doc.id,
    documentType: doc.documentType,
    serie: doc.serie,
    number: doc.number,
    fullNumber: formatBillingNumber(doc.serie, doc.number),
    status: doc.status,
    total: formatMoney(doc.total),
    cdrCode: doc.cdrCode,
    cdrDescription: doc.cdrDescription,
    errorMessage: doc.errorMessage,
    createdAt: doc.createdAt,
  };
}

function toSaleResponse(
  sale: SaleWithRelations,
  billingOverride?: BillingDocumentSummary | null,
): TakeawaySaleResponse {
  const payment = sale.payments[0];
  const debt = sale.customerDebt;
  const balance = debt
    ? roundMoney(debt.totalAmount.minus(debt.paidAmount))
    : new Prisma.Decimal(0);
  // En fiados `total` ya refleja el saldo vigente tras devoluciones; en ventas
  // cobradas el total se conserva y `refundedAmount` acumula lo devuelto.
  const netTotalRaw = debt
    ? sale.total
    : roundMoney(sale.total.minus(sale.refundedAmount));
  const netTotal = netTotalRaw.lessThan(0) ? new Prisma.Decimal(0) : netTotalRaw;
  return {
    id: sale.id,
    checkId: sale.id,
    sessionId: sale.sessionId,
    status: sale.status,
    total: formatMoney(sale.total),
    netTotal: formatMoney(netTotal),
    refundedAmount: formatMoney(sale.refundedAmount),
    paymentMethod: debt ? null : payment?.method ?? null,
    reference: debt ? null : payment?.reference ?? null,
    cashReceived:
      debt || !payment?.cashReceived ? null : formatMoney(payment.cashReceived),
    changeAmount:
      debt || !payment?.changeAmount ? null : formatMoney(payment.changeAmount),
    paidAt: debt
      ? sale.closedAt ?? sale.createdAt
      : payment?.createdAt ?? sale.closedAt ?? sale.createdAt,
    customer: sale.customer,
    debt: debt
      ? {
          id: debt.id,
          totalAmount: formatMoney(debt.totalAmount),
          paidAmount: formatMoney(debt.paidAmount),
          balance: formatMoney(balance.lessThan(0) ? new Prisma.Decimal(0) : balance),
          status: debt.status,
        }
      : null,
    billing:
      billingOverride !== undefined
        ? billingOverride
        : sale.billingDocuments[0]
          ? summaryFromSaleDoc(sale.billingDocuments[0])
          : null,
    items: sale.orderItems.map((item) => ({
      id: item.id,
      productId: item.productId,
      productName: item.product.name,
      presentationId: item.presentationId,
      presentationName: item.presentationName,
      factor: formatQuantity(item.factor),
      baseQuantity: formatQuantity(item.baseQuantity),
      quantity: Number(item.quantity),
      unitPrice: formatMoney(item.unitPrice),
      discountAmount: formatMoney(item.discountAmount),
      accountDiscountAmount: formatMoney(item.accountDiscountAmount),
      lineTotal: formatMoney(item.lineTotal),
      selectedOptions: parseSelectedOptions(item.selectedOptions),
      notes: item.notes,
      status: item.status,
    })),
  };
}

function buildActivity(
  actor: AuthUser,
  meta: RequestMeta,
  action: string,
  entityId: number,
  metadata: Record<string, unknown>,
  refs: { tableId: number; sessionId: number; cashRegisterId?: number | null },
): ActivityRecordInput {
  return {
    branchId: actor.branchId,
    actorType: 'USER',
    actorId: String(actor.id),
    actorName: actor.name,
    action,
    entityType: 'Check',
    entityId: String(entityId),
    tableId: refs.tableId,
    sessionId: refs.sessionId,
    cashRegisterId: refs.cashRegisterId,
    metadata,
    ip: meta.ip,
    deviceInfo: meta.deviceInfo,
  };
}

/**
 * Ventas de mostrador para llevar: crean una sesion/check en una mesa virtual
 * oculta, descuentan stock con movimientos VENTA, cobran en la caja abierta y
 * dejan los pedidos ENTREGADO para dashboard e historial.
 */
@Injectable()
export class TakeawayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly outbox: OutboxService,
    private readonly fiados: FiadosService,
    private readonly billing: BillingService,
  ) {}

  async list(
    actor: AuthUser,
    query: ListTakeawaySalesQuery,
  ): Promise<TakeawaySaleListResponse> {
    const where: Prisma.CheckWhereInput = {
      session: {
        branchId: actor.branchId,
        table: { isVirtual: true },
      },
    };
    const [total, checks] = await this.prisma.$transaction([
      this.prisma.check.count({ where }),
      this.prisma.check.findMany({
        where,
        include: saleInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: checks.map((sale) => toSaleResponse(sale)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    input: CreateTakeawaySaleInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<TakeawaySaleResponse> {
    if (input.fiado && !can(actor, PERMISSIONS.fiados.autorizar)) {
      throw new ForbiddenException('No tienes permiso para autorizar fiados.');
    }
    if (input.billing && !can(actor, PERMISSIONS.facturacion.emitir)) {
      throw new ForbiddenException('No tienes permiso para emitir comprobantes electronicos.');
    }
    const fiadoCustomerId = input.fiado?.customerId ?? null;
    if (input.fiado && fiadoCustomerId === null) {
      throw new BadRequestException(
        'Selecciona un cliente registrado para fiar en mostrador.',
      );
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const productIds = Array.from(new Set(input.items.map((item) => item.productId)));
      const products = await tx.product.findMany({
        where: { id: { in: productIds } },
        select: {
          id: true,
          name: true,
          isActive: true,
          salePrice: true,
          takeawayPrice: true,
          taxRate: true,
          priceIncludesIgv: true,
          taxAffectation: true,
          volumeDiscountMinQuantity: true,
          volumeDiscountPercent: true,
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
          throw new BadRequestException(`El producto "${product.name}" esta inactivo.`);
        }
      }

      const resolvedLines = input.items.map((line) => {
        const product = productById.get(line.productId);
        if (!product) {
          throw new BadRequestException(`El producto ${line.productId} no existe.`);
        }
        const presentation = resolvePresentation(product, line.presentationId);
        const selectedOptions = resolveProductOptions(product, line.optionIds);
        const unitPrice = priceForSaleChannel(presentation, 'PARA_LLEVAR').plus(
          selectedOptions.totalDelta,
        );
        const baseQuantity = baseQuantityFor(line.quantity, presentation.factor);
        const discountInput = line.discount ?? null;
        let discountType: 'PERCENT' | 'FIXED' | null = discountInput?.type ?? null;
        let discountValue: Prisma.Decimal | null = discountInput ? dec(discountInput.value) : null;
        let discountQuantity: Prisma.Decimal | null = discountInput
          ? dec(discountInput.quantity ?? line.quantity)
          : null;
        let discountIsAutomatic = false;
        if (!discountInput) {
          const volumePercent = volumeDiscountPercentForLine(
            product,
            presentation,
            dec(line.quantity),
            baseQuantity,
          );
          if (volumePercent) {
            discountType = 'PERCENT';
            discountValue = volumePercent;
            discountQuantity = dec(line.quantity);
            discountIsAutomatic = true;
          }
        }
        if (discountQuantity !== null && discountQuantity.greaterThan(dec(line.quantity))) {
          throw new BadRequestException(
            `La cantidad con descuento (${discountQuantity.toFixed(3)}) supera la del producto "${product.name}" (${line.quantity}).`,
          );
        }
        if (discountType === 'FIXED' && discountValue !== null && discountQuantity !== null) {
          const maxDiscount = roundMoney(unitPrice.times(discountQuantity));
          if (discountValue.greaterThan(maxDiscount)) {
            throw new BadRequestException(
              `El descuento fijo (S/ ${formatMoney(discountValue)}) supera el importe de la linea (S/ ${formatMoney(maxDiscount)}).`,
            );
          }
        }
        const productDiscount = calculateManualDiscount(
          unitPrice,
          line.quantity,
          discountType,
          discountValue,
          discountQuantity,
        );
        const gross = roundMoney(unitPrice.times(line.quantity));
        const netAfterProduct = gross.minus(productDiscount).lessThan(0)
          ? new Prisma.Decimal(0)
          : gross.minus(productDiscount);
        const baseTotals = calculateLineTotalsFromNet(
          netAfterProduct,
          product.taxRate,
          product.priceIncludesIgv,
          product.taxAffectation,
        );
        return {
          line,
          product,
          presentation,
          unitPrice,
          baseQuantity,
          discountType,
          discountValue,
          discountQuantity,
          discountIsAutomatic,
          productDiscount,
          baseTotals,
          selectedOptions,
        };
      });

      const neededByProduct = new Map<number, Prisma.Decimal>();
      for (const resolved of resolvedLines) {
        const current = neededByProduct.get(resolved.product.id) ?? new Prisma.Decimal(0);
        neededByProduct.set(resolved.product.id, current.plus(resolved.baseQuantity));
      }

      const cashRegisterId = await lockOpenCashRegister(tx, actor.branchId);
      if (cashRegisterId === null) {
        throw new ConflictException(
          'No hay una caja abierta. Abre la caja antes de vender en mostrador.',
        );
      }

      await lockStockProducts(tx, actor.branchId, productIds);
      const availableByProduct = await availableQuantitiesByProduct(
        tx,
        actor.branchId,
        productIds,
      );
      for (const [productId, needed] of neededByProduct) {
        const available = availableByProduct.get(productId) ?? new Prisma.Decimal(0);
        if (available.lessThan(needed)) {
          const product = productById.get(productId);
          throw new ConflictException(
            `No hay stock suficiente para "${product?.name ?? `#${productId}`}" (disponible: ${formatQuantity(available)}).`,
          );
        }
      }

      const subtotal = sumMoney(resolvedLines.map((resolved) => resolved.baseTotals.lineTotal));
      const checkDiscountInput = input.checkDiscount ?? null;
      const checkDiscountType = checkDiscountInput?.type ?? null;
      const checkDiscountValue = checkDiscountInput ? dec(checkDiscountInput.value) : null;
      let checkDiscountAmount = new Prisma.Decimal(0);
      if (checkDiscountInput && checkDiscountValue !== null) {
        if (checkDiscountInput.type === 'PERCENT') {
          const percent = checkDiscountValue.greaterThan(100)
            ? new Prisma.Decimal(100)
            : checkDiscountValue;
          checkDiscountAmount = roundMoney(subtotal.times(percent).div(100));
        } else {
          checkDiscountAmount = roundMoney(checkDiscountValue);
        }
        if (checkDiscountAmount.greaterThan(subtotal)) checkDiscountAmount = subtotal;
        if (checkDiscountAmount.lessThan(0)) checkDiscountAmount = new Prisma.Decimal(0);
      }

      let remainingDiscount = checkDiscountAmount;
      let remainingSubtotal = subtotal;
      const pricedLines = resolvedLines.map((resolved, index) => {
        const baseLineTotal = resolved.baseTotals.lineTotal;
        let share = new Prisma.Decimal(0);
        if (checkDiscountAmount.greaterThan(0) && subtotal.greaterThan(0)) {
          if (index === resolvedLines.length - 1) {
            share = remainingDiscount;
          } else if (remainingSubtotal.greaterThan(0)) {
            share = roundMoney(remainingDiscount.times(baseLineTotal).div(remainingSubtotal));
          }
          if (share.greaterThan(baseLineTotal)) share = baseLineTotal;
          if (share.greaterThan(remainingDiscount)) share = remainingDiscount;
          if (share.lessThan(0)) share = new Prisma.Decimal(0);
        }
        remainingDiscount = remainingDiscount.minus(share);
        remainingSubtotal = remainingSubtotal.minus(baseLineTotal);
        const finalTotals = calculateLineTotalsFromNet(
          baseLineTotal.minus(share),
          resolved.product.taxRate,
          resolved.product.priceIncludesIgv,
          resolved.product.taxAffectation,
        );
        return { ...resolved, accountDiscount: share, finalTotals };
      });

      const total = sumMoney(pricedLines.map((resolved) => resolved.finalTotals.lineTotal));
      if (total.lessThanOrEqualTo(0)) {
        throw new BadRequestException('La venta no tiene importe a cobrar.');
      }
      if (input.payment && input.payment.amount !== undefined) {
        const amount = roundMoney(dec(input.payment.amount));
        if (!amount.equals(total)) {
          throw new BadRequestException(
            `El monto debe ser igual al total de la venta (S/ ${formatMoney(total)}).`,
          );
        }
      }

      const now = new Date();
      await lockCatalogName(tx, 'virtual-table', String(actor.branchId));
      let virtualTable = await tx.table.findFirst({
        where: { branchId: actor.branchId, isVirtual: true },
        select: { id: true, number: true },
      });
      if (!virtualTable) {
        virtualTable = await tx.table.create({
          data: {
            branchId: actor.branchId,
            number: '__MOSTRADOR__',
            name: 'Mostrador',
            status: 'LIBRE',
            qrToken: randomBytes(24).toString('base64url'),
            qrGeneratedAt: now,
            isActive: true,
            isVirtual: true,
          },
          select: { id: true, number: true },
        });
      }

      const pin = randomInt(0, 10_000).toString().padStart(4, '0');
      const session = await tx.tableSession.create({
        data: {
          branchId: actor.branchId,
          tableId: virtualTable.id,
          pin,
          accountMode: 'SHARED',
          openedById: actor.id,
          openedAt: now,
          closedById: actor.id,
          closedAt: now,
          closeReason: 'Venta de mostrador',
        },
      });
      const check = await tx.check.create({
        data: {
          sessionId: session.id,
          status: 'PAGADA',
          label: 'Mostrador',
          total,
          discountType: checkDiscountType,
          discountValue: checkDiscountValue,
          discountAmount: checkDiscountAmount,
          discountReason: input.reason ?? null,
          closedAt: now,
        },
      });
      const debtInfo =
        input.fiado && fiadoCustomerId !== null
          ? await this.fiados.attachDebtToCheck(tx, actor, meta, {
              checkId: check.id,
              branchId: actor.branchId,
              sessionId: session.id,
              tableId: virtualTable.id,
              checkLabel: check.label,
              customerId: fiadoCustomerId,
              amount: total,
              dueDate: input.fiado.dueDate ?? null,
              notes: input.fiado.notes ?? null,
              source: 'mostrador',
            })
          : null;

      const createdItems: Array<{ id: number; itemName: string; quantity: number; baseQuantity: Prisma.Decimal; unitPrice: Prisma.Decimal; discountAmount: Prisma.Decimal; lineTotal: Prisma.Decimal; presentationName: string | null }> = [];
      for (const resolved of pricedLines) {
        const {
          line,
          product,
          presentation,
          unitPrice,
          baseQuantity,
          discountType,
          discountValue,
          discountQuantity,
          discountIsAutomatic,
          productDiscount,
          accountDiscount,
          finalTotals,
          selectedOptions,
        } = resolved;
        const created = await tx.orderItem.create({
          data: {
            sessionId: session.id,
            checkId: check.id,
            productId: product.id,
            presentationId: presentation.presentationId,
            presentationName: presentation.presentationName,
            factor: presentation.factor,
            baseQuantity,
            quantity: dec(line.quantity),
            unitPrice,
            saleChannel: 'PARA_LLEVAR',
            discountType,
            discountValue,
            discountQuantity,
            discountAmount: productDiscount,
            accountDiscountAmount: accountDiscount,
            discountReason: discountIsAutomatic
              ? 'Descuento automatico por volumen'
              : input.reason ?? null,
            taxAffectation: product.taxAffectation,
            taxRate: product.taxRate,
            priceIncludesIgv: product.priceIncludesIgv,
            taxableBase: finalTotals.taxableBase,
            igvAmount: finalTotals.igvAmount,
            lineTotal: finalTotals.lineTotal,
            selectedOptions: selectedOptions.snapshot as unknown as Prisma.InputJsonValue,
            notes: line.notes ?? null,
            status: 'ENTREGADO',
            createdByUserId: actor.id,
            confirmedById: actor.id,
            confirmedAt: now,
            acceptedById: actor.id,
            acceptedAt: now,
            preparedById: actor.id,
            preparedAt: now,
            readyAt: now,
            deliveredById: actor.id,
            deliveredAt: now,
            stockDeductedAt: now,
          },
          select: { id: true },
        });
        await tx.stockLevel.update({
          where: {
            productId_branchId: { productId: product.id, branchId: actor.branchId },
          },
          data: { quantity: { decrement: baseQuantity } },
        });
        await tx.inventoryMovement.create({
          data: {
            branchId: actor.branchId,
            productId: product.id,
            type: 'VENTA',
            quantity: baseQuantity.negated(),
            reason: `Venta mostrador #${check.id}`,
            orderItemId: created.id,
            createdById: actor.id,
          },
        });
        createdItems.push({
          id: created.id,
          itemName: product.name,
          quantity: Number(line.quantity),
          baseQuantity,
          unitPrice,
          discountAmount: productDiscount,
          lineTotal: finalTotals.lineTotal,
          presentationName: presentation.presentationName,
        });
      }

      const paymentInput = input.payment ?? null;
      if (!input.fiado && !paymentInput) {
        throw new BadRequestException('Indica payment o fiado para la venta.');
      }
      const reference = paymentInput?.reference ?? null;
      if (
        paymentInput &&
        paymentInput.method !== 'EFECTIVO' &&
        paymentInput.cashReceived !== undefined
      ) {
        throw new BadRequestException(
          'Solo el pago en efectivo permite indicar efectivo recibido.',
        );
      }
      let cashReceived: Prisma.Decimal | null = null;
      let changeAmount: Prisma.Decimal | null = null;
      if (paymentInput?.method === 'EFECTIVO') {
        const received =
          paymentInput.cashReceived !== undefined
            ? roundMoney(dec(paymentInput.cashReceived))
            : total;
        if (received.lessThan(total)) {
          throw new BadRequestException(
            `El efectivo recibido (S/ ${formatMoney(received)}) no alcanza para cubrir el total (S/ ${formatMoney(total)}).`,
          );
        }
        cashReceived = received;
        changeAmount = roundMoney(received.minus(total));
      }
      let cashMovement: { id: number } | null = null;
      let payment: { id: number } | null = null;
      if (paymentInput) {
        cashMovement = await tx.cashMovement.create({
          data: {
            branchId: actor.branchId,
            cashRegisterId,
            type: 'INGRESO',
            amount: total,
            concept: `Venta mostrador #${check.id}`,
            reason: reference ? `Referencia: ${reference}` : null,
            createdById: actor.id,
          },
          select: { id: true },
        });
        payment = await tx.payment.create({
          data: {
            branchId: actor.branchId,
            checkId: check.id,
            cashRegisterId,
            cashMovementId: cashMovement.id,
            method: paymentInput.method,
            amount: total,
            cashReceived,
            changeAmount,
            reference,
            createdById: actor.id,
          },
          select: { id: true },
        });
      }

      const billingDoc = input.billing
        ? await this.billing.createForCheckInTx(tx, {
            checkId: check.id,
            branchId: actor.branchId,
            actor,
            meta,
            request: input.billing,
          })
        : null;

      await this.activity.record(
        buildActivity(
          actor,
          meta,
          'takeaway.sale.created',
          check.id,
          {
            total: formatMoney(total),
            paymentId: payment?.id ?? null,
            cashMovementId: cashMovement?.id ?? null,
            method: input.fiado ? 'FIADO' : paymentInput?.method ?? null,
            reference,
            debtId: debtInfo?.debtId ?? null,
            customerId: debtInfo?.customer.id ?? null,
            customerName: debtInfo?.customer.name ?? null,
            customerDocumentNumber: debtInfo?.customer.documentNumber ?? null,
            reason: input.reason ?? null,
            checkDiscount:
              checkDiscountType !== null
                ? {
                    type: checkDiscountType,
                    value:
                      checkDiscountValue === null
                        ? null
                        : formatMoney(checkDiscountValue),
                    amount: formatMoney(checkDiscountAmount),
                  }
                : null,
            items: createdItems.map((item) => ({
              productName: item.itemName,
              presentationName: item.presentationName,
              quantity: item.quantity,
              baseQuantity: formatQuantity(item.baseQuantity),
              unitPrice: formatMoney(item.unitPrice),
              discountAmount: formatMoney(item.discountAmount),
              lineTotal: formatMoney(item.lineTotal),
            })),
          },
          { tableId: virtualTable.id, sessionId: session.id, cashRegisterId },
        ),
        tx,
      );

      if (!input.fiado) {
        const payload: CheckPaidEvent = {
          branchId: actor.branchId,
          checkId: check.id,
          sessionId: session.id,
          tableId: virtualTable.id,
          tableNumber: 'Mostrador',
          total: formatMoney(total),
          paidById: actor.id,
          paidAt: now.toISOString(),
        };
        await this.outbox.enqueueInTx(tx, DOMAIN_EVENTS.CHECK_PAID, payload);
      }
      const fresh = await tx.check.findUniqueOrThrow({
        where: { id: check.id },
        include: saleInclude,
      });
      return {
        check: fresh,
        sessionId: session.id,
        tableId: virtualTable.id,
        total,
        fiado: Boolean(input.fiado),
        billingId: billingDoc?.id ?? null,
      };
    });

    let billing: BillingDocumentSummary | null = null;
    if (result.billingId !== null) {
      try {
        billing = await this.billing.processDocument(result.billingId);
      } catch {
        billing = await this.billing.getSummary(result.billingId);
      }
    }
    return toSaleResponse(result.check, billing);
  }

  async returnItems(
    checkId: number,
    input: ReturnTakeawaySaleInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<TakeawaySaleResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await lockCheckRow(tx, checkId);
      if (!locked) throw new NotFoundException('La venta no existe.');
      const check = await tx.check.findFirst({
        where: {
          id: checkId,
          session: { branchId: actor.branchId, table: { isVirtual: true } },
        },
        include: {
          session: { select: { id: true, tableId: true } },
          orderItems: true,
          payments: { orderBy: { id: 'asc' as const }, take: 1 },
          customerDebt: { select: { id: true } },
        },
      });
      if (!check) throw new NotFoundException('La venta no existe.');
      if (check.status === 'ANULADA') {
        throw new ConflictException('La venta ya fue anulada.');
      }
      if (check.status !== 'PAGADA') {
        throw new ConflictException('Solo se puede devolver productos de una venta pagada.');
      }
      await assertNoActiveBillingDocument(tx, checkId);
      if (check.customerDebt) {
        throw new ConflictException(
          'Las ventas fiadas no admiten devolucion parcial. Anula la venta completa desde Anular.',
        );
      }
      const payment = check.payments[0];
      if (!payment) {
        throw new ConflictException('La venta no tiene un pago registrado para devolver.');
      }
      const netTotal = roundMoney(check.total.minus(check.refundedAmount));
      if (netTotal.lessThanOrEqualTo(0)) {
        throw new ConflictException('La venta no tiene importe pendiente por devolver.');
      }

      const itemById = new Map(check.orderItems.map((item) => [item.id, item]));
      for (const entry of input.items) {
        const item = itemById.get(entry.orderItemId);
        if (!item) {
          throw new BadRequestException(
            `El producto #${entry.orderItemId} no pertenece a esta venta.`,
          );
        }
        if (item.status === 'ANULADO') {
          throw new ConflictException(
            `El producto "${item.productId}" de la linea #${item.id} ya fue devuelto.`,
          );
        }
        const quantity = dec(entry.quantity);
        if (quantity.greaterThan(item.quantity)) {
          throw new BadRequestException(
            `La cantidad a devolver (${quantity.toFixed(3)}) supera la de la linea #${item.id} (${item.quantity.toFixed(3)}).`,
          );
        }
      }

      const cashRegisterId = await lockOpenCashRegister(tx, actor.branchId);
      if (cashRegisterId === null) {
        throw new ConflictException(
          'No hay una caja abierta para registrar la devolucion.',
        );
      }
      const productIds = Array.from(
        new Set(
          input.items.map((entry) => itemById.get(entry.orderItemId)?.productId).filter(
            (id): id is number => id !== undefined,
          ),
        ),
      );
      await lockStockProducts(tx, actor.branchId, productIds);
      const now = new Date();
      const zero = new Prisma.Decimal(0);
      const updatedById = new Map<
        number,
        {
          quantity: Prisma.Decimal;
          baseQuantity: Prisma.Decimal;
          lineTotal: Prisma.Decimal;
        }
      >();
      let refundTotal = new Prisma.Decimal(0);
      const returnedMetadata: Array<Record<string, unknown>> = [];

      for (const entry of input.items) {
        const item = itemById.get(entry.orderItemId);
        if (!item) continue;
        const quantity = dec(entry.quantity);
        const remainingQuantity = item.quantity.minus(quantity);
        const returnedBase = roundQuantity(item.factor.times(quantity));
        const remainingBase = roundQuantity(item.baseQuantity.minus(returnedBase));
        const nextBase = remainingBase.lessThan(0) ? zero : remainingBase;
        const nextLineTotal = remainingQuantity.isZero()
          ? zero
          : roundMoney(item.lineTotal.times(remainingQuantity).div(item.quantity));
        const lineRefund = roundMoney(item.lineTotal.minus(nextLineTotal));
        const nextIgv = remainingQuantity.isZero()
          ? zero
          : roundMoney(item.igvAmount.times(remainingQuantity).div(item.quantity));
        const nextTaxableRaw = roundMoney(nextLineTotal.minus(nextIgv));
        const nextTaxable = nextTaxableRaw.lessThan(0) ? zero : nextTaxableRaw;

        await tx.orderItem.update({
          where: { id: item.id },
          data: {
            quantity: remainingQuantity,
            baseQuantity: nextBase,
            lineTotal: nextLineTotal,
            taxableBase: nextTaxable,
            igvAmount: nextIgv,
            ...(remainingQuantity.isZero()
              ? {
                  status: 'ANULADO',
                  cancelledById: actor.id,
                  cancelledAt: now,
                  cancelReason: input.reason,
                }
              : {}),
          },
        });
        if (returnedBase.greaterThan(0)) {
          await tx.stockLevel.upsert({
            where: {
              productId_branchId: { productId: item.productId, branchId: actor.branchId },
            },
            update: { quantity: { increment: returnedBase } },
            create: {
              productId: item.productId,
              branchId: actor.branchId,
              quantity: returnedBase,
              minStock: zero,
            },
          });
          await tx.inventoryMovement.create({
            data: {
              branchId: actor.branchId,
              productId: item.productId,
              type: 'REVERSA',
              quantity: returnedBase,
              reason: `Devolucion venta mostrador #${check.id}: ${input.reason}`,
              orderItemId: item.id,
              createdById: actor.id,
            },
          });
        }
        refundTotal = refundTotal.plus(lineRefund);
        updatedById.set(item.id, {
          quantity: remainingQuantity,
          baseQuantity: nextBase,
          lineTotal: nextLineTotal,
        });
        returnedMetadata.push({
          orderItemId: item.id,
          productId: item.productId,
          quantity: Number(quantity),
          baseQuantity: formatQuantity(returnedBase),
          amount: formatMoney(lineRefund),
          remainingQuantity: Number(remainingQuantity),
          remainingLineTotal: formatMoney(nextLineTotal),
          fullyReturned: remainingQuantity.isZero(),
        });
      }

      refundTotal = roundMoney(refundTotal);
      let remainingSaleTotal = zero;
      for (const item of check.orderItems) {
        if (item.status === 'ANULADO') continue;
        const updated = updatedById.get(item.id);
        if (updated?.quantity.isZero()) continue;
        remainingSaleTotal = remainingSaleTotal.plus(updated?.lineTotal ?? item.lineTotal);
      }
      remainingSaleTotal = roundMoney(remainingSaleTotal);
      const newRefundedAmount = roundMoney(check.refundedAmount.plus(refundTotal));

      let movementId: number | null = null;
      let refundId: number | null = null;
      if (refundTotal.greaterThan(0)) {
        const movement = await tx.cashMovement.create({
          data: {
            branchId: actor.branchId,
            cashRegisterId,
            type: 'EGRESO',
            amount: refundTotal,
            concept: `Devolucion venta mostrador #${check.id}`,
            reason: input.reason,
            createdById: actor.id,
          },
          select: { id: true },
        });
        movementId = movement.id;
        const refund = await tx.paymentRefund.create({
          data: {
            branchId: actor.branchId,
            checkId: check.id,
            paymentId: payment.id,
            cashRegisterId,
            cashMovementId: movement.id,
            amount: refundTotal,
            reason: input.reason,
            createdById: actor.id,
          },
          select: { id: true },
        });
        refundId = refund.id;
      }

      await tx.check.update({
        where: { id: check.id },
        data: {
          refundedAmount: newRefundedAmount,
          status: remainingSaleTotal.lessThanOrEqualTo(0) ? 'ANULADA' : check.status,
        },
      });
      await this.activity.record(
        buildActivity(
          actor,
          meta,
          'takeaway.sale.returned',
          check.id,
          {
            reason: input.reason,
            total: formatMoney(check.total),
            previousRefunded: formatMoney(check.refundedAmount),
            refundAmount: formatMoney(refundTotal),
            refundedAmount: formatMoney(newRefundedAmount),
            remainingTotal: formatMoney(remainingSaleTotal),
            fullyReturned: remainingSaleTotal.lessThanOrEqualTo(0),
            paymentId: payment.id,
            refundId,
            cashRegisterId,
            cashMovementId: movementId,
            items: returnedMetadata,
          },
          {
            tableId: check.session.tableId,
            sessionId: check.session.id,
            cashRegisterId,
          },
        ),
        tx,
      );
      return tx.check.findUniqueOrThrow({ where: { id: check.id }, include: saleInclude });
    });
    return toSaleResponse(result);
  }

  async annul(
    checkId: number,
    input: { reason: string },
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<TakeawaySaleResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await lockCheckRow(tx, checkId);
      if (!locked) throw new NotFoundException('La venta no existe.');
      const check = await tx.check.findFirst({
        where: {
          id: checkId,
          session: { branchId: actor.branchId, table: { isVirtual: true } },
        },
        include: {
          session: { select: { id: true, tableId: true } },
          orderItems: true,
          payments: { orderBy: { id: 'asc' } },
          customerDebt: { select: { id: true, paidAmount: true } },
        },
      });
      if (!check) throw new NotFoundException('La venta no existe.');
      if (check.status === 'ANULADA') {
        throw new ConflictException('La venta ya fue anulada.');
      }
      if (check.status !== 'PAGADA') {
        throw new ConflictException('Solo se puede anular una venta pagada.');
      }
      await assertNoActiveBillingDocument(tx, checkId);
      if (
        check.customerDebt &&
        check.customerDebt.paidAmount.greaterThan(0)
      ) {
        throw new ConflictException(
          'No se puede anular una venta fiada que ya tiene abonos registrados.',
        );
      }
      const isFiado = Boolean(check.customerDebt);
      const remainingAmount = isFiado
        ? roundMoney(check.total)
        : roundMoney(check.total.minus(check.refundedAmount));
      if (remainingAmount.lessThanOrEqualTo(0)) {
        throw new ConflictException('La venta no tiene importe pendiente por anular.');
      }
      const cashRegisterId = check.customerDebt
        ? null
        : await lockOpenCashRegister(tx, actor.branchId);
      if (!check.customerDebt && cashRegisterId === null) {
        throw new ConflictException(
          'No hay una caja abierta para registrar la devolucion de la venta.',
        );
      }
      const items = check.orderItems.filter((item) => item.status !== 'ANULADO');
      const productIds = Array.from(new Set(items.map((item) => item.productId)));
      await lockStockProducts(tx, actor.branchId, productIds);
      const now = new Date();
      for (const item of items) {
        await tx.stockLevel.upsert({
          where: {
            productId_branchId: { productId: item.productId, branchId: actor.branchId },
          },
          update: { quantity: { increment: item.baseQuantity } },
          create: {
            productId: item.productId,
            branchId: actor.branchId,
            quantity: item.baseQuantity,
            minStock: new Prisma.Decimal(0),
          },
        });
        await tx.inventoryMovement.create({
          data: {
            branchId: actor.branchId,
            productId: item.productId,
            type: 'REVERSA',
            quantity: item.baseQuantity,
            reason: `Anulacion venta mostrador #${check.id}: ${input.reason}`,
            orderItemId: item.id,
            createdById: actor.id,
          },
        });
        await tx.orderItem.update({
          where: { id: item.id },
          data: {
            status: 'ANULADO',
            cancelledById: actor.id,
            cancelledAt: now,
            cancelReason: input.reason,
          },
        });
      }
      await tx.check.update({
        where: { id: check.id },
        data: {
          status: 'ANULADA',
          ...(isFiado ? { total: new Prisma.Decimal(0) } : {}),
          refundedAmount: roundMoney(check.refundedAmount.plus(remainingAmount)),
        },
      });
      if (check.customerDebt) {
        await tx.customerDebt.update({
          where: { id: check.customerDebt.id },
          data: { status: 'ANULADA' },
        });
      }
      const movement = check.customerDebt
        ? null
        : await tx.cashMovement.create({
            data: {
              branchId: actor.branchId,
              cashRegisterId: cashRegisterId as number,
              type: 'EGRESO',
              amount: remainingAmount,
              concept: `Anulacion venta mostrador #${check.id}`,
              reason: input.reason,
              createdById: actor.id,
            },
            select: { id: true },
          });
      let refundId: number | null = null;
      if (movement) {
        const payment = check.payments[0];
        if (!payment) {
          throw new ConflictException(
            'La venta no tiene un pago registrado para conciliar la anulacion.',
          );
        }
        const refund = await tx.paymentRefund.create({
          data: {
            branchId: actor.branchId,
            checkId: check.id,
            paymentId: payment.id,
            cashRegisterId: cashRegisterId as number,
            cashMovementId: movement.id,
            amount: remainingAmount,
            reason: input.reason,
            createdById: actor.id,
          },
          select: { id: true },
        });
        refundId = refund.id;
      }
      await this.activity.record(
        buildActivity(
          actor,
          meta,
          'takeaway.sale.annulled',
          check.id,
          {
            reason: input.reason,
            total: formatMoney(check.total),
            refundAmount: formatMoney(remainingAmount),
            refundedAmount: formatMoney(
              roundMoney(check.refundedAmount.plus(remainingAmount)),
            ),
            cashRegisterId,
            cashMovementId: movement?.id ?? null,
            refundId,
            paymentIds: check.payments.map((payment) => payment.id),
            debtId: check.customerDebt?.id ?? null,
            fiado: Boolean(check.customerDebt),
            items: items.map((item) => ({
              productId: item.productId,
              quantity: Number(item.quantity),
              baseQuantity: formatQuantity(item.baseQuantity),
              lineTotal: formatMoney(item.lineTotal),
            })),
          },
          {
            tableId: check.session.tableId,
            sessionId: check.session.id,
            cashRegisterId,
          },
        ),
        tx,
      );
      return tx.check.findUniqueOrThrow({ where: { id: check.id }, include: saleInclude });
    });
    return toSaleResponse(result);
  }

}
