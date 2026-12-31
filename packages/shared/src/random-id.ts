export interface RandomIdSource {
  randomUUID?: () => string;
  getRandomValues?: (array: Uint8Array) => Uint8Array;
}

/**
 * Genera un identificador aleatorio utilizable como `Idempotency-Key` o deviceId.
 * En contextos no seguros (HTTP en una IP local) `crypto.randomUUID` no existe,
 * así que se usa `crypto.getRandomValues` o un fallback con marca de tiempo.
 */
export function createRandomId(
  source: RandomIdSource | undefined = (
    globalThis as unknown as { crypto?: RandomIdSource }
  ).crypto,
): string {
  if (source && typeof source.randomUUID === 'function') {
    return source.randomUUID();
  }
  if (source && typeof source.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    source.getRandomValues(bytes);
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}
