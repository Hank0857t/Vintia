/**
 * Interpreta `TRUST_PROXY` para Express:
 * - vacío / `false` / `0`: desactivado (no confiar en `X-Forwarded-For`).
 * - número entero positivo: cantidad de proxies de confianza (saltos). Detrás
 *   de un proxy inverso típico (nginx/Caddy) se usa `1`.
 *
 * No se acepta `true` ni cadenas arbitrarias: `true` confía en todos los saltos
 * y permite que un cliente falsifique `X-Forwarded-For` a través de un proxy
 * que añade su IP al final. Cualquier otro valor lanza un error al arrancar.
 */
export function parseTrustProxy(raw: string | undefined): number | null {
  const value = raw?.trim().toLowerCase();
  if (!value || value === 'false' || value === '0') return null;
  if (/^\d+$/.test(value)) {
    const hops = Number.parseInt(value, 10);
    if (hops > 0) return hops;
  }
  throw new Error(
    'TRUST_PROXY inválido: usa vacío, false o 0 (sin proxy) o un entero positivo con la cantidad de proxies de confianza (p. ej. 1). No uses "true" ni valores arbitrarios.',
  );
}
