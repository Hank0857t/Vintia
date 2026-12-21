import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  ChargeCheckInput,
  MoveItemsInput,
  SplitCheckInput,
} from '@vintia/shared';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { paidAmountForCheck, recalculateCheckTotal } from '../common/check-totals';
import {
  DOMAIN_EVENTS,
  type CheckPaidEvent,
} from '../common/events/domain-events';
import { dec, formatMoney, roundMoney } from '../common/money';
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

export interface MoveItemsResponse {
  from: CheckResponse;
  to: CheckResponse;
  movedItemIds: number[];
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
    private readonly events: EventEmitter2,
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

      const count = await tx.check.count({ where: { sessionId: source.sessionId } });
      const label = input.label ?? `Cuenta ${count + 1}`;
      const check = await tx.check.create({
        data: {
          sessionId: source.sessionId,
          label,
          status: 'ABIERTA',
          total: new Prisma.Decimal(0),
        },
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
            label,
          },
          {
            tableId: source.session.tableId,
            sessionId: source.sessionId,
          },
        ),
        tx,
      );
      return check;
    });
    return toCheckResponse(created);
  }

  async moveItems(
    input: MoveItemsInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<MoveItemsResponse> {
    return this.prisma.$transaction(async (tx) => {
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

      const items = await tx.orderItem.findMany({
        where: { id: { in: input.orderItemIds }, sessionId: fromCheck.sessionId },
        select: { id: true, checkId: true, status: true },
      });
      if (items.length !== input.orderItemIds.length) {
        throw new BadRequestException(
          'Alguno de los ítems indicados no existe en la sesión.',
        );
      }
      for (const item of items) {
        if (item.checkId !== fromCheck.id) {
          throw new BadRequestException(
            'Todos los ítems deben pertenecer a la cuenta de origen.',
          );
        }
        if (item.status === 'ANULADO') {
          throw new ConflictException('No se pueden mover ítems anulados.');
        }
      }

      await tx.orderItem.updateMany({
        where: { id: { in: input.orderItemIds }, checkId: fromCheck.id },
        data: { checkId: toCheck.id },
      });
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
            orderItemIds: input.orderItemIds,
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
        movedItemIds: input.orderItemIds,
      };
    }).then((result) => ({
      from: toCheckResponse(result.from),
      to: toCheckResponse(result.to),
      movedItemIds: result.movedItemIds,
    }));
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

      const cashRegisterId = await lockOpenCashRegister(tx, actor.branchId);
      if (cashRegisterId === null) {
        throw new ConflictException(
          'No hay una caja abierta. Abre la caja antes de cobrar.',
        );
      }

      const now = new Date();
      const after = roundMoney(remaining.minus(amount));
      const fullyPaid = after.isZero();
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

      if (fullyPaid) {
        const openChecks = await tx.check.count({
          where: { sessionId: check.sessionId, status: 'ABIERTA' },
        });
        if (openChecks === 0) {
          await tx.table.update({
            where: { id: check.session.tableId },
            data: { status: 'POR_COBRAR' },
          });
        }
      }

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
      };
    });

    if (result.fullyPaid) {
      const payload: CheckPaidEvent = {
        branchId: actor.branchId,
        checkId: result.check.id,
        sessionId: result.sessionId,
        tableId: result.tableId,
        tableNumber: result.tableNumber,
        total: formatMoney(result.total),
        paidById: actor.id,
        paidAt: new Date().toISOString(),
      };
      this.events.emit(DOMAIN_EVENTS.CHECK_PAID, payload);
    }
    return toCheckResponse(result.check);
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
