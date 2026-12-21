import { BadRequestException } from '@nestjs/common';
import {
  localDateOnly,
  localDateTimeToUtc,
  subtractDaysDateOnly,
} from '../attendance/time.utils';

export interface ResolvedDateRange {
  from: string;
  to: string;
  /** Inicio inclusivo en UTC (00:00 del día `from` en la zona horaria del local). */
  startUtc: Date;
  /** Fin exclusivo en UTC (00:00 del día siguiente a `to` en la zona horaria del local). */
  endUtc: Date;
  timezone: string;
}

/** Rango máximo permitido para reportes y exportaciones (evita consultas sin control). */
const MAX_RANGE_DAYS = 366;

/**
 * Resuelve un rango de días de negocio `YYYY-MM-DD` a límites UTC usando la
 * zona horaria del local. Si no se envían fechas, usa `to = hoy` y
 * `from = to - defaultDays` (por defecto 6 días previos: últimos 7 días).
 */
export function resolveDateRange(
  timezone: string,
  from: string | undefined,
  to: string | undefined,
  defaultDays = 6,
): ResolvedDateRange {
  const now = new Date();
  const resolvedTo = to ?? localDateOnly(now, timezone);
  const resolvedFrom = from ?? subtractDaysDateOnly(resolvedTo, defaultDays);
  if (resolvedFrom > resolvedTo) {
    throw new BadRequestException(
      'La fecha "desde" no puede ser posterior a la fecha "hasta".',
    );
  }
  const days =
    (Date.parse(`${resolvedTo}T00:00:00Z`) - Date.parse(`${resolvedFrom}T00:00:00Z`)) / 86_400_000 + 1;
  if (days > MAX_RANGE_DAYS) {
    throw new BadRequestException(
      `El rango de fechas no puede superar ${MAX_RANGE_DAYS} días.`,
    );
  }
  return {
    from: resolvedFrom,
    to: resolvedTo,
    startUtc: localDateTimeToUtc(resolvedFrom, '00:00', timezone),
    endUtc: localDateTimeToUtc(resolvedTo, '00:00', timezone, 1),
    timezone,
  };
}

/**
 * Convierte un `Date` UTC al texto de un `timestamp without time zone` de
 * PostgreSQL (Prisma guarda los DateTime en UTC sin zona). Se usa con
 * parámetros `::timestamp` en `$queryRaw` para evitar ambigüedades de zona.
 */
export function toPgTimestamp(date: Date): string {
  return date.toISOString().replace('T', ' ').replace('Z', '');
}
