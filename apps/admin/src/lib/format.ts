/** Formatea una fecha/hora ISO o Date a la zona horaria del local (America/Lima). */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/** Fecha de hoy en la zona horaria del local como YYYY-MM-DD. */
export function localToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function money(value: string | null | undefined): string {
  return value === null || value === undefined ? '—' : `S/ ${value}`;
}

export function formatMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '—';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return `${hours} h ${String(rest).padStart(2, '0')} min`;
}

/** Fecha `YYYY-MM-DD` de hoy más `offsetDays` (negativo = pasado) en America/Lima. */
export function localDateOffset(offsetDays: number): string {
  const [year, month, day] = localToday().split('-').map(Number);
  const date = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + offsetDays));
  return date.toISOString().slice(0, 10);
}

export function formatSeconds(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '—';
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return `${minutes} min ${String(rest).padStart(2, '0')} s`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`;
}

/** Redondea cantidades a 3 decimales (unidad base). */
export function roundQty(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

/** Muestra cantidades con máximo 2 decimales y sin ceros innecesarios (1, 1.5, 0.25). */
export function formatQty(value: number | string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  const rounded = Number(roundQty(n).toFixed(2));
  if (rounded === 0 && n !== 0) return n > 0 ? '<0.01' : '>-0.01';
  return String(rounded);
}

/** Conserva hasta 3 decimales para campos editables, payloads y validaciones. */
export function formatQtyExact(value: number | string): string {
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
