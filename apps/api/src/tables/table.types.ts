import { Prisma } from '@prisma/client';
import type {
  AccountMode,
  CheckStatus,
  PaymentMethod,
  TableStatus,
} from '@vintia/shared';
import { formatMoney, roundMoney } from '../common/money';
import {
  orderItemInclude,
  toOrderItemResponse,
  type OrderItemResponse,
} from '../orders/order.types';

/** Relaciones que se cargan al devolver una cuenta (`Check`). */
export const checkInclude = {
  guest: { select: { id: true, alias: true } },
  payments: {
    select: {
      id: true,
      method: true,
      amount: true,
      reference: true,
      createdAt: true,
      createdById: true,
    },
    orderBy: { id: 'asc' },
  },
  orderItems: { select: { status: true } },
} satisfies Prisma.CheckInclude;

export type CheckWithRelations = Prisma.CheckGetPayload<{ include: typeof checkInclude }>;

export interface PaymentSummaryResponse {
  id: number;
  method: PaymentMethod;
  amount: string;
  reference: string | null;
  createdAt: Date;
  createdById: number;
}

export interface CheckResponse {
  id: number;
  sessionId: number;
  guestId: number | null;
  guest: { id: number; alias: string } | null;
  customerId: number | null;
  label: string | null;
  status: CheckStatus;
  total: string;
  paidAmount: string;
  remaining: string;
  itemCount: number;
  payments: PaymentSummaryResponse[];
  createdAt: Date;
  updatedAt: Date;
  closedAt: Date | null;
}

export function toCheckResponse(check: CheckWithRelations): CheckResponse {
  const paid = roundMoney(
    check.payments.reduce(
      (acc, payment) => acc.plus(payment.amount),
      new Prisma.Decimal(0),
    ),
  );
  const diff = check.total.minus(paid);
  const remaining =
    check.status === 'ABIERTA' && diff.greaterThan(0)
      ? roundMoney(diff)
      : new Prisma.Decimal(0);
  const itemCount = check.orderItems.filter((item) => item.status !== 'ANULADO').length;
  return {
    id: check.id,
    sessionId: check.sessionId,
    guestId: check.guestId,
    guest: check.guest,
    customerId: check.customerId,
    label: check.label,
    status: check.status,
    total: formatMoney(check.total),
    paidAmount: formatMoney(paid),
    remaining: formatMoney(remaining),
    itemCount,
    payments: check.payments.map((payment) => ({
      id: payment.id,
      method: payment.method,
      amount: formatMoney(payment.amount),
      reference: payment.reference,
      createdAt: payment.createdAt,
      createdById: payment.createdById,
    })),
    createdAt: check.createdAt,
    updatedAt: check.updatedAt,
    closedAt: check.closedAt,
  };
}

/** Relaciones que se cargan al devolver una sesión de mesa completa. */
export const sessionInclude = {
  table: {
    select: {
      id: true,
      branchId: true,
      number: true,
      name: true,
      zone: true,
      capacity: true,
      status: true,
      isActive: true,
    },
  },
  openedBy: { select: { id: true, name: true } },
  closedBy: { select: { id: true, name: true } },
  guests: { orderBy: { id: 'asc' } },
  checks: { include: checkInclude, orderBy: { id: 'asc' } },
  orderItems: {
    include: orderItemInclude,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.TableSessionInclude;

export type SessionWithRelations = Prisma.TableSessionGetPayload<{
  include: typeof sessionInclude;
}>;

export interface SessionGuestResponse {
  id: number;
  alias: string;
  deviceId: string;
  ageConfirmedAt: Date | null;
  createdAt: Date;
  lastSeenAt: Date;
}

export interface SessionResponse {
  id: number;
  branchId: number;
  tableId: number;
  table: {
    id: number;
    branchId: number;
    number: string;
    name: string | null;
    zone: string | null;
    capacity: number | null;
    status: TableStatus;
    isActive: boolean;
  };
  pin: string;
  accountMode: AccountMode;
  ageConfirmedAt: Date | null;
  openedById: number;
  openedBy: { id: number; name: string };
  openedAt: Date;
  closedById: number | null;
  closedBy: { id: number; name: string } | null;
  closedAt: Date | null;
  closeReason: string | null;
  guests: SessionGuestResponse[];
  checks: CheckResponse[];
  orderItems: OrderItemResponse[];
}

export function toSessionResponse(session: SessionWithRelations): SessionResponse {
  return {
    id: session.id,
    branchId: session.branchId,
    tableId: session.tableId,
    table: session.table,
    pin: session.pin,
    accountMode: session.accountMode,
    ageConfirmedAt: session.ageConfirmedAt,
    openedById: session.openedById,
    openedBy: session.openedBy,
    openedAt: session.openedAt,
    closedById: session.closedById,
    closedBy: session.closedBy,
    closedAt: session.closedAt,
    closeReason: session.closeReason,
    guests: session.guests.map((guest) => ({
      id: guest.id,
      alias: guest.alias,
      deviceId: guest.deviceId,
      ageConfirmedAt: guest.ageConfirmedAt,
      createdAt: guest.createdAt,
      lastSeenAt: guest.lastSeenAt,
    })),
    checks: session.checks.map(toCheckResponse),
    orderItems: session.orderItems.map(toOrderItemResponse),
  };
}
