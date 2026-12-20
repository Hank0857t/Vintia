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

/** Petición Express con el usuario ya resuelto por el guard de autenticación. */
export interface AuthRequest extends Request {
  user?: AuthUser;
}

/** Metadatos de la petición que se guardan en el historial (nunca datos del cliente). */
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
