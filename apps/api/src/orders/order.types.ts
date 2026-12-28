import { Prisma } from '@prisma/client';
import type { AreaRef, OrderItemStatus, SaleChannel, TaxAffectation } from '@vintia/shared';
import { formatMoney, formatQuantity, formatRate } from '../common/money';

/** Relaciones que se cargan siempre al devolver un ítem de pedido. */
export const orderItemInclude = {
  product: {
    select: {
      id: true,
      name: true,
      sku: true,
      unit: { select: { abbreviation: true } },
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
      table: { select: { id: true, number: true, name: true, isVirtual: true } },
    },
  },
  check: { select: { status: true } },
} satisfies Prisma.OrderItemInclude;

export type OrderItemWithRelations = Prisma.OrderItemGetPayload<{
  include: typeof orderItemInclude;
}>;

export interface SelectedOptionResponse {
  optionId: number;
  groupName: string;
  optionName: string;
  priceDelta: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseSelectedOptions(value: Prisma.JsonValue | null): SelectedOptionResponse[] {
  if (!Array.isArray(value)) return [];
  const options: SelectedOptionResponse[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const optionId = typeof entry.optionId === 'number' ? entry.optionId : Number(entry.optionId);
    if (!Number.isFinite(optionId)) continue;
    if (typeof entry.groupName !== 'string' || typeof entry.optionName !== 'string') continue;
    options.push({
      optionId,
      groupName: entry.groupName,
      optionName: entry.optionName,
      priceDelta: typeof entry.priceDelta === 'string' ? entry.priceDelta : formatMoney(new Prisma.Decimal(0)),
    });
  }
  return options;
}

export interface OrderItemResponse {
  id: number;
  sessionId: number;
  checkId: number;
  table: { id: number; number: string; name: string | null; isVirtual: boolean };
  product: {
    id: number;
    name: string;
    sku: string | null;
    unit: string;
    area: AreaRef;
    isActive: boolean;
  };
  presentationId: number | null;
  presentationName: string | null;
  factor: string;
  baseQuantity: string;
  quantity: number;
  unitPrice: string;
  saleChannel: SaleChannel;
  discountType: 'PERCENT' | 'FIXED' | null;
  discountValue: string | null;
  discountQuantity: number | null;
  discountAmount: string;
  accountDiscountAmount: string;
  discountReason: string | null;
  taxAffectation: TaxAffectation;
  taxRate: string;
  priceIncludesIgv: boolean;
  taxableBase: string;
  igvAmount: string;
  lineTotal: string;
  selectedOptions: SelectedOptionResponse[];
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
  splitFromId: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export function toOrderItemResponse(item: OrderItemWithRelations): OrderItemResponse {
  return {
    id: item.id,
    sessionId: item.sessionId,
    checkId: item.checkId,
    table: item.session.table,
    product: { ...item.product, unit: item.product.unit.abbreviation },
    presentationId: item.presentationId,
    presentationName: item.presentationName,
    factor: formatQuantity(item.factor),
    baseQuantity: formatQuantity(item.baseQuantity),
    quantity: Number(item.quantity),
    unitPrice: formatMoney(item.unitPrice),
    saleChannel: item.saleChannel,
    discountType: item.discountType,
    discountValue: item.discountValue === null ? null : formatMoney(item.discountValue),
    discountQuantity:
      item.discountQuantity === null ? null : Number(item.discountQuantity),
    discountAmount: formatMoney(item.discountAmount),
    accountDiscountAmount: formatMoney(item.accountDiscountAmount),
    discountReason: item.discountReason,
    taxAffectation: item.taxAffectation,
    taxRate: formatRate(item.taxRate),
    priceIncludesIgv: item.priceIncludesIgv,
    taxableBase: formatMoney(item.taxableBase),
    igvAmount: formatMoney(item.igvAmount),
    lineTotal: formatMoney(item.lineTotal),
    selectedOptions: parseSelectedOptions(item.selectedOptions),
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
    splitFromId: item.splitFromId,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}
