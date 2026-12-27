/** Redondea cantidades a 3 decimales (unidad base). */
export function roundQty(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

/** Muestra cantidades sin ceros decimales innecesarios (1, 1.5, 0.25). */
export function formatQty(value: number | string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return Number.isInteger(n) ? String(n) : String(roundQty(n));
}

/** Convierte texto a cantidad positiva con hasta 3 decimales, o null si invalido. */
export function parseQty(raw: string): number | null {
  if (raw.trim() === '') return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  return roundQty(value);
}
