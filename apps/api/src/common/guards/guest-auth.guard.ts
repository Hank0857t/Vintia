import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { GuestAuthUser, AuthRequest } from '../auth/auth-user';
import type { GuestTokenPayload } from '../auth/token-payloads';
import { PrismaService } from '../../prisma/prisma.service';

function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) return null;
  const trimmed = token.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Autenticación de invitados en endpoints públicos de mesa.
 *
 * Verifica el JWT de sesión de mesa contra `JWT_GUEST_SECRET` y comprueba en
 * base que la sesión siga abierta: al cerrar la mesa todos sus tokens quedan
 * invalidados. Se usa junto con `@Public()` (el guard global del personal no
 * aplica a estas rutas).
 */
@Injectable()
export class GuestAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    const token = extractBearerToken(request.headers.authorization);
    if (!token) {
      throw new UnauthorizedException('Escanea el QR de tu mesa para continuar.');
    }

    let payload: GuestTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<GuestTokenPayload>(token, {
        secret: this.config.getOrThrow<string>('JWT_GUEST_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Tu sesión de mesa expiró. Vuelve a escanear el QR.');
    }
    if (
      payload.type !== 'guest' ||
      typeof payload.sub !== 'number' ||
      typeof payload.sessionId !== 'number'
    ) {
      throw new UnauthorizedException('Token de sesión de mesa inválido.');
    }

    const guest = await this.prisma.guest.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        alias: true,
        sessionId: true,
        deviceId: true,
        ageConfirmedAt: true,
        session: {
          select: {
            id: true,
            branchId: true,
            tableId: true,
            closedAt: true,
            table: { select: { isActive: true } },
          },
        },
      },
    });
    if (!guest || guest.sessionId !== payload.sessionId) {
      throw new UnauthorizedException('Tu sesión de mesa ya no es válida.');
    }
    if (guest.session.closedAt) {
      throw new UnauthorizedException('La mesa ya fue cerrada. ¡Gracias por tu visita!');
    }
    if (!guest.session.table.isActive) {
      throw new UnauthorizedException('La mesa no está disponible.');
    }

    await this.prisma.guest.update({
      where: { id: guest.id },
      data: { lastSeenAt: new Date() },
    });

    const authGuest: GuestAuthUser = {
      id: guest.id,
      alias: guest.alias,
      sessionId: guest.sessionId,
      tableId: guest.session.tableId,
      branchId: guest.session.branchId,
      deviceId: guest.deviceId,
      ageConfirmedAt: guest.ageConfirmedAt,
    };
    request.guest = authGuest;
    return true;
  }
}
