import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PermissionKey } from '@vintia/shared';
import type { AuthRequest } from '../auth/auth-user';
import {
  REQUIRED_ANY_PERMISSIONS_KEY,
  REQUIRED_PERMISSIONS_KEY,
} from '../decorators/require-permissions.decorator';

/**
 * Guard global de permisos. Se ejecuta después de `JwtAuthGuard` y compara
 * las claves exigidas con `@RequirePermissions(...)` contra los permisos
 * efectivos del rol. Si falta alguna, responde 403.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<PermissionKey[]>(
      REQUIRED_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    const requiredAny = this.reflector.getAllAndOverride<PermissionKey[]>(
      REQUIRED_ANY_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if ((!required || required.length === 0) && (!requiredAny || requiredAny.length === 0)) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthRequest>();
    const user = request.user;
    if (!user) {
      throw new UnauthorizedException('Debes iniciar sesión.');
    }

    // Los roles de sistema (Administrador) tienen acceso total.
    if (user.isSystemRole) return true;

    if (required && required.length > 0) {
      const missing = required.filter(
        (permission) => !user.permissions.includes(permission),
      );
      if (missing.length > 0) {
        throw new ForbiddenException(
          `No tienes permisos para realizar esta acción (falta: ${missing.join(', ')}).`,
        );
      }
    }

    if (
      requiredAny &&
      requiredAny.length > 0 &&
      !requiredAny.some((permission) => user.permissions.includes(permission))
    ) {
      throw new ForbiddenException(
        `No tienes permisos para realizar esta acción (requiere uno de: ${requiredAny.join(', ')}).`,
      );
    }
    return true;
  }
}
