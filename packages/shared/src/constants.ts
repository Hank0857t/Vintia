/** Constantes globales del negocio y de la API. */

export const APP_NAME = 'Vintia';
export const API_PREFIX = 'api';
export const CURRENCY = 'PEN';
export const TIMEZONE = 'America/Lima';
export const DEFAULT_IGV_RATE = 18;
export const IDEMPOTENCY_HEADER = 'Idempotency-Key';

/** Roles de sistema: no se pueden editar ni eliminar. */
export const SYSTEM_ROLE_ADMIN = 'Administrador';

/** Prefijo de las rutas públicas de la app del cliente: /m/{qrToken}. */
export const CUSTOMER_TABLE_PATH = '/m';

/** Salas de WebSocket por área de preparación (compatibilidad). */
export const WS_ROOMS = {
  BARRA: 'area:BARRA',
  COCINA: 'area:COCINA',
} as const;

export function tableSessionRoom(sessionId: number): string {
  return `table-session:${sessionId}`;
}

export function userRoom(userId: number): string {
  return `user:${userId}`;
}

/** Salas del personal autenticado, acotadas por local. */
export function branchStaffRoom(branchId: number): string {
  return `branch:${branchId}:staff`;
}

export function branchAreaRoom(branchId: number, area: 'BARRA' | 'COCINA'): string {
  return `branch:${branchId}:area:${area}`;
}
