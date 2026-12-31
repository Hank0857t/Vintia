import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  groupOrderItemsForConsumption,
  type CashMovementType,
  type CashRegisterStatus,
  type CloseCashRegisterInput,
  type CreateCashMovementInput,
  type GroupedOrderItem,
  type ListCashMovementsQuery,
  type OpenCashRegisterInput,
  type PaymentMethod,
} from '@vintia/shared';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { resolveDateRange } from '../common/date-range';
import { dec, formatMoney, roundMoney } from '../common/money';
import { parseSelectedOptions } from '../orders/order.types';
import {
  lockCashBranch,
  lockOpenCashRegister,
} from '../common/prisma-locks';
import { isPrismaUniqueError } from '../common/prisma-errors';
import { PrismaService } from '../prisma/prisma.service';

const registerInclude = {
  openedBy: { select: { id: true, name: true } },
  closedBy: { select: { id: true, name: true } },
} satisfies Prisma.CashRegisterInclude;

type RegisterWithRelations = Prisma.CashRegisterGetPayload<{ include: typeof registerInclude }>;

const movementInclude = {
  createdBy: { select: { id: true, name: true } },
  payment: { select: { id: true, checkId: true, method: true, reference: true } },
} satisfies Prisma.CashMovementInclude;

type MovementWithRelations = Prisma.CashMovementGetPayload<{ include: typeof movementInclude }>;

const PAYMENT_METHODS: readonly PaymentMethod[] = ['EFECTIVO', 'TARJETA', 'YAPE_PLIN', 'OTRO'];

function emptyPaymentMethods(): Record<PaymentMethod, Prisma.Decimal> {
  return {
    EFECTIVO: new Prisma.Decimal(0),
    TARJETA: new Prisma.Decimal(0),
    YAPE_PLIN: new Prisma.Decimal(0),
    OTRO: new Prisma.Decimal(0),
  };
}

function formatPaymentMethods(
  values: Record<PaymentMethod, Prisma.Decimal>,
): Record<PaymentMethod, string> {
  return {
    EFECTIVO: formatMoney(values.EFECTIVO),
    TARJETA: formatMoney(values.TARJETA),
    YAPE_PLIN: formatMoney(values.YAPE_PLIN),
    OTRO: formatMoney(values.OTRO),
  };
}

export interface CashTotals {
  /** Todos los ingresos (manuales + cobros de cualquier medio de pago). */
  income: Prisma.Decimal;
  expense: Prisma.Decimal;
  /** Efectivo esperado en caja: inicial + ingresos manuales + cobros EFECTIVO − egresos. */
  expected: Prisma.Decimal;
  /** Ingresos manuales (sin Payment asociado). */
  manualIncome: Prisma.Decimal;
  /** Ingresos que afectan al efectivo físico: manuales + cobros EFECTIVO. */
  cashIncome: Prisma.Decimal;
  /** Cobros de cuentas agrupados por medio de pago. */
  byPaymentMethod: Record<PaymentMethod, Prisma.Decimal>;
  /** Ingresos brutos por medio de pago; los manuales cuentan como EFECTIVO. Suma = income. */
  incomeByMethod: Record<PaymentMethod, Prisma.Decimal>;
}

function emptyTotals(initialAmount: Prisma.Decimal): CashTotals {
  const zero = new Prisma.Decimal(0);
  return {
    income: zero,
    expense: zero,
    expected: roundMoney(initialAmount),
    manualIncome: zero,
    cashIncome: zero,
    byPaymentMethod: emptyPaymentMethods(),
    incomeByMethod: emptyPaymentMethods(),
  };
}

export interface CashRegisterResponse {
  id: number;
  branchId: number;
  status: CashRegisterStatus;
  initialAmount: string;
  openedById: number;
  openedBy: { id: number; name: string };
  openedAt: Date;
  closedById: number | null;
  closedBy: { id: number; name: string } | null;
  closedAt: Date | null;
  expectedAmount: string | null;
  countedAmount: string | null;
  difference: string | null;
  closingNote: string | null;
  totals: {
    income: string;
    expense: string;
    expectedNow: string;
    manualIncome: string;
    cashIncome: string;
    byPaymentMethod: Record<PaymentMethod, string>;
    incomeByMethod: Record<PaymentMethod, string>;
  };
}

export interface CashMovementResponse {
  id: number;
  branchId: number;
  cashRegisterId: number;
  type: CashMovementType;
  amount: string;
  concept: string;
  reason: string | null;
  createdById: number;
  createdBy: { id: number; name: string };
  createdAt: Date;
  payment: {
    id: number;
    checkId: number;
    method: PaymentMethod;
    reference: string | null;
  } | null;
}

export interface CashCurrentResponse {
  open: boolean;
  register: CashRegisterResponse | null;
  movements: CashMovementResponse[];
}

export interface CashMovementListResponse {
  items: CashMovementResponse[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CashMovementSaleDetail {
  kind: 'MESA' | 'MOSTRADOR' | 'FIADO';
  checkId: number;
  checkLabel: string;
  tableNumber: string | null;
  items: GroupedOrderItem[];
  total: string;
  paymentAmount: string;
}

export interface CashMovementDetailResponse {
  movement: CashMovementResponse;
  sale: CashMovementSaleDetail | null;
}

function toMovementResponse(movement: MovementWithRelations): CashMovementResponse {
  return {
    id: movement.id,
    branchId: movement.branchId,
    cashRegisterId: movement.cashRegisterId,
    type: movement.type,
    amount: formatMoney(movement.amount),
    concept: movement.concept,
    reason: movement.reason,
    createdById: movement.createdById,
    createdBy: movement.createdBy,
    createdAt: movement.createdAt,
    payment: movement.payment,
  };
}

function toRegisterResponse(
  register: RegisterWithRelations,
  totals: CashTotals,
): CashRegisterResponse {
  return {
    id: register.id,
    branchId: register.branchId,
    status: register.status,
    initialAmount: formatMoney(register.initialAmount),
    openedById: register.openedById,
    openedBy: register.openedBy,
    openedAt: register.openedAt,
    closedById: register.closedById,
    closedBy: register.closedBy,
    closedAt: register.closedAt,
    expectedAmount: register.expectedAmount ? formatMoney(register.expectedAmount) : null,
    countedAmount: register.countedAmount ? formatMoney(register.countedAmount) : null,
    difference: register.difference ? formatMoney(register.difference) : null,
    closingNote: register.closingNote,
    totals: {
      income: formatMoney(totals.income),
      expense: formatMoney(totals.expense),
      expectedNow: formatMoney(totals.expected),
      manualIncome: formatMoney(totals.manualIncome),
      cashIncome: formatMoney(totals.cashIncome),
      byPaymentMethod: formatPaymentMethods(totals.byPaymentMethod),
      incomeByMethod: formatPaymentMethods(totals.incomeByMethod),
    },
  };
}

function buildActivity(
  actor: AuthUser,
  meta: RequestMeta,
  action: string,
  entityType: string,
  entityId: number | string,
  cashRegisterId: number,
  metadata: Record<string, unknown>,
): ActivityRecordInput {
  return {
    branchId: actor.branchId,
    actorType: 'USER',
    actorId: String(actor.id),
    actorName: actor.name,
    action,
    entityType,
    entityId: String(entityId),
    cashRegisterId,
    metadata,
    ip: meta.ip,
    deviceInfo: meta.deviceInfo,
  };
}

/**
 * Caja del local: apertura (exige asistencia abierta), ingresos/egresos
 * inmutables, cobros de cuentas y cierre que cuadra el efectivo contra lo
 * contado. Solo puede existir una caja abierta por local.
 *
 * El efectivo esperado es `inicial + ingresos manuales + cobros EFECTIVO −
 * egresos`; los cobros con tarjeta/Yape/Plin/otro no alteran el efectivo físico
 * y se informan por separado en `totals.byPaymentMethod` (no en el esperado).
 */
@Injectable()
export class CashService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async getCurrent(actor: AuthUser): Promise<CashCurrentResponse> {
    // Snapshot consistente (RepeatableRead): la caja, sus totales y sus
    // movimientos se leen de la misma foto aunque haya cobros o cierres
    // concurrentes; nunca se devuelve una caja ABIERTA con totales mezclados.
    return this.prisma.$transaction(
      async (tx) => {
        const register = await tx.cashRegister.findFirst({
          where: { branchId: actor.branchId, status: 'ABIERTA' },
          include: registerInclude,
          orderBy: [{ openedAt: 'desc' }, { id: 'desc' }],
        });
        if (!register) {
          return { open: false, register: null, movements: [] };
        }
        const totals = await this.computeTotals(tx, register.id, register.initialAmount);
        const movements = await tx.cashMovement.findMany({
          where: { cashRegisterId: register.id },
          include: movementInclude,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        });
        return {
          open: true,
          register: toRegisterResponse(register, totals),
          movements: movements.map(toMovementResponse),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async getMovementDetail(
    actor: AuthUser,
    movementId: number,
  ): Promise<CashMovementDetailResponse> {
    const movement = await this.prisma.cashMovement.findFirst({
      where: { id: movementId, branchId: actor.branchId },
      include: {
        ...movementInclude,
        customerDebtPayment: { select: { id: true } },
      },
    });
    if (!movement) throw new NotFoundException('El movimiento de caja no existe.');

    let sale: CashMovementSaleDetail | null = null;
    const checkId = movement.payment?.checkId ?? null;
    if (checkId !== null) {
      const check = await this.prisma.check.findUnique({
        where: { id: checkId },
        include: {
          session: {
            select: {
              table: { select: { number: true, isVirtual: true } },
            },
          },
          orderItems: {
            select: {
              product: { select: { id: true, name: true } },
              presentationId: true,
              presentationName: true,
              saleChannel: true,
              selectedOptions: true,
              notes: true,
              status: true,
              quantity: true,
              unitPrice: true,
              lineTotal: true,
              discountAmount: true,
              accountDiscountAmount: true,
            },
          },
        },
      });
      if (check) {
        const items = groupOrderItemsForConsumption(
          check.orderItems.map((item) => ({
            product: item.product,
            presentationId: item.presentationId,
            presentationName: item.presentationName,
            saleChannel: item.saleChannel,
            selectedOptions: parseSelectedOptions(item.selectedOptions),
            notes: item.notes,
            status: item.status,
            quantity: Number(item.quantity),
            unitPrice: formatMoney(item.unitPrice),
            lineTotal: formatMoney(item.lineTotal),
            discountAmount: formatMoney(item.discountAmount),
            accountDiscountAmount: formatMoney(item.accountDiscountAmount),
          })),
        );
        const kind: CashMovementSaleDetail['kind'] = movement.customerDebtPayment
          ? 'FIADO'
          : check.session.table.isVirtual
            ? 'MOSTRADOR'
            : 'MESA';
        sale = {
          kind,
          checkId: check.id,
          checkLabel: check.label ?? `Cuenta N.° ${check.id}`,
          tableNumber: check.session.table.isVirtual ? null : check.session.table.number,
          items,
          total: formatMoney(check.total),
          paymentAmount: formatMoney(movement.amount),
        };
      }
    }

    return { movement: toMovementResponse(movement), sale };
  }

  async listMovements(
    actor: AuthUser,
    query: ListCashMovementsQuery,
  ): Promise<CashMovementListResponse> {
    const where: Prisma.CashMovementWhereInput = { branchId: actor.branchId };
    if (query.cashRegisterId !== undefined) where.cashRegisterId = query.cashRegisterId;
    if (query.type !== undefined) where.type = query.type;
    if (query.from !== undefined || query.to !== undefined) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: actor.branchId },
        select: { timezone: true },
      });
      const range = resolveDateRange(
        branch?.timezone ?? 'America/Lima',
        query.from,
        query.to,
      );
      where.createdAt = { gte: range.startUtc, lt: range.endUtc };
    }

    const [total, movements] = await this.prisma.$transaction([
      this.prisma.cashMovement.count({ where }),
      this.prisma.cashMovement.findMany({
        where,
        include: movementInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: movements.map(toMovementResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async open(
    input: OpenCashRegisterInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<CashRegisterResponse> {
    try {
      return await this.prisma.$transaction(async (tx) => {
      await lockCashBranch(tx, actor.branchId);

      const attendance = await tx.attendance.findFirst({
        where: { userId: actor.id, branchId: actor.branchId, status: 'OPEN' },
        select: { id: true },
      });
      if (!attendance) {
        throw new ConflictException(
          'Debes tener tu asistencia abierta para abrir la caja. Primero marca tu entrada.',
        );
      }

      const openRegister = await tx.cashRegister.findFirst({
        where: { branchId: actor.branchId, status: 'ABIERTA' },
        select: { id: true },
      });
      if (openRegister) {
        throw new ConflictException('Ya hay una caja abierta en este local.');
      }

      const initialAmount = roundMoney(dec(input.initialAmount));
      const register = await tx.cashRegister.create({
        data: {
          branchId: actor.branchId,
          status: 'ABIERTA',
          initialAmount,
          openedById: actor.id,
        },
        include: registerInclude,
      });

      await this.activity.record(
        buildActivity(actor, meta, 'cash.register.opened', 'CashRegister', register.id, register.id, {
          initialAmount: formatMoney(initialAmount),
        }),
        tx,
      );

      return toRegisterResponse(register, emptyTotals(initialAmount));
      });
    } catch (error: unknown) {
      if (isPrismaUniqueError(error)) {
        throw new ConflictException('Ya hay una caja abierta en este local.');
      }
      throw error;
    }
  }

  async addMovement(
    input: CreateCashMovementInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<CashMovementResponse> {
    return this.prisma.$transaction(async (tx) => {
      const registerId = await lockOpenCashRegister(tx, actor.branchId);
      if (registerId === null) {
        throw new ConflictException(
          'No hay una caja abierta. Abre la caja antes de registrar movimientos.',
        );
      }
      const amount = roundMoney(dec(input.amount));
      const movement = await tx.cashMovement.create({
        data: {
          branchId: actor.branchId,
          cashRegisterId: registerId,
          type: input.type,
          amount,
          concept: input.concept,
          reason: input.reason,
          createdById: actor.id,
        },
        include: movementInclude,
      });

      await this.activity.record(
        buildActivity(
          actor,
          meta,
          'cash.movement.created',
          'CashMovement',
          movement.id,
          registerId,
          {
            type: input.type,
            amount: formatMoney(amount),
            concept: input.concept,
            reason: input.reason,
          },
        ),
        tx,
      );
      return toMovementResponse(movement);
    });
  }

  async close(
    input: CloseCashRegisterInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<CashRegisterResponse> {
    return this.prisma.$transaction(async (tx) => {
      const registerId = await lockOpenCashRegister(tx, actor.branchId);
      if (registerId === null) {
        throw new ConflictException('No hay una caja abierta para cerrar.');
      }
      const register = await tx.cashRegister.findUnique({
        where: { id: registerId },
        include: registerInclude,
      });
      if (!register) throw new NotFoundException('La caja no existe.');

      const openTables = await tx.tableSession.count({
        where: { branchId: actor.branchId, closedAt: null },
      });
      if (openTables > 0) {
        throw new ConflictException(
          `No se puede cerrar la caja mientras haya mesas abiertas (${openTables} ${
            openTables === 1 ? 'mesa' : 'mesas'
          }). Cierra las mesas primero.`,
        );
      }

      const totals = await this.computeTotals(tx, register.id, register.initialAmount);
      const countedAmount = roundMoney(dec(input.countedAmount));
      const difference = roundMoney(countedAmount.minus(totals.expected));

      const closed = await tx.cashRegister.update({
        where: { id: register.id },
        data: {
          status: 'CERRADA',
          closedById: actor.id,
          closedAt: new Date(),
          expectedAmount: totals.expected,
          countedAmount,
          difference,
          closingNote: input.closingNote ?? null,
        },
        include: registerInclude,
      });

      await this.activity.record(
        buildActivity(
          actor,
          meta,
          'cash.register.closed',
          'CashRegister',
          register.id,
          register.id,
          {
            expectedAmount: formatMoney(totals.expected),
            countedAmount: formatMoney(countedAmount),
            difference: formatMoney(difference),
            income: formatMoney(totals.income),
            expense: formatMoney(totals.expense),
            manualIncome: formatMoney(totals.manualIncome),
            cashIncome: formatMoney(totals.cashIncome),
            byPaymentMethod: formatPaymentMethods(totals.byPaymentMethod),
            incomeByMethod: formatPaymentMethods(totals.incomeByMethod),
            closingNote: input.closingNote ?? null,
          },
        ),
        tx,
      );

      return toRegisterResponse(closed, totals);
    });
  }

  /**
   * Calcula ingresos totales, egresos, cobros por medio de pago y efectivo
   * esperado a partir de los movimientos de la caja.
   */
  private async computeTotals(
    db: Prisma.TransactionClient | PrismaService,
    cashRegisterId: number,
    initialAmount: Prisma.Decimal,
  ): Promise<CashTotals> {
    const rows = await db.cashMovement.findMany({
      where: { cashRegisterId },
      select: {
        type: true,
        amount: true,
        payment: { select: { method: true } },
        paymentRefund: { select: { payment: { select: { method: true } } } },
      },
    });
    let income = new Prisma.Decimal(0);
    let expense = new Prisma.Decimal(0);
    let cashExpense = new Prisma.Decimal(0);
    let manualIncome = new Prisma.Decimal(0);
    const grossByMethod = emptyPaymentMethods();
    const refundsByMethod = emptyPaymentMethods();
    const byPaymentMethod = emptyPaymentMethods();
    const incomeByMethod = emptyPaymentMethods();

    for (const row of rows) {
      if (row.type === 'INGRESO') {
        income = income.plus(row.amount);
        if (row.payment) {
          grossByMethod[row.payment.method] = grossByMethod[row.payment.method].plus(
            row.amount,
          );
        } else {
          manualIncome = manualIncome.plus(row.amount);
        }
      } else {
        expense = expense.plus(row.amount);
        if (row.paymentRefund) {
          const method = row.paymentRefund.payment.method;
          refundsByMethod[method] = refundsByMethod[method].plus(row.amount);
          // Los reembolsos por medios distintos a efectivo no salen del cajon.
          if (method === 'EFECTIVO') cashExpense = cashExpense.plus(row.amount);
        } else {
          cashExpense = cashExpense.plus(row.amount);
        }
      }
    }

    income = roundMoney(income);
    expense = roundMoney(expense);
    cashExpense = roundMoney(cashExpense);
    manualIncome = roundMoney(manualIncome);
    for (const method of PAYMENT_METHODS) {
      grossByMethod[method] = roundMoney(grossByMethod[method]);
      refundsByMethod[method] = roundMoney(refundsByMethod[method]);
      byPaymentMethod[method] = roundMoney(
        grossByMethod[method].minus(refundsByMethod[method]),
      );
      incomeByMethod[method] = roundMoney(
        method === 'EFECTIVO'
          ? grossByMethod[method].plus(manualIncome)
          : grossByMethod[method],
      );
    }
    const cashIncome = roundMoney(manualIncome.plus(grossByMethod.EFECTIVO));
    const expected = roundMoney(initialAmount.plus(cashIncome).minus(cashExpense));
    return {
      income,
      expense,
      expected,
      manualIncome,
      cashIncome,
      byPaymentMethod,
      incomeByMethod,
    };
  }
}
