import { SetMetadata } from '@nestjs/common';
import type { PermissionKey } from '@vintia/shared';

export const REQUIRED_PERMISSIONS_KEY = 'vintia:requiredPermissions';
export const REQUIRED_ANY_PERMISSIONS_KEY = 'vintia:requiredAnyPermissions';

/**
 * Exige una o varias claves de permiso hoja para acceder al endpoint.
 * Si el usuario no las tiene todas, el `PermissionsGuard` responde 403.
 */
export const RequirePermissions = (
  ...permissions: PermissionKey[]
): MethodDecorator & ClassDecorator => SetMetadata(REQUIRED_PERMISSIONS_KEY, permissions);

/**
 * Exige al menos una de las claves indicadas (OR). Se usa en pantallas
 * compartidas por varios roles operativos (p. ej. bandeja de pedidos).
 */
export const RequireAnyPermissions = (
  ...permissions: PermissionKey[]
): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRED_ANY_PERMISSIONS_KEY, permissions);
