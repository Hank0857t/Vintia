import { createParamDecorator, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { AuthRequest, AuthUser } from '../auth/auth-user';

/** Inyecta el usuario autenticado (resuelto por el `JwtAuthGuard`). */
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  const request = ctx.switchToHttp().getRequest<AuthRequest>();
  if (!request.user) {
    throw new UnauthorizedException('Debes iniciar sesión.');
  }
  return request.user;
});
