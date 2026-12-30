import type { OrderItemStatus, SaleChannel } from './enums';
import type { SelectedOptionSnapshot } from './types';

/** Campos mínimos de un ítem de pedido para agrupar el consumo por producto. */
export interface GroupableOrderItem {
  product: { id: number; name: string };
  presentationId: number | null;
  presentationName: string | null;
  saleChannel: SaleChannel;
  selectedOptions: SelectedOptionSnapshot[];
  notes: string | null;
  status: OrderItemStatus;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
  discountAmount: string;
  accountDiscountAmount: string;
}

/** Línea de consumo acumulada (mismo producto, presentación, opciones, canal y nota). */
export interface GroupedOrderItem {
  key: string;
  label: string;
  optionsLabel: string | null;
  notes: string | null;
  saleChannel: SaleChannel;
  quantity: number;
  /** Precio unitario común; `null` si las líneas agrupadas tuvieron precios distintos. */
  unitPrice: string | null;
  lineTotal: string;
  discountTotal: string;
}

function toCents(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : 0;
}

function fromCents(cents: number): string {
  return (cents / 100).toFixed(2);
}

function roundQty(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

interface Accumulator {
  key: string;
  label: string;
  optionsLabel: string | null;
  notes: string | null;
  saleChannel: SaleChannel;
  quantity: number;
  unitPrice: string | null;
  lineTotalCents: number;
  discountTotalCents: number;
}

/**
 * Agrupa ítems de una cuenta/sesión para mostrar el consumo acumulado por producto.
 * No fusiona filas en base de datos: cada pedido conserva su estado, stock y
 * ventana de cancelación; solo se acumulan cantidades e importes para lectura.
 * Excluye ítems anulados o con cantidad cero.
 */
export function groupOrderItemsForConsumption(
  items: GroupableOrderItem[],
): GroupedOrderItem[] {
  const groups = new Map<string, Accumulator>();
  for (const item of items) {
    if (item.status === 'ANULADO' || item.quantity <= 0) continue;
    const notes = item.notes?.trim() ? item.notes.trim() : null;
    const optionIds = item.selectedOptions
      .map((option) => option.optionId)
      .sort((a, b) => a - b);
    const key = [
      item.product.id,
      item.presentationId ?? 0,
      item.saleChannel,
      optionIds.join(','),
      notes ?? '',
    ].join('|');
    const optionsLabel =
      item.selectedOptions.length > 0
        ? item.selectedOptions
            .map((option) =>
              Number(option.priceDelta) > 0
                ? `${option.optionName} (+S/ ${option.priceDelta})`
                : option.optionName,
            )
            .join(' · ')
        : null;
    const lineTotalCents = toCents(item.lineTotal);
    const discountTotalCents =
      toCents(item.discountAmount) + toCents(item.accountDiscountAmount);
    const existing = groups.get(key);
    if (existing) {
      existing.quantity = roundQty(existing.quantity + item.quantity);
      existing.lineTotalCents += lineTotalCents;
      existing.discountTotalCents += discountTotalCents;
      if (existing.unitPrice !== item.unitPrice) existing.unitPrice = null;
      continue;
    }
    groups.set(key, {
      key,
      label: `${item.product.name}${item.presentationName ? ` (${item.presentationName})` : ''}`,
      optionsLabel,
      notes,
      saleChannel: item.saleChannel,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineTotalCents,
      discountTotalCents,
    });
  }
  return Array.from(groups.values()).map(
    ({ lineTotalCents, discountTotalCents, ...group }) => ({
      ...group,
      lineTotal: fromCents(lineTotalCents),
      discountTotal: fromCents(discountTotalCents),
    }),
  );
}
