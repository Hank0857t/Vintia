import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { AuthRequest, AuthUser } from '../auth/auth-user';
import type { AccessTokenPayload } from '../auth/token-payloads';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { PermissionsService } from '../../roles/permissions.service';
import type { PermissionKey } from '@vintia/shared';

function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) return null;
  const trimmed = token.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Guard global de autenticación del personal.
 *
 * - Respeta `@Public()`.
 * - Verifica el JWT de acceso (corta duración).
 * - Recarga el usuario desde la base para que una desactivación o cambio de
 *   rol surta efecto de inmediato, y rechaza tokens emitidos antes de
 *   `tokensValidAfter` (logout o cambio de contraseña).
 * - Resuelve el local de la petición (`X-Branch-Id` si pertenece al usuario;
 *   si no, su local por defecto).
 * - Adjunta permisos efectivos del rol (desde caché) a `request.user`.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthRequest>();
    const token = extractBearerToken(request.headers.authorization);
    if (!token) {
      throw new UnauthorizedException('Debes iniciar sesión.');
    }

    const payload = await this.verifyAccessToken(token);
    if (payload.type !== 'staff' || typeof payload.sub !== 'number') {
      throw new UnauthorizedException('Token de acceso inválido.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        name: true,
        isActive: true,
        tokensValidAfter: true,
        roleId: true,
        role: { select: { id: true, name: true, isSystem: true } },
        branches: {
          select: { branchId: true, isDefault: true },
          orderBy: [{ isDefault: 'desc' }, { branchId: 'asc' }],
        },
      },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('Tu usuario está inactivo o ya no existe.');
    }
    if (user.tokensValidAfter) {
      const issuedAtMs =
        payload.issuedAtMs ?? (typeof payload.iat === 'number' ? payload.iat * 1000 : 0);
      if (issuedAtMs < user.tokensValidAfter.getTime()) {
        throw new UnauthorizedException('Tu sesión ya no es válida. Inicia sesión nuevamente.');
      }
    }

    const branchId = this.resolveBranchId(request, user.branches);
    const permissions: readonly PermissionKey[] =
      await this.permissions.getPermissionsForRole(user.roleId);

    const authUser: AuthUser = {
      id: user.id,
      email: user.email,
      name: user.name,
      roleId: user.roleId,
      roleName: user.role.name,
      isSystemRole: user.role.isSystem,
      branchId,
      permissions,
    };
    request.user = authUser;
    return true;
  }

  private async verifyAccessToken(token: string): Promise<AccessTokenPayload> {
    try {
      return await this.jwtService.verifyAsync<AccessTokenPayload>(token, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Tu sesión expiró o el token no es válido.');
    }
  }

  private resolveBranchId(
    request: AuthRequest,
    branches: ReadonlyArray<{ branchId: number; isDefault: boolean }>,
  ): number {
    const rawBranch = request.headers['x-branch-id'];
    if (rawBranch !== undefined) {
      const rawValue = Array.isArray(rawBranch) ? rawBranch[0] : rawBranch;
      const parsed = Number(rawValue);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new ForbiddenException('El local indicado no es válido.');
      }
      if (!branches.some((branch) => branch.branchId === parsed)) {
        throw new ForbiddenException('No tienes acceso al local indicado.');
      }
      return parsed;
    }

    const first = branches[0];
    if (!first) {
      throw new ForbiddenException('Tu usuario no tiene un local asignado.');
    }
    return first.branchId;
  }
}
