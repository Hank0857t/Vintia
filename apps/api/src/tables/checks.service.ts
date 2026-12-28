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
  type ApplyCheckDiscountsInput,
  type ChargeCheckInput,
  type MoveItemEntry,
  type MoveItemsInput,
  type SplitCheckInput,
} from '@vintia/shared';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import { BillingService, type BillingDocumentSummary } from '../billing/billing.service';
import { can, type AuthUser, type RequestMeta } from '../common/auth/auth-user';
import {
  createOpenCheck,
  paidAmountForCheck,
  recalculateCheckTotal,
} from '../common/check-totals';
import {
  DOMAIN_EVENTS,
  type CheckPaidEvent,
} from '../common/events/domain-events';
import {
  calculateLineTotals,
  dec,
  formatMoney,
  roundMoney,
  roundQuantity,
} from '../common/money';
import {
  lockCheckRow,
  lockCheckRows,
  lockOpenCashRegister,
  lockSessionRow,
} from '../common/prisma-locks';
import { PrismaService } from '../prisma/prisma.service';
import {
  checkInclude,
  toCheckResponse,
  type CheckResponse,
} from './table.types';
import { OutboxService } from '../common/outbox/outbox.service';

export interface MoveItemsResponse {
  from: CheckResponse;
  to: CheckResponse;
  movedItemIds: number[];
  createdItemIds: number[];
}

interface MoveSourceCheck {
  id: number;
  sessionId: number;
  session: { tableId: number };
}

const BLOCKING_ITEM_STATUSES = [
  'PENDIENTE',
  'ACEPTADO',
  'EN_PREPARACION',
  'LISTO',
] as const;

/**
 * Cuentas (`Check`): división en una nueva cuenta, movimiento de ítems entre
 * cuentas de la misma sesión y cobro con medio de pago. El cobro registra el
 * `Payment` y el `CashMovement` de ingreso en la caja abierta dentro de la
 * misma transacción; cuando el saldo llega a cero la cuenta pasa a `PAGADA`.
 */
@Injectable()
export class ChecksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly outbox: OutboxService,
    private readonly billing: BillingService,
  ) {}

  async split(
    checkId: number,
    input: SplitCheckInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<CheckResponse> {
    const created = await this.prisma.$transaction(async (tx) => {
      const preview = await tx.check.findFirst({
        where: { id: checkId, session: { branchId: actor.branchId } },
        select: { sessionId: true },
      });
      if (!preview) throw new NotFoundException('La cuenta no existe.');
      // Mismo orden de locks que la creación de pedidos (sesión -> cuenta):
      // evita que un pedido sin checkId se cree a la vez que se divide la cuenta.
      await lockSessionRow(tx, preview.sessionId);
      const locked = await lockCheckRow(tx, checkId);
      if (!locked) throw new NotFoundException('La cuenta no existe.');
      const source = await tx.check.findFirst({
        where: { id: checkId, session: { branchId: actor.branchId } },
        include: {
          session: { select: { id: true, branchId: true, closedAt: true, tableId: true } },
        },
      });
      if (!source) throw new NotFoundException('La cuenta no existe.');
      if (source.session.closedAt) {
        throw new ConflictException('La sesión ya está cerrada.');
      }
      if (source.status !== 'ABIERTA') {
        throw new ConflictException('Solo se puede dividir una cuenta abierta.');
      }

      const check = await createOpenCheck(tx, source.sessionId, { label: input.label });
      const freshCheck = await tx.check.findUniqueOrThrow({
        where: { id: check.id },
        include: checkInclude,
      });

      await this.activity.record(
        this.buildActivity(
          actor,
          meta,
          'check.split',
          check.id,
          {
            sourceCheckId: source.id,
            newCheckId: check.id,
            label: check.label,
            items: input.items ?? [],
          },
          {
            tableId: source.session.tableId,
            sessionId: source.sessionId,
          },
        ),
        tx,
      );

      if (input.items && input.items.length > 0) {
        await this.applyItemMoves(
          tx,
          { id: source.id, sessionId: source.sessionId, session: source.session },
          check,
          input.items,
          actor,
          meta,
        );
      }
      return tx.check.findUniqueOrThrow({ where: { id: freshCheck.id }, include: checkInclude });
    });
    return toCheckResponse(created);
  }

  async moveItems(
    input: MoveItemsInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<MoveItemsResponse> {
    return this.prisma
      .$transaction(async (tx) => {
        await lockCheckRows(tx, [input.fromCheckId, input.toCheckId]);
        const checks = await tx.check.findMany({
          where: { id: { in: [input.fromCheckId, input.toCheckId] } },
          include: {
            session: { select: { id: true, branchId: true, closedAt: true, tableId: true } },
          },
        });
        const fromCheck = checks.find((check) => check.id === input.fromCheckId);
        const toCheck = checks.find((check) => check.id === input.toCheckId);
        if (
          !fromCheck ||
          !toCheck ||
          fromCheck.session.branchId !== actor.branchId ||
          toCheck.session.branchId !== actor.branchId
        ) {
          throw new NotFoundException('La cuenta no existe.');
        }
        if (fromCheck.sessionId !== toCheck.sessionId) {
          throw new BadRequestException('Las cuentas deben pertenecer a la misma sesión.');
        }
        if (fromCheck.session.closedAt) {
          throw new ConflictException('La sesión ya está cerrada.');
        }
        if (fromCheck.status !== 'ABIERTA' || toCheck.status !== 'ABIERTA') {
          throw new ConflictException('Solo se pueden mover ítems entre cuentas abiertas.');
        }

        const result = await this.applyItemMoves(
          tx,
          fromCheck,
          toCheck,
          input.items,
          actor,
          meta,
        );

        const freshFrom = await tx.check.findUniqueOrThrow({
          where: { id: fromCheck.id },
          include: checkInclude,
        });
        const freshTo = await tx.check.findUniqueOrThrow({
          where: { id: toCheck.id },
          include: checkInclude,
        });
        return {
          from: freshFrom,
          to: freshTo,
          movedItemIds: result.movedItemIds,
          createdItemIds: result.createdItemIds,
        };
      })
      .then((result) => ({
        from: toCheckResponse(result.from),
        to: toCheckResponse(result.to),
        movedItemIds: result.movedItemIds,
        createdItemIds: result.createdItemIds,
      }));
  }

  /**
   * Mueve cantidades totales o parciales de ítems de una cuenta abierta a otra de
   * la misma sesión. Un movimiento parcial reduce la línea de origen y crea una
   * línea nueva enlazada con `splitFromId`, conservando snapshot fiscal y estado.
   */
  private async applyItemMoves(
    tx: Prisma.TransactionClient,
    fromCheck: MoveSourceCheck,
    toCheck: { id: number },
    entries: MoveItemEntry[],
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<{ movedItemIds: number[]; createdItemIds: number[] }> {
    const itemIds = entries.map((entry) => entry.orderItemId);
    const items = await tx.orderItem.findMany({
      where: { id: { in: itemIds }, sessionId: fromCheck.sessionId },
    });
    const itemById = new Map(items.map((item) => [item.id, item]));
    for (const entry of entries) {
      const item = itemById.get(entry.orderItemId);
      if (!item) {
        throw new BadRequestException(
          'Alguno de los ítems indicados no existe en la sesión.',
        );
      }
      if (item.checkId !== fromCheck.id) {
        throw new BadRequestException(
          'Todos los ítems deben pertenecer a la cuenta de origen.',
        );
      }
      if (item.status === 'ANULADO') {
        throw new ConflictException('No se pueden mover ítems anulados.');
      }
      const movedCheck = dec(entry.quantity);
      if (
        movedCheck.lessThan(item.quantity) &&
        (item.discountType !== null || item.discountAmount.greaterThan(0))
      ) {
        throw new ConflictException(
          'No se puede mover o dividir parcialmente una linea con descuento. Quita el descuento primero.',
        );
      }
      if (movedCheck.greaterThan(item.quantity)) {
        throw new BadRequestException(
          `La cantidad a mover (${entry.quantity}) supera la del ítem #${item.id} (${item.quantity.toFixed(3)}).`,
        );
      }
    }

    const movedItemIds: number[] = [];
    const createdItemIds: number[] = [];
    for (const entry of entries) {
      const item = itemById.get(entry.orderItemId);
      if (!item) continue;
      const movedQuantity = dec(entry.quantity);
      const remaining = item.quantity.minus(movedQuantity);
      if (remaining.isZero()) {
        await tx.orderItem.update({
          where: { id: item.id },
          data: { checkId: toCheck.id },
        });
        movedItemIds.push(item.id);
        continue;
      }

      const sourceTotals = calculateLineTotals(
        item.unitPrice,
        remaining,
        item.taxRate,
        item.priceIncludesIgv,
        item.taxAffectation,
      );
      await tx.orderItem.update({
        where: { id: item.id },
        data: {
          quantity: remaining,
          baseQuantity: roundQuantity(item.factor.times(remaining)),
          taxableBase: sourceTotals.taxableBase,
          igvAmount: sourceTotals.igvAmount,
          lineTotal: sourceTotals.lineTotal,
        },
      });
      const movedTotals = calculateLineTotals(
        item.unitPrice,
        movedQuantity,
        item.taxRate,
        item.priceIncludesIgv,
        item.taxAffectation,
      );
      if (
        movedQuantity.lessThan(item.quantity) &&
        (item.discountType !== null || item.discountAmount.greaterThan(0))
      ) {
        throw new ConflictException(
          'No se puede mover o dividir parcialmente una linea con descuento. Quita el descuento primero.',
        );
      }
      const created = await tx.orderItem.create({
        data: {
          sessionId: item.sessionId,
          checkId: toCheck.id,
          productId: item.productId,
          presentationId: item.presentationId,
          presentationName: item.presentationName,
          factor: item.factor,
          baseQuantity: roundQuantity(item.factor.times(movedQuantity)),
          quantity: movedQuantity,
          unitPrice: item.unitPrice,
          saleChannel: item.saleChannel,
          discountType: item.discountType,
          discountValue: item.discountValue,
          discountQuantity: item.discountQuantity,
          discountAmount: item.discountAmount,
          discountReason: item.discountReason,
          taxAffectation: item.taxAffectation,
          taxRate: item.taxRate,
          priceIncludesIgv: item.priceIncludesIgv,
          taxableBase: movedTotals.taxableBase,
          igvAmount: movedTotals.igvAmount,
          lineTotal: movedTotals.lineTotal,
          selectedOptions:
            item.selectedOptions === null
              ? Prisma.JsonNull
              : (item.selectedOptions as Prisma.InputJsonValue),
          notes: item.notes,
          status: item.status,
          createdByGuestId: item.createdByGuestId,
          createdByUserId: item.createdByUserId,
          confirmedById: item.confirmedById,
          confirmedAt: item.confirmedAt,
          acceptedById: item.acceptedById,
          acceptedAt: item.acceptedAt,
          preparedById: item.preparedById,
          preparedAt: item.preparedAt,
          readyAt: item.readyAt,
          deliveredById: item.deliveredById,
          deliveredAt: item.deliveredAt,
          cancelledById: item.cancelledById,
          cancelledAt: item.cancelledAt,
          cancelReason: item.cancelReason,
          escalatedAt: item.escalatedAt,
          stockDeductedAt: item.stockDeductedAt,
          splitFromId: item.id,
          createdAt: item.createdAt,
        },
        select: { id: true },
      });
      movedItemIds.push(item.id);
      createdItemIds.push(created.id);
    }

    const fromTotal = await recalculateCheckTotal(tx, fromCheck.id);
    const toTotal = await recalculateCheckTotal(tx, toCheck.id);
    const fromPaid = await paidAmountForCheck(tx, fromCheck.id);
    if (fromTotal.lessThan(fromPaid)) {
      throw new ConflictException(
        `El total de la cuenta de origen quedaría por debajo de lo ya pagado (S/ ${formatMoney(fromPaid)}).`,
      );
    }

    await this.activity.record(
      this.buildActivity(
        actor,
        meta,
        'check.items_moved',
        fromCheck.id,
        {
          fromCheckId: fromCheck.id,
          toCheckId: toCheck.id,
          orderItemIds: movedItemIds,
          items: entries,
          createdItemIds,
          fromTotal: formatMoney(fromTotal),
          toTotal: formatMoney(toTotal),
        },
        {
          tableId: fromCheck.session.tableId,
          sessionId: fromCheck.sessionId,
        },
      ),
      tx,
    );
    return { movedItemIds, createdItemIds };
  }

  async applyDiscounts(
    checkId: number,
    input: ApplyCheckDiscountsInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<CheckResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await lockCheckRow(tx, checkId);
      if (!locked) throw new NotFoundException('La cuenta no existe.');
      const check = await tx.check.findFirst({
        where: { id: checkId, session: { branchId: actor.branchId } },
        include: {
          session: { select: { id: true, branchId: true, closedAt: true, tableId: true } },
        },
      });
      if (!check) throw new NotFoundException('La cuenta no existe.');
      if (check.session.closedAt) {
        throw new ConflictException('La sesion ya esta cerrada.');
      }
      if (check.status === 'PAGADA') {
        throw new ConflictException('La cuenta ya fue pagada.');
      }
      if (check.status === 'ANULADA') {
        throw new ConflictException('La cuenta esta anulada.');
      }
      const beforeTotal = check.total;

      for (const entry of input.items ?? []) {
        const item = await tx.orderItem.findFirst({
          where: { id: entry.orderItemId, checkId },
          select: {
            id: true,
            quantity: true,
            unitPrice: true,
            status: true,
          },
        });
        if (!item) {
          throw new BadRequestException(
            `El pedido #${entry.orderItemId} no pertenece a la cuenta.`,
          );
        }
        if (item.status === 'ANULADO') {
          throw new ConflictException('No se puede descontar un pedido anulado.');
        }
        if (entry.discount === null) {
          await tx.orderItem.update({
            where: { id: item.id },
            data: {
              discountType: null,
              discountValue: null,
              discountQuantity: null,
              discountReason: null,
            },
          });
          continue;
        }
        const quantity =
          entry.discount.quantity !== undefined ? dec(entry.discount.quantity) : item.quantity;
        if (quantity.greaterThan(item.quantity)) {
          throw new BadRequestException(
            `La cantidad con descuento (${quantity.toFixed(3)}) supera la del pedido #${item.id} (${item.quantity.toFixed(3)}).`,
          );
        }
        const value = dec(entry.discount.value);
        if (entry.discount.type === 'FIXED') {
          const maxDiscount = roundMoney(item.unitPrice.times(quantity));
          if (value.greaterThan(maxDiscount)) {
            throw new BadRequestException(
              `El descuento fijo (S/ ${formatMoney(value)}) supera el importe de la linea (S/ ${formatMoney(maxDiscount)}).`,
            );
          }
        }
        await tx.orderItem.update({
          where: { id: item.id },
          data: {
            discountType: entry.discount.type,
            discountValue: value,
            discountQuantity: quantity,
            discountReason: input.reason ?? null,
          },
        });
      }

      if (input.checkDiscount !== undefined) {
        if (input.checkDiscount === null) {
          await tx.check.update({
            where: { id: checkId },
            data: {
              discountType: null,
              discountValue: null,
              discountReason: null,
            },
          });
        } else {
          await tx.check.update({
            where: { id: checkId },
            data: {
              discountType: input.checkDiscount.type,
              discountValue: dec(input.checkDiscount.value),
              discountReason: input.reason ?? null,
            },
          });
        }
      }

      const newTotal = await recalculateCheckTotal(tx, checkId);
      const paid = await paidAmountForCheck(tx, checkId);
      if (newTotal.lessThan(paid)) {
        throw new ConflictException(
          `El total con descuento (S/ ${formatMoney(newTotal)}) queda por debajo de lo ya pagado (S/ ${formatMoney(paid)}).`,
        );
      }

      const updatedCheck = await tx.check.findUniqueOrThrow({
        where: { id: checkId },
        select: {
          discountType: true,
          discountValue: true,
          discountAmount: true,
          discountReason: true,
        },
      });
      await this.activity.record(
        this.buildActivity(
          actor,
          meta,
          'check.discount_applied',
          checkId,
          {
            reason: input.reason ?? null,
            beforeTotal: formatMoney(beforeTotal),
            afterTotal: formatMoney(newTotal),
            checkDiscount:
              input.checkDiscount === undefined
                ? null
                : updatedCheck.discountType
                  ? {
                      type: updatedCheck.discountType,
                      value:
                        updatedCheck.discountValue === null
                          ? null
                          : formatMoney(updatedCheck.discountValue),
                      amount: formatMoney(updatedCheck.discountAmount),
                      reason: updatedCheck.discountReason,
                    }
                  : null,
            items: (input.items ?? []).map((entry) => ({
              orderItemId: entry.orderItemId,
              discount:
                entry.discount === null
                  ? null
                  : {
                      type: entry.discount.type,
                      value: formatMoney(dec(entry.discount.value)),
                      quantity: entry.discount.quantity ?? null,
                    },
            })),
          },
          {
            tableId: check.session.tableId,
            sessionId: check.sessionId,
          },
        ),
        tx,
      );

      return tx.check.findUniqueOrThrow({
        where: { id: checkId },
        include: checkInclude,
      });
    });
    return toCheckResponse(result);
  }

  async pay(
    checkId: number,
    input: ChargeCheckInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<CheckResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await lockCheckRow(tx, checkId);
      if (!locked) throw new NotFoundException('La cuenta no existe.');
      const check = await tx.check.findFirst({
        where: { id: checkId, session: { branchId: actor.branchId } },
        include: {
          orderItems: { select: { status: true, lineTotal: true } },
          payments: { select: { amount: true } },
          session: {
            select: {
              id: true,
              branchId: true,
              closedAt: true,
              tableId: true,
              table: { select: { id: true, number: true, isActive: true } },
            },
          },
        },
      });
      if (!check) throw new NotFoundException('La cuenta no existe.');
      if (check.session.closedAt) {
        throw new ConflictException('La sesión ya está cerrada.');
      }
      if (check.status === 'PAGADA') {
        throw new ConflictException('La cuenta ya fue pagada.');
      }
      if (check.status === 'ANULADA') {
        throw new ConflictException('La cuenta está anulada.');
      }
      if (
        check.orderItems.some((item) =>
          (BLOCKING_ITEM_STATUSES as readonly string[]).includes(item.status),
        )
      ) {
        throw new ConflictException(
          'Solo se puede cobrar cuando todos los ítems de la cuenta fueron entregados o anulados.',
        );
      }

      const activeItems = check.orderItems.filter((item) => item.status !== 'ANULADO');
      if (activeItems.length === 0) {
        throw new ConflictException('La cuenta no tiene consumos para cobrar.');
      }
      const total = roundMoney(
        activeItems.reduce(
          (acc, item) => acc.plus(item.lineTotal),
          new Prisma.Decimal(0),
        ),
      );
      const paidBefore = roundMoney(
        check.payments.reduce(
          (acc, payment) => acc.plus(payment.amount),
          new Prisma.Decimal(0),
        ),
      );
      const remaining = roundMoney(total.minus(paidBefore));
      if (remaining.lessThanOrEqualTo(0)) {
        throw new ConflictException('La cuenta no tiene saldo pendiente por cobrar.');
      }
      const amount = input.amount !== undefined ? roundMoney(dec(input.amount)) : remaining;
      if (amount.lessThanOrEqualTo(0)) {
        throw new BadRequestException('El monto del pago debe ser mayor a cero.');
      }
      if (amount.greaterThan(remaining)) {
        throw new BadRequestException(
          `El monto (S/ ${formatMoney(amount)}) supera el saldo pendiente (S/ ${formatMoney(remaining)}).`,
        );
      }
      if (input.method !== 'EFECTIVO' && input.cashReceived !== undefined) {
        throw new BadRequestException(
          'Solo el pago en efectivo permite indicar efectivo recibido.',
        );
      }
      let cashReceived: Prisma.Decimal | null = null;
      let changeAmount: Prisma.Decimal | null = null;
      if (input.method === 'EFECTIVO') {
        const received =
          input.cashReceived !== undefined ? roundMoney(dec(input.cashReceived)) : amount;
        if (received.lessThan(amount)) {
          throw new BadRequestException(
            `El efectivo recibido (S/ ${formatMoney(received)}) no alcanza para el pago (S/ ${formatMoney(amount)}).`,
          );
        }
        cashReceived = received;
        changeAmount = roundMoney(received.minus(amount));
      }

      const cashRegisterId = await lockOpenCashRegister(tx, actor.branchId);
      if (cashRegisterId === null) {
        throw new ConflictException(
          'No hay una caja abierta. Abre la caja antes de cobrar.',
        );
      }

      const now = new Date();
      const after = roundMoney(remaining.minus(amount));
      const fullyPaid = after.isZero();
      if (input.billing && !fullyPaid) {
        throw new BadRequestException(
          'El comprobante se emite al completar el pago de la cuenta.',
        );
      }
      if (input.billing && !can(actor, PERMISSIONS.facturacion.emitir)) {
        throw new ForbiddenException('No tienes permiso para emitir comprobantes electronicos.');
      }
      const paidTotal = roundMoney(paidBefore.plus(amount));
      const labelSuffix = check.label ? ` - ${check.label}` : '';
      const concept = `Cobro cuenta #${check.id}${labelSuffix}`.slice(0, 200);
      const reference = input.reference ?? null;

      const movement = await tx.cashMovement.create({
        data: {
          branchId: actor.branchId,
          cashRegisterId,
          type: 'INGRESO',
          amount,
          concept,
          reason: reference ? `Referencia: ${reference}` : null,
          createdById: actor.id,
        },
      });
      const payment = await tx.payment.create({
        data: {
          branchId: actor.branchId,
          checkId: check.id,
          cashRegisterId,
          cashMovementId: movement.id,
          method: input.method,
          amount,
          cashReceived,
          changeAmount,
          reference,
          createdById: actor.id,
        },
      });
      await tx.check.update({
        where: { id: check.id },
        data: {
          total,
          status: fullyPaid ? 'PAGADA' : 'ABIERTA',
          closedAt: fullyPaid ? now : null,
        },
      });

      await this.activity.record(
        this.buildActivity(
          actor,
          meta,
          'check.payment',
          check.id,
          {
            paymentId: payment.id,
            cashMovementId: movement.id,
            cashRegisterId,
            method: input.method,
            amount: formatMoney(amount),
            cashReceived: cashReceived === null ? null : formatMoney(cashReceived),
            changeAmount: changeAmount === null ? null : formatMoney(changeAmount),
            reference,
            total: formatMoney(total),
            paidTotal: formatMoney(paidTotal),
            remaining: formatMoney(after),
            checkStatus: fullyPaid ? 'PAGADA' : 'ABIERTA',
          },
          {
            tableId: check.session.tableId,
            sessionId: check.sessionId,
            cashRegisterId,
          },
        ),
        tx,
      );

      if (fullyPaid) {
        await this.activity.record(
          this.buildActivity(
            actor,
            meta,
            'check.paid',
            check.id,
            {
              total: formatMoney(total),
              paidTotal: formatMoney(paidTotal),
              paidAt: now.toISOString(),
              lastPaymentId: payment.id,
              method: input.method,
            },
            {
              tableId: check.session.tableId,
              sessionId: check.sessionId,
              cashRegisterId,
            },
          ),
          tx,
        );
      }

      if (fullyPaid) {
        const payload: CheckPaidEvent = {
          branchId: actor.branchId,
          checkId: check.id,
          sessionId: check.sessionId,
          tableId: check.session.tableId,
          tableNumber: check.session.table.number,
          total: formatMoney(total),
          paidById: actor.id,
          paidAt: now.toISOString(),
        };
        await this.outbox.enqueueInTx(tx, DOMAIN_EVENTS.CHECK_PAID, payload);
      }
      const billingDoc =
        input.billing && fullyPaid
          ? await this.billing.createForCheckInTx(tx, {
              checkId: check.id,
              branchId: actor.branchId,
              actor,
              meta,
              request: input.billing,
            })
          : null;
      const fresh = await tx.check.findUniqueOrThrow({
        where: { id: check.id },
        include: checkInclude,
      });
      return {
        check: fresh,
        fullyPaid,
        total,
        sessionId: check.sessionId,
        tableId: check.session.tableId,
        tableNumber: check.session.table.number,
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
    const response = toCheckResponse(result.check);
    return billing ? { ...response, billing } : response;
  }

  private buildActivity(
    actor: AuthUser,
    meta: RequestMeta,
    action: string,
    entityId: number,
    metadata: Record<string, unknown>,
    refs: { tableId: number; sessionId: number; cashRegisterId?: number },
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
      cashRegisterId: refs.cashRegisterId ?? null,
      metadata,
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    };
  }
}
