import { DiscountType, Prisma, TaxAffectation } from '@prisma/client';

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
 * - Solo `GRAVADO` calcula IGV: si el precio incluye IGV `total = precio ×
 *   cantidad` y la base es `total / (1 + tasa)`; si no incluye, `base = precio
 *   × cantidad`, IGV = `base × tasa` y total = base + IGV.
 * - `EXONERADO`, `INAFECTO` y `EXPORTACION` usan el precio como importe final:
 *   la base/valor de venta es el total y el IGV es 0.
 * - `GRATUITO` no cobra: base, IGV y total son 0.
 */
export function calculateLineTotals(
  unitPrice: Prisma.Decimal,
  quantity: DecimalInput,
  taxRate: Prisma.Decimal,
  priceIncludesIgv: boolean,
  taxAffectation: TaxAffectation = TaxAffectation.GRAVADO,
): LineTotals {
  if (taxAffectation === TaxAffectation.GRATUITO) {
    const zero = new Prisma.Decimal(0);
    return { taxableBase: zero, igvAmount: zero, lineTotal: zero };
  }
  const gross = unitPrice.times(dec(quantity));
  if (taxAffectation !== TaxAffectation.GRAVADO) {
    const lineTotal = roundMoney(gross);
    return {
      taxableBase: lineTotal,
      igvAmount: new Prisma.Decimal(0),
      lineTotal,
    };
  }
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

/** Descuento manual (% o monto fijo) sobre `affectedQuantity` unidades de la linea. */
export function calculateManualDiscount(
  unitPrice: Prisma.Decimal,
  quantity: DecimalInput,
  type: DiscountType | null | undefined,
  value: Prisma.Decimal | null | undefined,
  affectedQuantity?: DecimalInput | null,
): Prisma.Decimal {
  if (!type || value === null || value === undefined) return new Prisma.Decimal(0);
  const qty = dec(quantity);
  if (qty.lessThanOrEqualTo(0)) return new Prisma.Decimal(0);
  const rawAffected =
    affectedQuantity !== undefined && affectedQuantity !== null
      ? dec(affectedQuantity)
      : qty;
  const affected = rawAffected.greaterThan(qty)
    ? qty
    : rawAffected.lessThanOrEqualTo(0)
      ? new Prisma.Decimal(0)
      : rawAffected;
  if (affected.lessThanOrEqualTo(0)) return new Prisma.Decimal(0);
  const grossAffected = roundMoney(unitPrice.times(affected));
  if (type === 'PERCENT') {
    const percent = value.greaterThan(100) ? new Prisma.Decimal(100) : value;
    return roundMoney(grossAffected.times(percent).div(100));
  }
  const fixed = roundMoney(value);
  return fixed.greaterThan(grossAffected) ? grossAffected : fixed;
}

/** Calcula base, IGV y total a partir de un importe neto ya descontado. */
export function calculateLineTotalsFromNet(
  netAmount: Prisma.Decimal,
  taxRate: Prisma.Decimal,
  priceIncludesIgv: boolean,
  taxAffectation: TaxAffectation = TaxAffectation.GRAVADO,
): LineTotals {
  const net = roundMoney(netAmount);
  if (taxAffectation === TaxAffectation.GRATUITO || net.lessThanOrEqualTo(0)) {
    const zero = new Prisma.Decimal(0);
    return { taxableBase: zero, igvAmount: zero, lineTotal: zero };
  }
  return calculateLineTotals(net, 1, taxRate, priceIncludesIgv, taxAffectation);
}

/** Suma una lista de importes decimales redondeando el resultado a 2 decimales. */
export function sumMoney(values: readonly Prisma.Decimal[]): Prisma.Decimal {
  return roundMoney(values.reduce((acc, value) => acc.plus(value), new Prisma.Decimal(0)));
}
