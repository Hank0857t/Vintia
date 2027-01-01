import { Prisma, type TaxAffectation } from '@prisma/client';
import { calculateLineTotalsFromNet, roundMoney } from '../common/money';
import { parseSelectedOptions } from '../orders/order.types';

/** Datos mínimos de un `OrderItem` para calcular su línea de comprobante. */
export interface BillingPricingSourceItem {
  id: number;
  productId: number;
  presentationId: number | null;
  presentationName: string | null;
  selectedOptions: Prisma.JsonValue | null;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  taxAffectation: TaxAffectation;
  taxRate: Prisma.Decimal;
  priceIncludesIgv: boolean;
  taxableBase: Prisma.Decimal;
  igvAmount: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
  product: {
    name: string;
    salePrice: Prisma.Decimal;
    takeawayPrice: Prisma.Decimal | null;
    unit: { abbreviation: string };
  };
  presentation: {
    salePrice: Prisma.Decimal;
    takeawayPrice: Prisma.Decimal | null;
  } | null;
}

export interface PricedBillingLine {
  orderItemId: number | null;
  productId: number;
  productName: string;
  presentationName: string | null;
  description: string;
  unit: string;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  taxAffectation: TaxAffectation;
  taxRate: Prisma.Decimal;
  priceIncludesIgv: boolean;
  taxableBase: Prisma.Decimal;
  igvAmount: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
}

function optionsKey(value: Prisma.JsonValue | null): string {
  return parseSelectedOptions(value)
    .map((option) => `${option.optionId}:${option.priceDelta}`)
    .sort()
    .join(',');
}

function priceBillingItem(item: BillingPricingSourceItem, useTakeawayPrice: boolean): PricedBillingLine {
  const zero = new Prisma.Decimal(0);
  const originalUnitPrice = roundMoney(item.unitPrice);
  let unitPrice = originalUnitPrice;
  let base = roundMoney(item.taxableBase);
  let igv = roundMoney(item.igvAmount);
  let line = roundMoney(item.lineTotal);

  if (useTakeawayPrice && !originalUnitPrice.isZero()) {
    const optionDelta = parseSelectedOptions(item.selectedOptions).reduce(
      (sum, option) => sum.plus(new Prisma.Decimal(option.priceDelta)),
      zero,
    );
    const takeawayBase =
      item.presentationId !== null && item.presentation
        ? (item.presentation.takeawayPrice ?? item.presentation.salePrice)
        : (item.product.takeawayPrice ?? item.product.salePrice);
    const billedUnitPrice = roundMoney(takeawayBase.plus(optionDelta));
    if (!billedUnitPrice.equals(originalUnitPrice)) {
      unitPrice = billedUnitPrice;
      const billedLine = roundMoney(line.times(billedUnitPrice).div(originalUnitPrice));
      const totals = calculateLineTotalsFromNet(
        billedLine,
        item.taxRate,
        true,
        item.taxAffectation,
      );
      base = totals.taxableBase;
      igv = totals.igvAmount;
      line = totals.lineTotal;
    }
  }

  return {
    orderItemId: item.id,
    productId: item.productId,
    productName: item.product.name,
    presentationName: item.presentationName,
    description: `${item.product.name}${item.presentationName ? ` - ${item.presentationName}` : ''}`,
    unit: item.product.unit.abbreviation,
    quantity: item.quantity,
    unitPrice,
    taxAffectation: item.taxAffectation,
    taxRate: item.taxRate,
    priceIncludesIgv: item.priceIncludesIgv,
    taxableBase: base,
    igvAmount: igv,
    lineTotal: line,
  };
}

/**
 * Calcula las líneas del comprobante (aplicando el precio para llevar si se pide)
 * y agrupa líneas idénticas: mismo producto/presentación, precio, impuestos,
 * opciones y unidad. Las líneas con descuentos o precios distintos no se mezclan.
 */
export function priceAndGroupBillingLines(
  items: readonly BillingPricingSourceItem[],
  useTakeawayPrice: boolean,
): PricedBillingLine[] {
  const grouped = new Map<string, { line: PricedBillingLine; merged: boolean }>();
  for (const item of items) {
    const priced = priceBillingItem(item, useTakeawayPrice);
    const key = [
      priced.productId,
      priced.presentationName ?? '',
      priced.unitPrice.toFixed(2),
      priced.taxAffectation,
      priced.taxRate.toFixed(2),
      priced.priceIncludesIgv ? '1' : '0',
      priced.unit,
      optionsKey(item.selectedOptions),
    ].join('|');
    const existing = grouped.get(key);
    if (existing) {
      existing.merged = true;
      existing.line = {
        ...existing.line,
        orderItemId: null,
        quantity: existing.line.quantity.plus(priced.quantity),
        taxableBase: roundMoney(existing.line.taxableBase.plus(priced.taxableBase)),
        igvAmount: roundMoney(existing.line.igvAmount.plus(priced.igvAmount)),
        lineTotal: roundMoney(existing.line.lineTotal.plus(priced.lineTotal)),
      };
    } else {
      grouped.set(key, { line: priced, merged: false });
    }
  }
  return Array.from(grouped.values()).map(({ line, merged }) => ({
    ...line,
    orderItemId: merged ? null : line.orderItemId,
  }));
}
