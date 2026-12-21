import { Prisma } from '@prisma/client';

/**
 * Utilidades de dinero y cantidades.
 *
 * Los cálculos se hacen siempre con `Prisma.Decimal` (nunca con `number`) y
 * las respuestas de la API exponen los importes como texto con 2 decimales
 * (`"118.00"`) y las cantidades de stock con 3 (`"10.000"`), para no perder
 * precisión en el transporte.
 */

export type DecimalInput = Prisma.Decimal | number | string;

export function dec(value: DecimalInput): Prisma.Decimal {
  if (value instanceof Prisma.Decimal) return value;
  return new Prisma.Decimal(value);
}

/** Redondea a 2 decimales (medio hacia arriba), como se cobra en caja. */
export function roundMoney(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/** Redondea una cantidad de stock a 3 decimales. */
export function roundQuantity(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP);
}

export function formatMoney(value: Prisma.Decimal): string {
  return roundMoney(value).toFixed(2);
}

export function formatQuantity(value: Prisma.Decimal): string {
  return roundQuantity(value).toFixed(3);
}

export function formatRate(value: Prisma.Decimal): string {
  return value.toFixed(2);
}

export interface LineTotals {
  taxableBase: Prisma.Decimal;
  igvAmount: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
}

/**
 * Calcula base imponible, IGV y total de una línea.
 *
 * - Si el precio incluye IGV: `total = precio × cantidad`; la base es
 *   `total / (1 + tasa)` y el IGV es la diferencia.
 * - Si el precio no incluye IGV: `base = precio × cantidad`; el IGV es
 *   `base × tasa` y el total es `base + IGV`.
 */
export function calculateLineTotals(
  unitPrice: Prisma.Decimal,
  quantity: number,
  taxRate: Prisma.Decimal,
  priceIncludesIgv: boolean,
): LineTotals {
  const gross = unitPrice.times(quantity);
  const rateFactor = taxRate.div(100);

  if (priceIncludesIgv) {
    const lineTotal = roundMoney(gross);
    const taxableBase =
      taxRate.isZero() ? lineTotal : roundMoney(gross.div(rateFactor.plus(1)));
    const igvAmount = roundMoney(lineTotal.minus(taxableBase));
    return { taxableBase, igvAmount, lineTotal };
  }

  const taxableBase = roundMoney(gross);
  const igvAmount = roundMoney(taxableBase.times(rateFactor));
  const lineTotal = roundMoney(taxableBase.plus(igvAmount));
  return { taxableBase, igvAmount, lineTotal };
}

/** Suma una lista de importes decimales redondeando el resultado a 2 decimales. */
export function sumMoney(values: readonly Prisma.Decimal[]): Prisma.Decimal {
  return roundMoney(values.reduce((acc, value) => acc.plus(value), new Prisma.Decimal(0)));
}
