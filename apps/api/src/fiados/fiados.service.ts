import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DocumentType, Prisma } from '@prisma/client';
import type {
  CreateCustomerInput,
  CustomerDebtUrgency,
  FiadoCheckInput,
  FiadoSplitInput,
  ListCustomerDebtsQuery,
  ListCustomersQuery,
  LookupDocumentInput,
  PayCustomerDebtInput,
  ReturnCustomerDebtInput,
  UpdateCustomerInput,
} from '@vintia/shared';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import { assertNoActiveBillingDocument } from '../billing/billing-guards';
import {
  addDaysDateOnly,
  dateOnlyToDbDate,
  localDateOnly,
} from '../attendance/time.utils';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { DOMAIN_EVENTS, type TableSessionEvent } from '../common/events/domain-events';
import { dec, formatMoney, formatQuantity, roundMoney, roundQuantity } from '../common/money';
import { isPrismaUniqueError } from '../common/prisma-errors';
import {
  lockCatalogName,
  lockCheckRow,
  lockCustomerDebtRow,
  lockCustomerRow,
  lockOpenCashRegister,
  lockSessionRow,
  lockStockProducts,
} from '../common/prisma-locks';
import { OutboxService } from '../common/outbox/outbox.service';
import { PrismaService } from '../prisma/prisma.service';
import { checkInclude, toCheckResponse, type CheckResponse } from '../tables/table.types';
import {
  IDENTITY_LOOKUP,
  type IdentityLookupProvider,
  type IdentityLookupResult,
} from './apisperu-identity-lookup';
import { DocumentLookupCache } from './document-lookup-cache';

export interface CustomerResponse {
  id: number;
  documentType: string;
  documentNumber: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  creditLimit: string | null;
  isActive: boolean;
  totalDebt: string;
  openDebts: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CustomerListResponse {
  items: CustomerResponse[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CustomerDebtPaymentResponse {
  id: number;
  amount: string;
  method: string;
  reference: string | null;
  createdByName: string;
  createdAt: Date;
}

export interface CustomerDebtItemResponse {
  id: number;
  productName: string;
  presentationName: string | null;
  quantity: number;
  lineTotal: string;
  status: string;
}

export interface CustomerDebtResponse {
  id: number;
  branchId: number;
  customer: {
    id: number;
    documentType: string;
    documentNumber: string;
    name: string;
    phone: string | null;
  };
  checkId: number;
  checkLabel: string | null;
  tableNumber: string;
  totalAmount: string;
  paidAmount: string;
  refundedAmount: string;
  balance: string;
  status: 'PENDIENTE' | 'PARCIAL' | 'PAGADA' | 'ANULADA';
  dueDate: string | null;
  daysUntilDue: number | null;
  urgency: CustomerDebtUrgency | null;
  notes: string | null;
  createdByName: string;
  createdAt: Date;
  updatedAt: Date;
  payments: CustomerDebtPaymentResponse[];
  items: CustomerDebtItemResponse[];
}

export interface CustomerDebtListResponse {
  items: CustomerDebtResponse[];
  total: number;
  page: number;
  pageSize: number;
}

export interface DocumentLookupResponse extends IdentityLookupResult {
  documentType: 'DNI' | 'RUC';
  documentNumber: string;
  cached: boolean;
}

export interface SplitFiadoResponse {
  parent: CheckResponse;
  checks: CheckResponse[];
}

interface DebtSettingsRow {
  debtReminderDaysBefore: number;
  debtOverdueGraceDays: number;
  blockNewDebtsWhenOverdue: boolean;
}

const DEFAULT_DEBT_SETTINGS: DebtSettingsRow = {
  debtReminderDaysBefore: 3,
  debtOverdueGraceDays: 0,
  blockNewDebtsWhenOverdue: false,
};

interface DebtTimingContext {
  today: string;
  todayUtc: Date;
  windowLimitUtc: Date;
  reminderDaysBefore: number;
}

const customerDebtInclude = {
  customer: {
    select: {
      id: true,
      documentType: true,
      documentNumber: true,
      name: true,
      phone: true,
    },
  },
  check: {
    select: {
      id: true,
      label: true,
      session: {
        select: {
          table: { select: { number: true, name: true, isVirtual: true } },
        },
      },
      orderItems: {
        orderBy: { id: 'asc' as const },
        select: {
          id: true,
          product: { select: { name: true } },
          presentationName: true,
          quantity: true,
          lineTotal: true,
          status: true,
        },
      },
    },
  },
  createdBy: { select: { name: true } },
  payments: {
    orderBy: { id: 'asc' as const },
    select: {
      id: true,
      amount: true,
      method: true,
      reference: true,
      createdAt: true,
      createdBy: { select: { name: true } },
    },
  },
} satisfies Prisma.CustomerDebtInclude;

type DebtWithRelations = Prisma.CustomerDebtGetPayload<{ include: typeof customerDebtInclude }>;

const customerDebtSumsInclude = {
  debts: {
    where: { status: { in: ['PENDIENTE', 'PARCIAL'] } },
    select: { branchId: true, totalAmount: true, paidAmount: true, refundedAmount: true },
  },
} satisfies Prisma.CustomerInclude;

type CustomerWithDebtSums = Prisma.CustomerGetPayload<{
  include: typeof customerDebtSumsInclude;
}>;

function debtBalanceOf(debt: {
  totalAmount: Prisma.Decimal;
  paidAmount: Prisma.Decimal;
  refundedAmount: Prisma.Decimal;
}): Prisma.Decimal {
  const balance = roundMoney(debt.totalAmount.minus(debt.paidAmount).plus(debt.refundedAmount));
  return balance.lessThan(0) ? new Prisma.Decimal(0) : balance;
}

function debtNetPaidOf(debt: {
  paidAmount: Prisma.Decimal;
  refundedAmount: Prisma.Decimal;
}): Prisma.Decimal {
  return roundMoney(debt.paidAmount.minus(debt.refundedAmount));
}

function tableNumberForDebt(debt: DebtWithRelations): string {
  const table = debt.check.session.table;
  if (table.isVirtual) return 'Mostrador';
  return table.name ? `${table.number} · ${table.name}` : table.number;
}

function debtDaysUntilDue(dueDate: Date | null, timing: DebtTimingContext): number | null {
  if (!dueDate) return null;
  const due = dueDate.toISOString().slice(0, 10);
  return Math.round(
    (dateOnlyToDbDate(due).getTime() - dateOnlyToDbDate(timing.today).getTime()) / 86_400_000,
  );
}

function debtUrgencyOf(
  debt: { status: string; dueDate: Date | null; totalAmount: Prisma.Decimal; paidAmount: Prisma.Decimal; refundedAmount: Prisma.Decimal },
  timing: DebtTimingContext,
): CustomerDebtUrgency | null {
  if (!debt.dueDate || (debt.status !== 'PENDIENTE' && debt.status !== 'PARCIAL')) return null;
  if (debtBalanceOf(debt).lessThanOrEqualTo(0)) return null;
  const due = debt.dueDate.toISOString().slice(0, 10);
  if (due < timing.today) return 'VENCIDA';
  const limit = addDaysDateOnly(timing.today, timing.reminderDaysBefore);
  return due <= limit ? 'POR_VENCER' : null;
}

function toCustomerDebtResponse(
  debt: DebtWithRelations,
  timing: DebtTimingContext,
): CustomerDebtResponse {
  const balance = debtBalanceOf(debt);
  return {
    id: debt.id,
    branchId: debt.branchId,
    customer: debt.customer,
    checkId: debt.checkId,
    checkLabel: debt.check.label,
    tableNumber: tableNumberForDebt(debt),
    totalAmount: formatMoney(debt.totalAmount),
    paidAmount: formatMoney(debt.paidAmount),
    refundedAmount: formatMoney(debt.refundedAmount),
    balance: formatMoney(balance),
    status: debt.status,
    dueDate: debt.dueDate ? debt.dueDate.toISOString().slice(0, 10) : null,
    daysUntilDue: debtDaysUntilDue(debt.dueDate, timing),
    urgency: debtUrgencyOf(debt, timing),
    notes: debt.notes,
    createdByName: debt.createdBy.name,
    createdAt: debt.createdAt,
    updatedAt: debt.updatedAt,
    payments: debt.payments.map((payment) => ({
      id: payment.id,
      amount: formatMoney(payment.amount),
      method: payment.method,
      reference: payment.reference,
      createdByName: payment.createdBy.name,
      createdAt: payment.createdAt,
    })),
    items: debt.check.orderItems.map((item) => ({
      id: item.id,
      productName: item.product.name,
      presentationName: item.presentationName,
      quantity: Number(item.quantity),
      lineTotal: formatMoney(item.lineTotal),
      status: item.status,
    })),
  };
}

function toCustomerResponse(
  customer: CustomerWithDebtSums,
  branchId: number,
): CustomerResponse {
  const branchDebts = customer.debts.filter((debt) => debt.branchId === branchId);
  const totalDebt = branchDebts.reduce((sum, debt) => sum.plus(debtBalanceOf(debt)), new Prisma.Decimal(0));
  return {
    id: customer.id,
    documentType: customer.documentType,
    documentNumber: customer.documentNumber,
    name: customer.name,
    phone: customer.phone,
    email: customer.email,
    address: customer.address,
    creditLimit: customer.creditLimit === null ? null : formatMoney(customer.creditLimit),
    isActive: customer.isActive,
    totalDebt: formatMoney(totalDebt.lessThan(0) ? new Prisma.Decimal(0) : totalDebt),
    openDebts: branchDebts.length,
    createdAt: customer.createdAt,
    updatedAt: customer.updatedAt,
  };
}

function dueDateValue(value: string | null | undefined): Date | null {
  if (!value) return null;
  return new Date(`${value}T00:00:00.000Z`);
}

function validateDocument(documentType: string, documentNumber: string): void {
  const number = documentNumber.trim();
  if (documentType === 'DNI' && !/^\d{8}$/.test(number)) {
    throw new BadRequestException('El DNI debe tener 8 digitos.');
  }
  if (documentType === 'RUC' && !/^\d{11}$/.test(number)) {
    throw new BadRequestException('El RUC debe tener 11 digitos.');
  }
  if (
    (documentType === 'CE' || documentType === 'PASAPORTE') &&
    !/^[A-Za-z0-9-]{5,20}$/.test(number)
  ) {
    throw new BadRequestException('El documento debe tener entre 5 y 20 letras o numeros.');
  }
}

const BLOCKING_ITEM_STATUSES = [
  'PENDIENTE',
  'ACEPTADO',
  'EN_PREPARACION',
  'LISTO',
] as const;

@Injectable()
export class FiadosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly outbox: OutboxService,
    @Inject(IDENTITY_LOOKUP) private readonly identityLookup: IdentityLookupProvider,
    private readonly documentCache: DocumentLookupCache,
  ) {}

  private async debtTiming(
    db: PrismaService | Prisma.TransactionClient,
    branchId: number,
    now: Date = new Date(),
  ): Promise<DebtTimingContext> {
    const settings = await db.localSettings.findUnique({
      where: { branchId },
      select: {
        debtReminderDaysBefore: true,
        debtOverdueGraceDays: true,
        blockNewDebtsWhenOverdue: true,
      },
    });
    const today = localDateOnly(now, 'America/Lima');
    return {
      today,
      todayUtc: dateOnlyToDbDate(today),
      windowLimitUtc: dateOnlyToDbDate(
        addDaysDateOnly(today, settings?.debtReminderDaysBefore ?? DEFAULT_DEBT_SETTINGS.debtReminderDaysBefore),
      ),
      reminderDaysBefore:
        settings?.debtReminderDaysBefore ?? DEFAULT_DEBT_SETTINGS.debtReminderDaysBefore,
    };
  }

  private async debtSettings(
    db: PrismaService | Prisma.TransactionClient,
    branchId: number,
  ): Promise<DebtSettingsRow> {
    const settings = await db.localSettings.findUnique({
      where: { branchId },
      select: {
        debtReminderDaysBefore: true,
        debtOverdueGraceDays: true,
        blockNewDebtsWhenOverdue: true,
      },
    });
    return settings ?? DEFAULT_DEBT_SETTINGS;
  }

  /**
   * Consulta DNI/RUC al proveedor configurado con cache por local. No guarda
   * datos del cliente: el panel confirma antes de crear o actualizar.
   */
  async lookupDocument(
    input: LookupDocumentInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<DocumentLookupResponse> {
    validateDocument(input.documentType, input.documentNumber);
    const documentNumber = input.documentNumber.trim().toUpperCase();
    let cached = await this.documentCache.get<IdentityLookupResult>(
      actor.branchId,
      input.documentType,
      documentNumber,
    );
    let fromCache = true;
    if (!cached) {
      cached = await this.identityLookup.lookup(input.documentType, documentNumber);
      fromCache = false;
      await this.documentCache.set(
        actor.branchId,
        input.documentType,
        documentNumber,
        cached,
      );
    }
    const masked = `${documentNumber.slice(0, 2)}${'*'.repeat(
      Math.max(0, documentNumber.length - 4),
    )}${documentNumber.slice(-2)}`;
    await this.activity.record({
      branchId: actor.branchId,
      actorType: 'USER',
      actorId: String(actor.id),
      actorName: actor.name,
      action: 'customer.document.lookup',
      entityType: 'DocumentLookup',
      entityId: `${input.documentType}:${masked}`,
      metadata: {
        documentType: input.documentType,
        documentNumberMasked: masked,
        cached: fromCache,
      },
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    });
    return {
      documentType: input.documentType,
      documentNumber,
      ...cached,
      cached: fromCache,
    };
  }

  async listCustomers(
    actor: AuthUser,
    query: ListCustomersQuery,
  ): Promise<CustomerListResponse> {
    const where: Prisma.CustomerWhereInput = {};
    if (query.isActive !== undefined) where.isActive = query.isActive;
    const search = query.search?.trim();
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { documentNumber: { contains: search, mode: 'insensitive' } },
        { phone: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ];
    }
    const [total, customers] = await this.prisma.$transaction([
      this.prisma.customer.count({ where }),
      this.prisma.customer.findMany({
        where,
        include: customerDebtSumsInclude,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: customers.map((customer) => toCustomerResponse(customer, actor.branchId)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async createCustomer(
    input: CreateCustomerInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<CustomerResponse> {
    validateDocument(input.documentType, input.documentNumber);
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const customer = await tx.customer.create({
          data: {
            documentType: input.documentType,
            documentNumber: input.documentNumber,
            name: input.name.trim(),
            phone: input.phone ?? null,
            email: input.email ?? null,
            address: input.address ?? null,
            creditLimit:
              input.creditLimit !== undefined && input.creditLimit !== null
                ? dec(input.creditLimit)
                : null,
            isActive: input.isActive ?? true,
          },
          include: customerDebtSumsInclude,
        });
        await this.activity.record(
          this.customerActivity(actor, meta, 'customer.created', customer.id, {
            documentType: customer.documentType,
            documentNumber: customer.documentNumber,
            name: customer.name,
            phone: customer.phone,
            email: customer.email,
            creditLimit: customer.creditLimit === null ? null : formatMoney(customer.creditLimit),
            isActive: customer.isActive,
          }),
          tx,
        );
        return customer;
      });
      return toCustomerResponse(created, actor.branchId);
    } catch (error) {
      if (isPrismaUniqueError(error)) {
        throw new ConflictException('Ya existe un cliente con ese documento.');
      }
      throw error;
    }
  }

  async updateCustomer(
    id: number,
    input: UpdateCustomerInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<CustomerResponse> {
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const locked = await lockCustomerRow(tx, id);
        if (!locked) throw new NotFoundException('El cliente no existe.');
        const existing = await tx.customer.findUniqueOrThrow({ where: { id } });
        const nextType = input.documentType ?? existing.documentType;
        const nextNumber = input.documentNumber ?? existing.documentNumber;
        validateDocument(nextType, nextNumber);
        const nextCreditLimit =
          input.creditLimit === undefined
            ? existing.creditLimit
            : input.creditLimit === null
              ? null
              : dec(input.creditLimit);
        const customer = await tx.customer.update({
          where: { id },
          data: {
            ...(input.documentType !== undefined ? { documentType: input.documentType } : {}),
            ...(input.documentNumber !== undefined
              ? { documentNumber: input.documentNumber }
              : {}),
            ...(input.name !== undefined ? { name: input.name.trim() } : {}),
            ...(input.phone !== undefined ? { phone: input.phone } : {}),
            ...(input.email !== undefined ? { email: input.email } : {}),
            ...(input.address !== undefined ? { address: input.address } : {}),
            creditLimit: nextCreditLimit,
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          },
          include: customerDebtSumsInclude,
        });
        await this.activity.record(
          this.customerActivity(actor, meta, 'customer.updated', customer.id, {
            documentType: customer.documentType,
            documentNumber: customer.documentNumber,
            name: customer.name,
            phone: customer.phone,
            email: customer.email,
            address: customer.address,
            creditLimit: customer.creditLimit === null ? null : formatMoney(customer.creditLimit),
            isActive: customer.isActive,
          }),
          tx,
        );
        return customer;
      });
      return toCustomerResponse(updated, actor.branchId);
    } catch (error) {
      if (isPrismaUniqueError(error)) {
        throw new ConflictException('Ya existe un cliente con ese documento.');
      }
      throw error;
    }
  }

  async listDebts(
    actor: AuthUser,
    query: ListCustomerDebtsQuery,
  ): Promise<CustomerDebtListResponse> {
    const timing = await this.debtTiming(this.prisma, actor.branchId);
    const where: Prisma.CustomerDebtWhereInput = { branchId: actor.branchId };
    if (query.status === 'ABIERTAS') {
      where.status = { in: ['PENDIENTE', 'PARCIAL'] };
    } else if (query.status !== undefined) {
      where.status = query.status;
    }
    if (query.customerId !== undefined) where.customerId = query.customerId;
    const search = query.search?.trim();
    if (search) {
      where.customer = {
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { documentNumber: { contains: search, mode: 'insensitive' } },
          { phone: { contains: search, mode: 'insensitive' } },
        ],
      };
    }
    if (query.due === 'vencida') {
      where.AND = [
        { status: { in: ['PENDIENTE', 'PARCIAL'] } },
        { dueDate: { lt: timing.todayUtc } },
      ];
    } else if (query.due === 'por_vencer') {
      where.AND = [
        { status: { in: ['PENDIENTE', 'PARCIAL'] } },
        { dueDate: { gte: timing.todayUtc, lte: timing.windowLimitUtc } },
      ];
    }
    const [total, debts] = await this.prisma.$transaction([
      this.prisma.customerDebt.count({ where }),
      this.prisma.customerDebt.findMany({
        where,
        include: customerDebtInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: debts.map((debt) => toCustomerDebtResponse(debt, timing)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Bloquea al cliente y valida que el nuevo fiado no supere su limite de
   * credito, considerando todas sus deudas abiertas (cualquier local).
   */
  async lockCustomerForDebt(
    tx: Prisma.TransactionClient,
    customerId: number,
    amount: Prisma.Decimal,
  ): Promise<{ id: number; name: string; documentType: string; documentNumber: string; phone: string | null }> {
    const locked = await lockCustomerRow(tx, customerId);
    if (!locked) throw new NotFoundException('El cliente no existe.');
    const customer = await tx.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: {
        id: true,
        name: true,
        documentType: true,
        documentNumber: true,
        phone: true,
        creditLimit: true,
        isActive: true,
      },
    });
    if (!customer.isActive) {
      throw new BadRequestException(`El cliente "${customer.name}" esta inactivo.`);
    }
    if (customer.creditLimit !== null) {
      const openDebts = await tx.customerDebt.findMany({
        where: { customerId, status: { in: ['PENDIENTE', 'PARCIAL'] } },
        select: { totalAmount: true, paidAmount: true, refundedAmount: true },
      });
      const currentDebt = openDebts.reduce((sum, debt) => sum.plus(debtBalanceOf(debt)), new Prisma.Decimal(0));
      if (currentDebt.plus(amount).greaterThan(customer.creditLimit)) {
        throw new ConflictException(
          `El cliente "${customer.name}" supera su limite de credito (limite S/ ${formatMoney(customer.creditLimit)}, deuda actual S/ ${formatMoney(currentDebt)}, nuevo fiado S/ ${formatMoney(amount)}).`,
        );
      }
    }
    return customer;
  }

  /**
   * Registra la deuda de una venta ya creada (Mostrador o cuenta de mesa) y
   * escribe la auditoria. Debe ejecutarse dentro de la misma transaccion.
   */
  async attachDebtToCheck(
    tx: Prisma.TransactionClient,
    actor: AuthUser,
    meta: RequestMeta,
    params: {
      checkId: number;
      branchId: number;
      sessionId: number;
      tableId: number;
      checkLabel: string | null;
      customerId: number;
      amount: Prisma.Decimal;
      dueDate?: string | null;
      notes?: string | null;
      source: 'mesa' | 'mostrador' | 'reparto';
    },
  ): Promise<{
    debtId: number;
    customer: { id: number; name: string; documentType: string; documentNumber: string };
    status: 'PENDIENTE';
    totalAmount: Prisma.Decimal;
  }> {
    const customer = await this.lockCustomerForDebt(tx, params.customerId, params.amount);
    const settings = await this.debtSettings(tx, params.branchId);
    if (settings.blockNewDebtsWhenOverdue) {
      const timing = await this.debtTiming(tx, params.branchId);
      const overdueDebts = await tx.customerDebt.findMany({
        where: {
          customerId: customer.id,
          status: { in: ['PENDIENTE', 'PARCIAL'] },
          dueDate: { not: null, lt: timing.todayUtc },
        },
        select: { totalAmount: true, paidAmount: true, refundedAmount: true },
      });
      const overdueBalance = overdueDebts.reduce(
        (sum, debt) => sum.plus(debtBalanceOf(debt)),
        new Prisma.Decimal(0),
      );
      if (overdueBalance.greaterThan(0)) {
        throw new ConflictException(
          `El cliente "${customer.name}" tiene deuda vencida (S/ ${formatMoney(overdueBalance)}). Regulariza el pago antes de fiar.`,
        );
      }
    }
    const debt = await tx.customerDebt.create({
      data: {
        branchId: params.branchId,
        customerId: customer.id,
        checkId: params.checkId,
        totalAmount: roundMoney(params.amount),
        paidAmount: new Prisma.Decimal(0),
        status: 'PENDIENTE',
        dueDate: dueDateValue(params.dueDate),
        notes: params.notes ?? null,
        createdById: actor.id,
      },
      select: { id: true },
    });
    await tx.check.update({
      where: { id: params.checkId },
      data: { customerId: customer.id },
    });
    await this.activity.record(
      {
        branchId: params.branchId,
        actorType: 'USER',
        actorId: String(actor.id),
        actorName: actor.name,
        action: 'customer.debt.created',
        entityType: 'CustomerDebt',
        entityId: String(debt.id),
        tableId: params.tableId,
        sessionId: params.sessionId,
        metadata: {
          debtId: debt.id,
          checkId: params.checkId,
          checkLabel: params.checkLabel,
          source: params.source,
          totalAmount: formatMoney(params.amount),
          dueDate: params.dueDate ?? null,
          notes: params.notes ?? null,
          customerId: customer.id,
          customerName: customer.name,
          documentType: customer.documentType,
          documentNumber: customer.documentNumber,
          customerPhone: customer.phone,
        },
        ip: meta.ip,
        deviceInfo: meta.deviceInfo,
      },
      tx,
    );
    return {
      debtId: debt.id,
      customer: {
        id: customer.id,
        name: customer.name,
        documentType: customer.documentType,
        documentNumber: customer.documentNumber,
      },
      status: 'PENDIENTE',
      totalAmount: roundMoney(params.amount),
    };
  }

  /** Fia el saldo pendiente de una cuenta abierta de mesa y la cierra. */
  async fiarCheck(
    checkId: number,
    input: FiadoCheckInput,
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
        throw new ConflictException('La sesion ya esta cerrada.');
      }
      if (check.status === 'PAGADA') {
        throw new ConflictException('La cuenta ya fue pagada.');
      }
      if (check.status === 'ANULADA') {
        throw new ConflictException('La cuenta esta anulada.');
      }
      if (
        check.orderItems.some((item) =>
          (BLOCKING_ITEM_STATUSES as readonly string[]).includes(item.status),
        )
      ) {
        throw new ConflictException(
          'Solo se puede fiar cuando todos los items de la cuenta fueron entregados o anulados.',
        );
      }
      const activeItems = check.orderItems.filter((item) => item.status !== 'ANULADO');
      if (activeItems.length === 0) {
        throw new ConflictException('La cuenta no tiene consumos para fiar.');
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
        throw new ConflictException('La cuenta no tiene saldo pendiente por fiar.');
      }
      const cashRegisterId = await lockOpenCashRegister(tx, actor.branchId);
      if (cashRegisterId === null) {
        throw new ConflictException('No hay una caja abierta. Abre la caja antes de fiar.');
      }

      const now = new Date();
      const debt = await this.attachDebtToCheck(tx, actor, meta, {
        checkId: check.id,
        branchId: actor.branchId,
        sessionId: check.session.id,
        tableId: check.session.tableId,
        checkLabel: check.label,
        customerId: await this.resolveFiadoCustomer(
          tx,
          input.customerId,
          input.newCustomer,
          actor,
          meta,
        ),
        amount: remaining,
        dueDate: input.dueDate ?? null,
        notes: input.notes ?? null,
        source: 'mesa',
      });
      await tx.check.update({
        where: { id: check.id },
        data: {
          status: 'PAGADA',
          total,
          closedAt: now,
        },
      });
      await this.activity.record(
        {
          branchId: actor.branchId,
          actorType: 'USER',
          actorId: String(actor.id),
          actorName: actor.name,
          action: 'check.fiado',
          entityType: 'Check',
          entityId: String(check.id),
          tableId: check.session.tableId,
          sessionId: check.session.id,
          metadata: {
            total: formatMoney(total),
            paidBefore: formatMoney(paidBefore),
            fiadoAmount: formatMoney(remaining),
            debtId: debt.debtId,
            customerId: debt.customer.id,
            customerName: debt.customer.name,
            customerDocumentNumber: debt.customer.documentNumber,
            cashRegisterId,
          },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );
      return tx.check.findUniqueOrThrow({
        where: { id: check.id },
        include: checkInclude,
      });
    });
    return toCheckResponse(result);
  }

  /** Registra un abono parcial o total de una deuda en la caja abierta. */
  async payDebt(
    debtId: number,
    input: PayCustomerDebtInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<CustomerDebtResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await lockCustomerDebtRow(tx, debtId);
      if (!locked) throw new NotFoundException('La deuda no existe.');
      const debt = await tx.customerDebt.findFirst({
        where: { id: debtId, branchId: actor.branchId },
        include: {
          customer: { select: { id: true, name: true } },
          check: {
            select: {
              id: true,
              sessionId: true,
              session: { select: { tableId: true } },
            },
          },
        },
      });
      if (!debt) throw new NotFoundException('La deuda no existe.');
      if (debt.status === 'PAGADA') {
        throw new ConflictException('La deuda ya fue pagada.');
      }
      if (debt.status === 'ANULADA') {
        throw new ConflictException('La deuda esta anulada.');
      }
      const balance = debtBalanceOf(debt);
      if (balance.lessThanOrEqualTo(0)) {
        throw new ConflictException('La deuda no tiene saldo pendiente.');
      }
      const amount = input.amount !== undefined ? roundMoney(dec(input.amount)) : balance;
      if (amount.lessThanOrEqualTo(0)) {
        throw new BadRequestException('El monto del abono debe ser mayor a cero.');
      }
      if (amount.greaterThan(balance)) {
        throw new BadRequestException(
          `El abono (S/ ${formatMoney(amount)}) supera el saldo pendiente (S/ ${formatMoney(balance)}).`,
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
            `El efectivo recibido (S/ ${formatMoney(received)}) no alcanza para el abono (S/ ${formatMoney(amount)}).`,
          );
        }
        cashReceived = received;
        changeAmount = roundMoney(received.minus(amount));
      }
      const cashRegisterId = await lockOpenCashRegister(tx, actor.branchId);
      if (cashRegisterId === null) {
        throw new ConflictException(
          'No hay una caja abierta. Abre la caja antes de registrar abonos.',
        );
      }
      const reference = input.reference ?? null;
      const newPaid = roundMoney(debt.paidAmount.plus(amount));
      const newBalance = roundMoney(debt.totalAmount.minus(newPaid).plus(debt.refundedAmount));
      const newStatus = newBalance.lessThanOrEqualTo(0) ? 'PAGADA' : 'PARCIAL';
      const movement = await tx.cashMovement.create({
        data: {
          branchId: actor.branchId,
          cashRegisterId,
          type: 'INGRESO',
          amount,
          concept: `Abono deuda #${debt.id} - ${debt.customer.name}`.slice(0, 200),
          reason: reference ? `Referencia: ${reference}` : null,
          createdById: actor.id,
        },
      });
      const payment = await tx.payment.create({
        data: {
          branchId: actor.branchId,
          checkId: debt.checkId,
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
      const debtPayment = await tx.customerDebtPayment.create({
        data: {
          debtId: debt.id,
          branchId: actor.branchId,
          cashRegisterId,
          cashMovementId: movement.id,
          paymentId: payment.id,
          amount,
          method: input.method,
          reference,
          createdById: actor.id,
        },
        select: { id: true },
      });
      await tx.customerDebt.update({
        where: { id: debt.id },
        data: { paidAmount: newPaid, status: newStatus },
      });
      await this.activity.record(
        {
          branchId: actor.branchId,
          actorType: 'USER',
          actorId: String(actor.id),
          actorName: actor.name,
          action: 'customer.debt.payment',
          entityType: 'CustomerDebt',
          entityId: String(debt.id),
          tableId: debt.check.session.tableId,
          sessionId: debt.check.sessionId,
          cashRegisterId,
          metadata: {
            debtId: debt.id,
            debtPaymentId: debtPayment.id,
            paymentId: payment.id,
            cashMovementId: movement.id,
            customerId: debt.customer.id,
            customerName: debt.customer.name,
            amount: formatMoney(amount),
            method: input.method,
            reference,
            cashReceived: cashReceived === null ? null : formatMoney(cashReceived),
            changeAmount: changeAmount === null ? null : formatMoney(changeAmount),
            paidTotal: formatMoney(newPaid),
            balance: formatMoney(newBalance),
            status: newStatus,
          },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );
      return tx.customerDebt.findUniqueOrThrow({
        where: { id: debt.id },
        include: customerDebtInclude,
      });
    });
    const timing = await this.debtTiming(this.prisma, actor.branchId);
    return toCustomerDebtResponse(result, timing);
  }

  /**
   * Devuelve productos (parcial o totalmente) de una venta fiada. Ajusta stock,
   * lineas, deuda y venta; si lo devuelto supera el neto abonado reembolsa el
   * excedente en caja por el mismo medio de los abonos (FIFO inverso).
   */
  async returnDebt(
    debtId: number,
    input: ReturnCustomerDebtInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<CustomerDebtResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      const preview = await tx.customerDebt.findFirst({
        where: { id: debtId, branchId: actor.branchId },
        select: { checkId: true },
      });
      if (!preview) throw new NotFoundException('La deuda no existe.');
      const lockedDebt = await lockCustomerDebtRow(tx, debtId);
      if (!lockedDebt) throw new NotFoundException('La deuda no existe.');
      const lockedCheck = await lockCheckRow(tx, preview.checkId);
      if (!lockedCheck) throw new NotFoundException('La venta fiada no existe.');
      const debt = await tx.customerDebt.findFirst({
        where: { id: debtId, branchId: actor.branchId },
        include: {
          customer: { select: { id: true, name: true } },
          check: {
            select: {
              id: true,
              status: true,
              total: true,
              refundedAmount: true,
              sessionId: true,
              session: { select: { tableId: true } },
              orderItems: true,
            },
          },
          payments: {
            orderBy: { id: 'desc' as const },
            select: { id: true, amount: true, method: true, paymentId: true },
          },
        },
      });
      if (!debt) throw new NotFoundException('La deuda no existe.');
      if (debt.status === 'ANULADA') {
        throw new ConflictException('La deuda ya fue anulada.');
      }
      if (debt.check.status !== 'PAGADA') {
        throw new ConflictException('Solo se puede devolver productos de una venta fiada pagada.');
      }
      await assertNoActiveBillingDocument(tx, debt.checkId);
      if (debt.check.total.lessThanOrEqualTo(0)) {
        throw new ConflictException('La venta fiada no tiene importe pendiente por devolver.');
      }

      const itemById = new Map(debt.check.orderItems.map((item) => [item.id, item]));
      const zero = new Prisma.Decimal(0);
      interface PlannedItem {
        item: (typeof debt.check.orderItems)[number];
        quantity: Prisma.Decimal;
        nextQuantity: Prisma.Decimal;
        returnedBase: Prisma.Decimal;
        nextBase: Prisma.Decimal;
        nextLineTotal: Prisma.Decimal;
        nextIgv: Prisma.Decimal;
        nextTaxable: Prisma.Decimal;
        lineRefund: Prisma.Decimal;
      }
      const planned: PlannedItem[] = [];
      let returnedAmount = zero;

      for (const entry of input.items) {
        const item = itemById.get(entry.orderItemId);
        if (!item) {
          throw new BadRequestException(
            `El producto #${entry.orderItemId} no pertenece a esta venta fiada.`,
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
        const nextQuantity = item.quantity.minus(quantity);
        const returnedBase = roundQuantity(item.factor.times(quantity));
        const nextBaseRaw = roundQuantity(item.baseQuantity.minus(returnedBase));
        const nextBase = nextBaseRaw.lessThan(0) ? zero : nextBaseRaw;
        const nextLineTotal = nextQuantity.isZero()
          ? zero
          : roundMoney(item.lineTotal.times(nextQuantity).div(item.quantity));
        const lineRefund = roundMoney(item.lineTotal.minus(nextLineTotal));
        const nextIgv = nextQuantity.isZero()
          ? zero
          : roundMoney(item.igvAmount.times(nextQuantity).div(item.quantity));
        const nextTaxableRaw = roundMoney(nextLineTotal.minus(nextIgv));
        const nextTaxable = nextTaxableRaw.lessThan(0) ? zero : nextTaxableRaw;
        planned.push({
          item,
          quantity,
          nextQuantity,
          returnedBase,
          nextBase,
          nextLineTotal,
          nextIgv,
          nextTaxable,
          lineRefund,
        });
        returnedAmount = returnedAmount.plus(lineRefund);
      }
      returnedAmount = roundMoney(returnedAmount);
      if (returnedAmount.lessThanOrEqualTo(0)) {
        throw new BadRequestException('La devolucion no tiene importe a devolver.');
      }
      if (returnedAmount.greaterThan(debt.totalAmount)) {
        throw new ConflictException(
          `La devolucion (S/ ${formatMoney(returnedAmount)}) supera el saldo fiado pendiente (S/ ${formatMoney(debt.totalAmount)}).`,
        );
      }

      const newDebtTotal = roundMoney(debt.totalAmount.minus(returnedAmount));
      const oldNetPaid = debtNetPaidOf(debt);
      const excessRaw = oldNetPaid.minus(newDebtTotal);
      const excess = excessRaw.greaterThan(0) ? roundMoney(excessRaw) : zero;

      let cashRegisterId: number | null = null;
      const refundPlan: Array<{ paymentId: number; amount: Prisma.Decimal; method: string }> = [];
      if (excess.greaterThan(0)) {
        cashRegisterId = await lockOpenCashRegister(tx, actor.branchId);
        if (cashRegisterId === null) {
          throw new ConflictException(
            'No hay una caja abierta para reembolsar el excedente de la devolucion.',
          );
        }
        const paymentIds = debt.payments
          .map((payment) => payment.paymentId)
          .filter((id): id is number => id !== null);
        const existingRefunds = paymentIds.length
          ? await tx.paymentRefund.groupBy({
              by: ['paymentId'],
              where: { paymentId: { in: paymentIds } },
              _sum: { amount: true },
            })
          : [];
        const refundedByPayment = new Map<number, Prisma.Decimal>(
          existingRefunds.map((row) => [row.paymentId, roundMoney(row._sum.amount ?? zero)]),
        );
        let remainingExcess = excess;
        for (const payment of debt.payments) {
          if (remainingExcess.lessThanOrEqualTo(0)) break;
          if (payment.paymentId === null) continue;
          const alreadyRefunded = refundedByPayment.get(payment.paymentId) ?? zero;
          const refundable = roundMoney(payment.amount.minus(alreadyRefunded));
          if (refundable.lessThanOrEqualTo(0)) continue;
          const amount = refundable.greaterThan(remainingExcess) ? remainingExcess : refundable;
          refundPlan.push({ paymentId: payment.paymentId, amount, method: payment.method });
          remainingExcess = roundMoney(remainingExcess.minus(amount));
        }
        if (remainingExcess.greaterThan(0)) {
          throw new ConflictException(
            'Los abonos registrados no alcanzan para reembolsar el excedente de la devolucion.',
          );
        }
      }

      const productIds = Array.from(new Set(planned.map((entry) => entry.item.productId)));
      await lockStockProducts(tx, actor.branchId, productIds);
      const now = new Date();
      const returnedMetadata: Array<Record<string, unknown>> = [];
      const plannedById = new Map(planned.map((entry) => [entry.item.id, entry]));
      let remainingSaleTotal = zero;
      for (const item of debt.check.orderItems) {
        if (item.status === 'ANULADO') continue;
        const plannedItem = plannedById.get(item.id);
        if (plannedItem) {
          remainingSaleTotal = remainingSaleTotal.plus(plannedItem.nextLineTotal);
        } else {
          remainingSaleTotal = remainingSaleTotal.plus(item.lineTotal);
        }
      }
      remainingSaleTotal = roundMoney(remainingSaleTotal);
      for (const entry of planned) {
        const { item } = entry;
        await tx.orderItem.update({
          where: { id: item.id },
          data: {
            quantity: entry.nextQuantity,
            baseQuantity: entry.nextBase,
            lineTotal: entry.nextLineTotal,
            taxableBase: entry.nextTaxable,
            igvAmount: entry.nextIgv,
            ...(entry.nextQuantity.isZero()
              ? {
                  status: 'ANULADO' as const,
                  cancelledById: actor.id,
                  cancelledAt: now,
                  cancelReason: input.reason,
                }
              : {}),
          },
        });
        if (entry.returnedBase.greaterThan(0)) {
          await tx.stockLevel.upsert({
            where: {
              productId_branchId: { productId: item.productId, branchId: actor.branchId },
            },
            update: { quantity: { increment: entry.returnedBase } },
            create: {
              productId: item.productId,
              branchId: actor.branchId,
              quantity: entry.returnedBase,
              minStock: zero,
            },
          });
          await tx.inventoryMovement.create({
            data: {
              branchId: actor.branchId,
              productId: item.productId,
              type: 'REVERSA',
              quantity: entry.returnedBase,
              reason: `Devolucion fiado #${debt.id}: ${input.reason}`,
              orderItemId: item.id,
              createdById: actor.id,
            },
          });
        }
        returnedMetadata.push({
          orderItemId: item.id,
          productId: item.productId,
          quantity: Number(entry.quantity),
          baseQuantity: formatQuantity(entry.returnedBase),
          amount: formatMoney(entry.lineRefund),
          remainingQuantity: Number(entry.nextQuantity),
          remainingLineTotal: formatMoney(entry.nextLineTotal),
          fullyReturned: entry.nextQuantity.isZero(),
        });
      }

      const newRefunded = roundMoney(debt.refundedAmount.plus(excess));
      const netPaidAfter = roundMoney(debt.paidAmount.minus(newRefunded));
      const newBalance = roundMoney(newDebtTotal.minus(netPaidAfter));
      const newStatus = newDebtTotal.isZero()
        ? ('ANULADA' as const)
        : newBalance.lessThanOrEqualTo(0)
          ? ('PAGADA' as const)
          : netPaidAfter.greaterThan(0)
            ? ('PARCIAL' as const)
            : ('PENDIENTE' as const);

      const refundResults: Array<Record<string, unknown>> = [];
      for (const tranche of refundPlan) {
        const movement = await tx.cashMovement.create({
          data: {
            branchId: actor.branchId,
            cashRegisterId: cashRegisterId as number,
            type: 'EGRESO',
            amount: tranche.amount,
            concept: `Reembolso devolucion fiado #${debt.id} - ${debt.customer.name}`.slice(0, 200),
            reason: input.reason,
            createdById: actor.id,
          },
          select: { id: true },
        });
        const refund = await tx.paymentRefund.create({
          data: {
            branchId: actor.branchId,
            checkId: debt.checkId,
            paymentId: tranche.paymentId,
            cashRegisterId: cashRegisterId as number,
            cashMovementId: movement.id,
            amount: tranche.amount,
            reason: input.reason,
            createdById: actor.id,
          },
          select: { id: true },
        });
        refundResults.push({
          paymentRefundId: refund.id,
          paymentId: tranche.paymentId,
          method: tranche.method,
          amount: formatMoney(tranche.amount),
          cashMovementId: movement.id,
        });
      }

      await tx.customerDebt.update({
        where: { id: debt.id },
        data: {
          totalAmount: newDebtTotal,
          refundedAmount: newRefunded,
          status: newStatus,
        },
      });
      const newCheckRefunded = roundMoney(debt.check.refundedAmount.plus(returnedAmount));
      await tx.check.update({
        where: { id: debt.checkId },
        data: {
          total: remainingSaleTotal,
          refundedAmount: newCheckRefunded,
          ...(remainingSaleTotal.lessThanOrEqualTo(0) ? { status: 'ANULADA' as const } : {}),
        },
      });
      await this.activity.record(
        {
          branchId: actor.branchId,
          actorType: 'USER',
          actorId: String(actor.id),
          actorName: actor.name,
          action: 'customer.debt.returned',
          entityType: 'CustomerDebt',
          entityId: String(debt.id),
          tableId: debt.check.session.tableId,
          sessionId: debt.check.sessionId,
          cashRegisterId,
          metadata: {
            reason: input.reason,
            debtId: debt.id,
            checkId: debt.checkId,
            customerId: debt.customer.id,
            customerName: debt.customer.name,
            returnedAmount: formatMoney(returnedAmount),
            previousTotal: formatMoney(debt.totalAmount),
            newTotal: formatMoney(newDebtTotal),
            previousRefunded: formatMoney(debt.refundedAmount),
            newRefunded: formatMoney(newRefunded),
            paidAmount: formatMoney(debt.paidAmount),
            balance: formatMoney(newBalance.lessThan(0) ? zero : newBalance),
            status: newStatus,
            previousCheckRefunded: formatMoney(debt.check.refundedAmount),
            newCheckRefunded: formatMoney(newCheckRefunded),
            remainingSaleTotal: formatMoney(remainingSaleTotal),
            fullyReturned: remainingSaleTotal.lessThanOrEqualTo(0),
            excessRefunded: formatMoney(excess),
            cashRegisterId,
            refunds: refundResults,
            items: returnedMetadata,
          },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );
      return tx.customerDebt.findUniqueOrThrow({
        where: { id: debt.id },
        include: customerDebtInclude,
      });
    });
    const timing = await this.debtTiming(this.prisma, actor.branchId);
    return toCustomerDebtResponse(result, timing);
  }

  /**
   * Fia una cuenta compartida repartiendola en subcuentas por comensal/cliente.
   * Requiere reparto exacto de todos los consumos y cuenta sin pagos previos.
   */
  async fiarSplitCheck(
    checkId: number,
    input: FiadoSplitInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<SplitFiadoResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      const preview = await tx.check.findFirst({
        where: { id: checkId, session: { branchId: actor.branchId } },
        select: { sessionId: true },
      });
      if (!preview) throw new NotFoundException('La cuenta no existe.');
      await lockSessionRow(tx, preview.sessionId);
      const locked = await lockCheckRow(tx, checkId);
      if (!locked) throw new NotFoundException('La cuenta no existe.');
      const check = await tx.check.findFirst({
        where: { id: checkId, session: { branchId: actor.branchId } },
        include: {
          orderItems: true,
          payments: { select: { id: true } },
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
        throw new ConflictException('La sesion ya esta cerrada.');
      }
      if (check.status === 'PAGADA') {
        throw new ConflictException('La cuenta ya fue pagada.');
      }
      if (check.status === 'ANULADA') {
        throw new ConflictException('La cuenta esta anulada.');
      }
      if (check.payments.length > 0) {
        throw new ConflictException(
          'La cuenta ya tiene pagos registrados; no se puede repartir por comensal.',
        );
      }
      if (
        check.orderItems.some((item) =>
          (BLOCKING_ITEM_STATUSES as readonly string[]).includes(item.status),
        )
      ) {
        throw new ConflictException(
          'Solo se puede fiar cuando todos los items de la cuenta fueron entregados o anulados.',
        );
      }
      const activeItems = check.orderItems.filter((item) => item.status !== 'ANULADO');
      if (activeItems.length === 0) {
        throw new ConflictException('La cuenta no tiene consumos para fiar.');
      }
      const zero = new Prisma.Decimal(0);
      const itemById = new Map(activeItems.map((item) => [item.id, item]));
      const assignedQty = new Map<number, Prisma.Decimal>();
      const occurrenceCount = new Map<number, number>();
      for (const entry of input.entries) {
        for (const line of entry.items) {
          const item = itemById.get(line.orderItemId);
          if (!item) {
            throw new BadRequestException(
              `El producto #${line.orderItemId} no es un consumo activo de la cuenta.`,
            );
          }
          const qty = roundQuantity(dec(line.quantity));
          if (qty.lessThanOrEqualTo(0)) {
            throw new BadRequestException('Las cantidades del reparto deben ser mayores a cero.');
          }
          assignedQty.set(item.id, roundQuantity((assignedQty.get(item.id) ?? zero).plus(qty)));
          occurrenceCount.set(item.id, (occurrenceCount.get(item.id) ?? 0) + 1);
        }
        if (entry.guestId !== undefined) {
          const guest = await tx.guest.findFirst({
            where: { id: entry.guestId, sessionId: check.sessionId },
            select: { id: true },
          });
          if (!guest) {
            throw new BadRequestException('El comensal indicado no pertenece a la sesion.');
          }
        }
      }
      for (const item of activeItems) {
        const assigned = assignedQty.get(item.id) ?? zero;
        if (!assigned.equals(roundQuantity(item.quantity))) {
          throw new BadRequestException(
            'El reparto debe cubrir exactamente todos los consumos de la cuenta.',
          );
        }
        if ((occurrenceCount.get(item.id) ?? 0) > 1 && item.discountType !== null) {
          throw new ConflictException(
            'No se puede repartir parcialmente una linea con descuento. Asigna la linea completa a un solo comensal.',
          );
        }
      }
      if (
        activeItems.some(
          (item) =>
            (occurrenceCount.get(item.id) ?? 0) > 1 && item.discountAmount.greaterThan(0),
        )
      ) {
        throw new ConflictException(
          'No se puede repartir parcialmente una linea con descuento. Asigna la linea completa a un solo comensal.',
        );
      }
      const cashRegisterId = await lockOpenCashRegister(tx, actor.branchId);
      if (cashRegisterId === null) {
        throw new ConflictException('No hay una caja abierta. Abre la caja antes de fiar.');
      }

      const now = new Date();
      const remainingQty = new Map<number, Prisma.Decimal>(
        activeItems.map((item) => [item.id, item.quantity]),
      );
      const remainingLineTotal = new Map<number, Prisma.Decimal>(
        activeItems.map((item) => [item.id, item.lineTotal]),
      );
      const remainingTaxable = new Map<number, Prisma.Decimal>(
        activeItems.map((item) => [item.id, item.taxableBase]),
      );
      const remainingIgv = new Map<number, Prisma.Decimal>(
        activeItems.map((item) => [item.id, item.igvAmount]),
      );
      const remainingAccountDiscount = new Map<number, Prisma.Decimal>(
        activeItems.map((item) => [item.id, item.accountDiscountAmount]),
      );
      const remainingOccurrences = new Map<number, number>(occurrenceCount);
      const createdCheckIds: number[] = [];
      const entriesMetadata: Array<Record<string, unknown>> = [];

      for (let index = 0; index < input.entries.length; index += 1) {
        const entry = input.entries[index];
        if (!entry) continue;
        interface PlannedSplitLine {
          item: (typeof activeItems)[number];
          quantity: Prisma.Decimal;
          baseQuantity: Prisma.Decimal;
          lineTotal: Prisma.Decimal;
          taxableBase: Prisma.Decimal;
          igvAmount: Prisma.Decimal;
          accountDiscountAmount: Prisma.Decimal;
          fullRemaining: boolean;
        }
        const lines: PlannedSplitLine[] = [];
        let entryTotal = zero;
        for (const line of entry.items) {
          const item = itemById.get(line.orderItemId);
          if (!item) continue;
          const currentQty = remainingQty.get(item.id) ?? zero;
          const currentLine = remainingLineTotal.get(item.id) ?? zero;
          const currentTaxable = remainingTaxable.get(item.id) ?? zero;
          const currentIgv = remainingIgv.get(item.id) ?? zero;
          const currentAccountDiscount = remainingAccountDiscount.get(item.id) ?? zero;
          const occurrencesLeft = remainingOccurrences.get(item.id) ?? 1;
          const qty = roundQuantity(dec(line.quantity));
          if (occurrencesLeft <= 1 || qty.equals(currentQty)) {
            lines.push({
              item,
              quantity: currentQty,
              baseQuantity: roundQuantity(item.factor.times(currentQty)),
              lineTotal: currentLine,
              taxableBase: currentTaxable,
              igvAmount: currentIgv,
              accountDiscountAmount: currentAccountDiscount,
              fullRemaining: true,
            });
            entryTotal = entryTotal.plus(currentLine);
            remainingQty.set(item.id, zero);
            remainingLineTotal.set(item.id, zero);
            remainingTaxable.set(item.id, zero);
            remainingIgv.set(item.id, zero);
            remainingAccountDiscount.set(item.id, zero);
          } else {
            const baseQty = roundQuantity(item.factor.times(qty));
            const movedLine = roundMoney(currentLine.times(qty).div(currentQty));
            const movedTaxable = roundMoney(currentTaxable.times(qty).div(currentQty));
            const movedIgv = roundMoney(currentIgv.times(qty).div(currentQty));
            const movedAccountDiscount = roundMoney(
              currentAccountDiscount.times(qty).div(currentQty),
            );
            lines.push({
              item,
              quantity: qty,
              baseQuantity: baseQty,
              lineTotal: movedLine,
              taxableBase: movedTaxable,
              igvAmount: movedIgv,
              accountDiscountAmount: movedAccountDiscount,
              fullRemaining: false,
            });
            entryTotal = entryTotal.plus(movedLine);
            remainingQty.set(item.id, roundQuantity(currentQty.minus(qty)));
            remainingLineTotal.set(item.id, roundMoney(currentLine.minus(movedLine)));
            remainingTaxable.set(item.id, roundMoney(currentTaxable.minus(movedTaxable)));
            remainingIgv.set(item.id, roundMoney(currentIgv.minus(movedIgv)));
            remainingAccountDiscount.set(
              item.id,
              roundMoney(currentAccountDiscount.minus(movedAccountDiscount)),
            );
          }
          remainingOccurrences.set(item.id, occurrencesLeft - 1);
        }
        entryTotal = roundMoney(entryTotal);
        if (entryTotal.lessThanOrEqualTo(0)) {
          throw new BadRequestException('Cada comensal debe tener consumos con importe.');
        }
        const customerId = await this.resolveFiadoCustomer(
          tx,
          entry.customerId,
          entry.newCustomer,
          actor,
          meta,
        );
        const child = await tx.check.create({
          data: {
            sessionId: check.sessionId,
            parentCheckId: check.id,
            guestId: entry.guestId ?? null,
            label: `${check.label ?? `Cuenta #${check.id}`} - Reparto ${index + 1}`.slice(0, 80),
            status: 'ABIERTA',
            total: entryTotal,
            closedAt: now,
          },
          select: { id: true },
        });
        for (const splitLine of lines) {
          const { item } = splitLine;
          if (splitLine.fullRemaining) {
            const fresh = await tx.orderItem.findUniqueOrThrow({
              where: { id: item.id },
              select: { checkId: true },
            });
            if (fresh.checkId === check.id) {
              await tx.orderItem.update({
                where: { id: item.id },
                data: { checkId: child.id },
              });
            } else {
              throw new ConflictException(
                'La cuenta cambio durante el reparto. Intenta de nuevo.',
              );
            }
            continue;
          }
          const source = await tx.orderItem.findUniqueOrThrow({ where: { id: item.id } });
          const nextQuantity = roundQuantity(source.quantity.minus(splitLine.quantity));
          const nextLineTotal = roundMoney(source.lineTotal.minus(splitLine.lineTotal));
          const nextTaxable = roundMoney(source.taxableBase.minus(splitLine.taxableBase));
          const nextIgv = roundMoney(source.igvAmount.minus(splitLine.igvAmount));
          const nextAccountDiscount = roundMoney(
            source.accountDiscountAmount.minus(splitLine.accountDiscountAmount),
          );
          await tx.orderItem.update({
            where: { id: item.id },
            data: {
              quantity: nextQuantity,
              baseQuantity: roundQuantity(source.baseQuantity.minus(splitLine.baseQuantity)),
              lineTotal: nextLineTotal,
              taxableBase: nextTaxable,
              igvAmount: nextIgv,
              accountDiscountAmount: nextAccountDiscount,
            },
          });
          await tx.orderItem.create({
            data: {
              sessionId: source.sessionId,
              checkId: child.id,
              productId: source.productId,
              presentationId: source.presentationId,
              presentationName: source.presentationName,
              factor: source.factor,
              baseQuantity: splitLine.baseQuantity,
              quantity: splitLine.quantity,
              unitPrice: source.unitPrice,
              saleChannel: source.saleChannel,
              discountType: source.discountType,
              discountValue: source.discountValue,
              discountQuantity: source.discountQuantity,
              discountAmount: zero,
              accountDiscountAmount: splitLine.accountDiscountAmount,
              discountReason: source.discountReason,
              taxAffectation: source.taxAffectation,
              taxRate: source.taxRate,
              priceIncludesIgv: source.priceIncludesIgv,
              taxableBase: splitLine.taxableBase,
              igvAmount: splitLine.igvAmount,
              lineTotal: splitLine.lineTotal,
              selectedOptions:
                source.selectedOptions === null
                  ? Prisma.JsonNull
                  : (source.selectedOptions as Prisma.InputJsonValue),
              notes: source.notes,
              status: source.status,
              createdByGuestId: source.createdByGuestId,
              createdByUserId: source.createdByUserId,
              confirmedById: source.confirmedById,
              confirmedAt: source.confirmedAt,
              acceptedById: source.acceptedById,
              acceptedAt: source.acceptedAt,
              preparedById: source.preparedById,
              preparedAt: source.preparedAt,
              readyAt: source.readyAt,
              deliveredById: source.deliveredById,
              deliveredAt: source.deliveredAt,
              cancelledById: source.cancelledById,
              cancelledAt: source.cancelledAt,
              cancelReason: source.cancelReason,
              escalatedAt: source.escalatedAt,
              stockDeductedAt: source.stockDeductedAt,
              splitFromId: source.id,
              createdAt: source.createdAt,
            },
          });
        }
        const debt = await this.attachDebtToCheck(tx, actor, meta, {
          checkId: child.id,
          branchId: actor.branchId,
          sessionId: check.sessionId,
          tableId: check.session.tableId,
          checkLabel: check.label,
          customerId,
          amount: entryTotal,
          dueDate: entry.dueDate ?? null,
          notes: entry.notes ?? null,
          source: 'reparto',
        });
        const childLabel = `${check.label ?? `Cuenta #${check.id}`} - ${debt.customer.name}`.slice(
          0,
          80,
        );
        await tx.check.update({
          where: { id: child.id },
          data: { label: childLabel, status: 'PAGADA', closedAt: now, total: entryTotal },
        });
        createdCheckIds.push(child.id);
        entriesMetadata.push({
          checkId: child.id,
          debtId: debt.debtId,
          customerId: debt.customer.id,
          customerName: debt.customer.name,
          customerDocumentNumber: debt.customer.documentNumber,
          guestId: entry.guestId ?? null,
          dueDate: entry.dueDate ?? null,
          total: formatMoney(entryTotal),
        });
      }

      await tx.check.update({
        where: { id: check.id },
        data: { status: 'PAGADA', total: zero, closedAt: now },
      });

      let sessionClosed = false;
      const remainingOpen = await tx.check.count({
        where: { sessionId: check.sessionId, status: 'ABIERTA', id: { not: check.id } },
      });
      if (remainingOpen === 0) {
        sessionClosed = true;
        await tx.tableSession.update({
          where: { id: check.sessionId },
          data: {
            closedAt: now,
            closedById: actor.id,
            closeReason: 'Fiado repartido por comensal',
          },
        });
        await tx.table.update({
          where: { id: check.session.tableId },
          data: { status: check.session.table.isActive ? 'LIBRE' : 'INACTIVA' },
        });
        await this.activity.record(
          {
            branchId: actor.branchId,
            actorType: 'USER',
            actorId: String(actor.id),
            actorName: actor.name,
            action: 'table.session.closed',
            entityType: 'TableSession',
            entityId: String(check.sessionId),
            tableId: check.session.tableId,
            sessionId: check.sessionId,
            metadata: {
              tableId: check.session.tableId,
              tableNumber: check.session.table.number,
              reason: 'Fiado repartido por comensal',
              parentCheckId: check.id,
              childCheckIds: createdCheckIds,
            },
            ip: meta.ip,
            deviceInfo: meta.deviceInfo,
          },
          tx,
        );
        const payload: TableSessionEvent = {
          branchId: actor.branchId,
          sessionId: check.sessionId,
          tableId: check.session.tableId,
          tableNumber: check.session.table.number,
          closedById: actor.id,
          occurredAt: now.toISOString(),
        };
        await this.outbox.enqueueInTx(tx, DOMAIN_EVENTS.TABLE_SESSION_CLOSED, payload);
      }

      await this.activity.record(
        {
          branchId: actor.branchId,
          actorType: 'USER',
          actorId: String(actor.id),
          actorName: actor.name,
          action: 'check.fiado_split',
          entityType: 'Check',
          entityId: String(check.id),
          tableId: check.session.tableId,
          sessionId: check.sessionId,
          metadata: {
            parentCheckId: check.id,
            checkLabel: check.label,
            total: formatMoney(check.total),
            cashRegisterId,
            sessionClosed,
            entries: entriesMetadata,
          },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );

      const parent = await tx.check.findUniqueOrThrow({
        where: { id: check.id },
        include: checkInclude,
      });
      const children = await tx.check.findMany({
        where: { id: { in: createdCheckIds } },
        include: checkInclude,
        orderBy: { id: 'asc' },
      });
      return { parent, children };
    });
    return {
      parent: toCheckResponse(result.parent),
      checks: result.children.map(toCheckResponse),
    };
  }

  /**
   * Resuelve el cliente de un fiado de mesa: usa el cliente existente o crea
   * uno nuevo con los datos minimos si el documento no estaba registrado.
   */
  private async resolveFiadoCustomer(
    tx: Prisma.TransactionClient,
    customerId: number | undefined,
    newCustomer:
      | {
          documentType: DocumentType;
          documentNumber: string;
          name: string;
          phone?: string | null;
        }
      | undefined,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<number> {
    if (customerId !== undefined) return customerId;
    if (!newCustomer) {
      throw new BadRequestException('Indica el cliente del fiado.');
    }
    const documentType = newCustomer.documentType;
    const documentNumber = newCustomer.documentNumber.trim().toUpperCase();
    validateDocument(documentType, documentNumber);
    await lockCatalogName(tx, 'customer-doc', `${documentType}:${documentNumber}`);
    const existing = await tx.customer.findUnique({
      where: {
        documentType_documentNumber: { documentType, documentNumber },
      },
      select: { id: true, isActive: true },
    });
    if (existing) {
      if (!existing.isActive) {
        throw new BadRequestException('El cliente con ese documento esta inactivo.');
      }
      return existing.id;
    }
    const created = await tx.customer.create({
      data: {
        documentType,
        documentNumber,
        name: newCustomer.name.trim(),
        phone: newCustomer.phone ?? null,
        isActive: true,
      },
      select: { id: true },
    });
    await this.activity.record(
      this.customerActivity(actor, meta, 'customer.created', created.id, {
        documentType,
        documentNumber,
        name: newCustomer.name.trim(),
        phone: newCustomer.phone ?? null,
        source: 'fiado_mesa',
      }),
      tx,
    );
    return created.id;
  }

  private customerActivity(
    actor: AuthUser,
    meta: RequestMeta,
    action: string,
    customerId: number,
    metadata: Record<string, unknown>,
  ): ActivityRecordInput {
    return {
      branchId: actor.branchId,
      actorType: 'USER',
      actorId: String(actor.id),
      actorName: actor.name,
      action,
      entityType: 'Customer',
      entityId: String(customerId),
      metadata,
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    };
  }
}
