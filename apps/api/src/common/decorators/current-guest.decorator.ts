import { createParamDecorator, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { AuthRequest, GuestAuthUser } from '../auth/auth-user';

/** Inyecta el invitado autenticado (resuelto por `GuestAuthGuard`). */
export const CurrentGuest = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): GuestAuthUser => {
    const request = ctx.switchToHttp().getRequest<AuthRequest>();
    if (!request.guest) {
      throw new UnauthorizedException('Escanea el QR de tu mesa para continuar.');
    }
    return request.guest;
  },
);
