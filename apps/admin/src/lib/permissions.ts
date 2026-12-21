import type { PermissionKey } from '@vintia/shared';
import { useAuthStore } from './auth-store';

export function usePermissions(): {
  can: (permission: PermissionKey) => boolean;
  canAny: (permissions: readonly PermissionKey[]) => boolean;
} {
  const user = useAuthStore((state) => state.user);
  const can = (permission: PermissionKey): boolean =>
    Boolean(user && (user.role.isSystem || user.permissions.includes(permission)));
  return {
    can,
    canAny: (permissions) => permissions.some((permission) => can(permission)),
  };
}
