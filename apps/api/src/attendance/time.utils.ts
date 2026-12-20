import { DateTime } from 'luxon';

/**
 * Utilidades de tiempo. En base de datos las fechas se guardan en UTC y los
 * días de negocio (`workDate`, `@db.Date`) como fecha sin hora; la conversión
 * a la hora local del local se hace siempre con su zona horaria (America/Lima).
 */

/** Día de negocio `YYYY-MM-DD` en la zona horaria indicada. */
export function localDateOnly(date: Date, timezone: string): string {
  const dt = DateTime.fromJSDate(date, { zone: 'utc' }).setZone(timezone);
  return dt.toISODate() ?? dt.toFormat('yyyy-LL-dd');
}

/** Convierte `YYYY-MM-DD` al valor que Prisma guarda en columnas `@db.Date`. */
export function dateOnlyToDbDate(workDate: string): Date {
  const [year, month, day] = workDate.split('-').map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1));
}

/** Convierte una fecha `@db.Date` de Prisma a `YYYY-MM-DD`. */
export function dbDateToDateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** Fecha y hora local (`YYYY-MM-DD`, `HH:mm`) en la zona horaria a `Date` UTC. */
export function localDateTimeToUtc(
  workDate: string,
  time: string,
  timezone: string,
  addDays = 0,
): Date {
  let dt = DateTime.fromISO(`${workDate}T${time}:00`, { zone: timezone });
  if (!dt.isValid) {
    throw new Error(`Fecha/hora local inválida: ${workDate} ${time} (${timezone}).`);
  }
  if (addDays !== 0) {
    dt = dt.plus({ days: addDays });
  }
  return dt.toUTC().toJSDate();
}

/** Ventana real (inicio y fin en UTC) de un turno; contempla cruce de medianoche. */
export function shiftWindow(
  workDate: string,
  startTime: string,
  endTime: string,
  timezone: string,
): { start: Date; end: Date } {
  const start = localDateTimeToUtc(workDate, startTime, timezone);
  const crossesMidnight = endTime <= startTime;
  const end = localDateTimeToUtc(workDate, endTime, timezone, crossesMidnight ? 1 : 0);
  return { start, end };
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

export function addDaysDateOnly(workDate: string, days: number): string {
  const dt = DateTime.fromISO(workDate, { zone: 'utc' }).plus({ days });
  return dt.toISODate() ?? workDate;
}

export function subtractDaysDateOnly(workDate: string, days: number): string {
  return addDaysDateOnly(workDate, -days);
}

/** Formatea una fecha UTC en la zona horaria del local. */
export function formatInTimezone(date: Date, timezone: string, format: string): string {
  return DateTime.fromJSDate(date, { zone: 'utc' }).setZone(timezone).toFormat(format);
}
