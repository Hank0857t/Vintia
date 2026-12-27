import { roundQty } from './quantity';

interface VolumeFields {
  volumeDiscountMinQuantity?: string | null;
  volumeDiscountPercent?: string | null;
}

export interface VolumeRule {
  basis: 'presentation' | 'base';
  minQuantity: number;
  percent: number;
}

function parseVolume(minRaw: string | null | undefined, percentRaw: string | null | undefined) {
  if (!minRaw || !percentRaw) return null;
  const minQuantity = Number(minRaw);
  const percent = Number(percentRaw);
  if (
    !Number.isFinite(minQuantity) ||
    minQuantity <= 0 ||
    !Number.isFinite(percent) ||
    percent <= 0
  ) {
    return null;
  }
  return { minQuantity, percent: Math.min(100, percent) };
}

/** Regla de volumen efectiva, igual que el servidor: presentacion propia o fallback al producto. */
export function volumeRuleFor(
  product: VolumeFields,
  presentation?: VolumeFields | null,
): VolumeRule | null {
  const own = parseVolume(
    presentation?.volumeDiscountMinQuantity,
    presentation?.volumeDiscountPercent,
  );
  if (own) return { basis: 'presentation', ...own };
  const base = parseVolume(product.volumeDiscountMinQuantity, product.volumeDiscountPercent);
  if (base) return { basis: 'base', ...base };
  return null;
}

/** Umbral de la regla expresado en unidades del item seleccionado (base o presentacion). */
export function volumeThresholdForSelection(rule: VolumeRule | null, factor: number): number | null {
  if (!rule) return null;
  if (rule.basis === 'presentation') return rule.minQuantity;
  const safeFactor = Number.isFinite(factor) && factor > 0 ? factor : 1;
  return roundQty(rule.minQuantity / safeFactor);
}

export function volumePercentForQuantity(
  threshold: number | null | undefined,
  percent: number | null | undefined,
  quantity: number,
): number {
  if (!threshold || !percent || threshold <= 0 || percent <= 0) return 0;
  return quantity + 1e-9 >= threshold ? Math.min(100, percent) : 0;
}

export function formatPercent(value: number): string {
  return `${Number.isInteger(value) ? value : value.toFixed(2)}%`;
}

/** Importes de linea en centavos con el descuento por volumen ya aplicado. */
export function volumeLineCents(
  salePrice: string,
  quantity: number,
  percent: number,
): { gross: number; discount: number; total: number } {
  const gross = Math.round(Number(salePrice) * 100 * quantity);
  const discount = percent > 0 ? Math.round((gross * percent) / 100) : 0;
  return { gross, discount, total: gross - discount };
}

export function cartLineVolumePercent(item: {
  volumeMinQuantity?: number | null | undefined;
  volumePercent?: number | null | undefined;
  quantity: number;
}): number {
  return volumePercentForQuantity(item.volumeMinQuantity, item.volumePercent, item.quantity);
}
