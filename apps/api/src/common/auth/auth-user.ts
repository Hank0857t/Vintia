import type { Request } from 'express';
import type { PermissionKey } from '@vintia/shared';

/** Usuario autenticado que el `JwtAuthGuard` adjunta a cada petición. */
export interface AuthUser {
  id: number;
  email: string;
  name: string;
  roleId: number;
  roleName: string;
  isSystemRole: boolean;
  /** Local con el que opera la petición (local por defecto o cabecera `X-Branch-Id`). */
  branchId: number;
  permissions: readonly PermissionKey[];
}

/** Invitado autenticado por el JWT temporal de sesión de mesa (app del cliente). */
export interface GuestAuthUser {
  id: number;
  alias: string;
  sessionId: number;
  tableId: number;
  branchId: number;
  deviceId: string;
  ageConfirmedAt: Date | null;
}

/** Petición Express con el usuario o invitado ya resuelto por los guards. */
export interface AuthRequest extends Request {
  user?: AuthUser;
  guest?: GuestAuthUser;
}

/**
 * Metadatos de la petición para el historial: IP resuelta por Express según
 * `TRUST_PROXY` y User-Agent informado por el cliente (informativo, no confiable).
 */
export interface RequestMeta {
  ip: string | null;
  deviceInfo: string | null;
}

/**
 * Comprueba si un usuario tiene un permiso. Los roles de sistema
 * (Administrador) siempre tienen acceso total.
 */
export function can(user: AuthUser, permission: PermissionKey): boolean {
  return user.isSystemRole || user.permissions.includes(permission);
}

/**
 * Devuelve las claves que el actor no posee. Los roles de sistema pueden
 * conceder y gestionar cualquier permiso.
 */
export function missingPermissions(
  actor: AuthUser,
  keys: Iterable<PermissionKey>,
): PermissionKey[] {
  if (actor.isSystemRole) return [];
  const held = new Set(actor.permissions);
  return Array.from(new Set(keys)).filter((key) => !held.has(key));
}
