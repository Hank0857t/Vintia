import { createHash } from 'node:crypto';

/**
 * Convierte una duración tipo `15m`, `3d`, `12h` o `3600` a segundos.
 * Si el valor no es válido usa el respaldo indicado.
 */
export function parseDurationToSeconds(value: string, fallbackSeconds: number): number {
  const match = /^(\d+)\s*([smhd]?)$/i.exec(value.trim());
  if (!match) return fallbackSeconds;

  const amount = Number(match[1] ?? fallbackSeconds);
  const unit = (match[2] ?? 's').toLowerCase();
  const factor = unit === 'd' ? 86_400 : unit === 'h' ? 3_600 : unit === 'm' ? 60 : 1;
  const seconds = amount * factor;
  return Number.isFinite(seconds) && seconds > 0 ? seconds : fallbackSeconds;
}

/** Hash SHA-256 del token de refresco: en la base nunca se guarda el token en claro. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
