import { SetMetadata } from '@nestjs/common';
import type { PermissionKey } from '@vintia/shared';

export const REQUIRED_PERMISSIONS_KEY = 'vintia:requiredPermissions';

/**
 * Exige una o varias claves de permiso hoja para acceder al endpoint.
 * Si el usuario no las tiene todas, el `PermissionsGuard` responde 403.
 */
export const RequirePermissions = (
  ...permissions: PermissionKey[]
): MethodDecorator & ClassDecorator => SetMetadata(REQUIRED_PERMISSIONS_KEY, permissions);
