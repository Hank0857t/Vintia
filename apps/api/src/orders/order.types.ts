import { Prisma } from '@prisma/client';
import type { AreaRef, OrderItemStatus } from '@vintia/shared';
import { formatMoney, formatRate } from '../common/money';

/** Relaciones que se cargan siempre al devolver un ítem de pedido. */
export const orderItemInclude = {
  product: {
    select: {
      id: true,
      name: true,
      sku: true,
      unit: true,
      area: { select: { id: true, name: true, color: true } },
      isActive: true,
    },
  },
  createdByGuest: { select: { id: true, alias: true } },
  createdByUser: { select: { id: true, name: true } },
  confirmedBy: { select: { id: true, name: true } },
  acceptedBy: { select: { id: true, name: true } },
  preparedBy: { select: { id: true, name: true } },
  deliveredBy: { select: { id: true, name: true } },
  cancelledBy: { select: { id: true, name: true } },
  session: {
    select: {
      branchId: true,
      closedAt: true,
      tableId: true,
      table: { select: { id: true, number: true, name: true } },
    },
  },
  check: { select: { status: true } },
} satisfies Prisma.OrderItemInclude;

export type OrderItemWithRelations = Prisma.OrderItemGetPayload<{
  include: typeof orderItemInclude;
}>;

export interface OrderItemResponse {
  id: number;
  sessionId: number;
  checkId: number;
  table: { id: number; number: string; name: string | null };
  product: {
    id: number;
    name: string;
    sku: string | null;
    unit: string;
    area: AreaRef;
    isActive: boolean;
  };
  quantity: number;
  unitPrice: string;
  taxRate: string;
  priceIncludesIgv: boolean;
  taxableBase: string;
  igvAmount: string;
  lineTotal: string;
  notes: string | null;
  status: OrderItemStatus;
  createdByGuestId: number | null;
  createdByGuest: { id: number; alias: string } | null;
  createdByUserId: number | null;
  createdByUser: { id: number; name: string } | null;
  confirmedById: number | null;
  confirmedBy: { id: number; name: string } | null;
  confirmedAt: Date | null;
  acceptedById: number | null;
  acceptedBy: { id: number; name: string } | null;
  acceptedAt: Date | null;
  preparedById: number | null;
  preparedBy: { id: number; name: string } | null;
  preparedAt: Date | null;
  readyAt: Date | null;
  deliveredById: number | null;
  deliveredBy: { id: number; name: string } | null;
  deliveredAt: Date | null;
  cancelledById: number | null;
  cancelledBy: { id: number; name: string } | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  stockDeductedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export function toOrderItemResponse(item: OrderItemWithRelations): OrderItemResponse {
  return {
    id: item.id,
    sessionId: item.sessionId,
    checkId: item.checkId,
    table: item.session.table,
    product: item.product,
    quantity: item.quantity,
    unitPrice: formatMoney(item.unitPrice),
    taxRate: formatRate(item.taxRate),
    priceIncludesIgv: item.priceIncludesIgv,
    taxableBase: formatMoney(item.taxableBase),
    igvAmount: formatMoney(item.igvAmount),
    lineTotal: formatMoney(item.lineTotal),
    notes: item.notes,
    status: item.status,
    createdByGuestId: item.createdByGuestId,
    createdByGuest: item.createdByGuest,
    createdByUserId: item.createdByUserId,
    createdByUser: item.createdByUser,
    confirmedById: item.confirmedById,
    confirmedBy: item.confirmedBy,
    confirmedAt: item.confirmedAt,
    acceptedById: item.acceptedById,
    acceptedBy: item.acceptedBy,
    acceptedAt: item.acceptedAt,
    preparedById: item.preparedById,
    preparedBy: item.preparedBy,
    preparedAt: item.preparedAt,
    readyAt: item.readyAt,
    deliveredById: item.deliveredById,
    deliveredBy: item.deliveredBy,
    deliveredAt: item.deliveredAt,
    cancelledById: item.cancelledById,
    cancelledBy: item.cancelledBy,
    cancelledAt: item.cancelledAt,
    cancelReason: item.cancelReason,
    stockDeductedAt: item.stockDeductedAt,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}
