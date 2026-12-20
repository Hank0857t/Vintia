import { randomUUID } from 'node:crypto';
import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import argon2 from 'argon2';
import type {
  LoginInput,
  LogoutInput,
  PermissionKey,
  RefreshTokenInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import type {
  AccessTokenPayload,
  RefreshTokenPayload,
} from '../common/auth/token-payloads';
import {
  DOMAIN_EVENTS,
  type LoginFailedEvent,
  type LoginFailureReason,
  type LoginSucceededEvent,
  type LogoutEvent,
} from '../common/events/domain-events';
import { PrismaService } from '../prisma/prisma.service';
import { hashToken, parseDurationToSeconds } from './auth.utils';

export interface AuthTokensResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  /** Segundos de vigencia del token de acceso. */
  expiresIn: number;
}

export interface MeResponse {
  id: number;
  email: string;
  name: string;
  roleId: number;
  role: { id: number; name: string; isSystem: boolean };
  preparationArea: 'BARRA' | 'COCINA' | null;
  isActive: boolean;
  autoGuidesEnabled: boolean;
  branchId: number;
  branches: Array<{ id: number; name: string; isDefault: boolean }>;
  permissions: PermissionKey[];
}

/** Intentos fallidos consecutivos antes de bloquear temporalmente la cuenta. */
const MAX_FAILED_ATTEMPTS = 5;
/** Minutos de bloqueo temporal tras superar los intentos fallidos. */
const LOCK_MINUTES = 15;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async login(input: LoginInput, meta: RequestMeta): Promise<AuthTokensResponse> {
    const email = input.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: {
        branches: {
          select: { branchId: true },
          orderBy: [{ isDefault: 'desc' }, { branchId: 'asc' }],
        },
      },
    });

    if (!user) {
      const branchId = await this.getDefaultBranchId();
      this.emitLoginFailed({
        branchId,
        userId: null,
        actorName: 'Usuario desconocido',
        email,
        reason: 'user_not_found',
        ip: meta.ip,
        deviceInfo: meta.deviceInfo,
      });
      // Mismo mensaje que contraseña incorrecta para no revelar si el correo existe.
      throw new UnauthorizedException('Correo o contraseña incorrectos.');
    }

    const logBranchId = user.branches[0]?.branchId ?? (await this.getDefaultBranchId());
    const now = new Date();

    if (user.lockedUntil && user.lockedUntil.getTime() > now.getTime()) {
      const remainingMinutes = Math.max(
        1,
        Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60_000),
      );
      this.emitLoginFailed({
        branchId: logBranchId,
        userId: user.id,
        actorName: user.name,
        email,
        reason: 'locked',
        ip: meta.ip,
        deviceInfo: meta.deviceInfo,
      });
      throw new UnauthorizedException(
        `Demasiados intentos fallidos. Tu cuenta está bloqueada temporalmente; intenta de nuevo en ${remainingMinutes} minuto(s).`,
      );
    }

    const passwordValid = await this.verifyPassword(user.passwordHash, input.password);
    if (!passwordValid) {
      const attempts = user.failedLoginAttempts + 1;
      const shouldLock = attempts >= MAX_FAILED_ATTEMPTS;
      await this.prisma.user.update({
        where: { id: user.id },
        data: shouldLock
          ? {
              failedLoginAttempts: 0,
              lockedUntil: new Date(now.getTime() + LOCK_MINUTES * 60_000),
            }
          : { failedLoginAttempts: attempts },
      });
      this.emitLoginFailed({
        branchId: logBranchId,
        userId: user.id,
        actorName: user.name,
        email,
        reason: 'bad_password',
        ip: meta.ip,
        deviceInfo: meta.deviceInfo,
      });
      throw new UnauthorizedException('Correo o contraseña incorrectos.');
    }

    if (!user.isActive) {
      this.emitLoginFailed({
        branchId: logBranchId,
        userId: user.id,
        actorName: user.name,
        email,
        reason: 'inactive',
        ip: meta.ip,
        deviceInfo: meta.deviceInfo,
      });
      throw new UnauthorizedException('Tu usuario está desactivado. Contacta al administrador.');
    }

    const tokens = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: now },
      });
      return this.issueTokenPair(user.id, user.email, meta, tx);
    });

    const event: LoginSucceededEvent = {
      branchId: logBranchId,
      userId: user.id,
      name: user.name,
      email: user.email,
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    };
    this.eventEmitter.emit(DOMAIN_EVENTS.AUTH_LOGIN_SUCCEEDED, event);

    return tokens;
  }

  /**
   * Rota el refresh token: el token presentado se marca como revocado y
   * reemplazado por uno nuevo. Si se presenta un token ya revocado (posible
   * robo/reuso), se revocan todas las sesiones activas del usuario.
   */
  async refresh(input: RefreshTokenInput, meta: RequestMeta): Promise<AuthTokensResponse> {
    const refreshSecret = this.config.getOrThrow<string>('JWT_REFRESH_SECRET');
    let payload: RefreshTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<RefreshTokenPayload>(input.refreshToken, {
        secret: refreshSecret,
      });
    } catch {
      throw new UnauthorizedException('Tu sesión expiró. Inicia sesión nuevamente.');
    }
    if (payload.type !== 'refresh' || typeof payload.sub !== 'number') {
      throw new UnauthorizedException('Token de refresco inválido.');
    }

    const tokenHash = hashToken(input.refreshToken);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: { select: { id: true, email: true, isActive: true } } },
    });
    if (!stored) {
      throw new UnauthorizedException('Sesión inválida. Inicia sesión nuevamente.');
    }

    const now = new Date();
    if (stored.revokedAt !== null) {
      await this.prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      throw new UnauthorizedException('Tu sesión ya no es válida. Inicia sesión nuevamente.');
    }
    if (stored.expiresAt.getTime() <= now.getTime()) {
      throw new UnauthorizedException('Tu sesión expiró. Inicia sesión nuevamente.');
    }
    if (!stored.user.isActive) {
      await this.prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      throw new UnauthorizedException('Tu usuario está desactivado.');
    }

    const accessSecret = this.config.getOrThrow<string>('JWT_ACCESS_SECRET');
    const accessSeconds = parseDurationToSeconds(
      this.config.get<string>('JWT_ACCESS_EXPIRES_IN') ?? '15m',
      900,
    );
    const refreshSeconds = parseDurationToSeconds(
      this.config.get<string>('JWT_REFRESH_EXPIRES_IN') ?? '7d',
      604_800,
    );

    return this.prisma.$transaction(async (tx) => {
      const newRefreshToken = await this.jwtService.signAsync(
        { sub: stored.userId, jti: randomUUID(), type: 'refresh' } satisfies RefreshTokenPayload,
        { secret: refreshSecret, expiresIn: refreshSeconds },
      );
      const newHash = hashToken(newRefreshToken);

      // Solo una petición puede reclamar el token vigente: las concurrentes reciben 401.
      const claimed = await tx.refreshToken.updateMany({
        where: { id: stored.id, revokedAt: null },
        data: { revokedAt: now, replacedByTokenHash: newHash },
      });
      if (claimed.count === 0) {
        throw new UnauthorizedException('Tu sesión ya no es válida. Inicia sesión nuevamente.');
      }

      await tx.refreshToken.create({
        data: {
          userId: stored.userId,
          tokenHash: newHash,
          expiresAt: new Date(Date.now() + refreshSeconds * 1000),
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
      });

      const accessToken = await this.jwtService.signAsync(
        { sub: stored.userId, email: stored.user.email, type: 'staff' } satisfies AccessTokenPayload,
        { secret: accessSecret, expiresIn: accessSeconds },
      );

      return {
        accessToken,
        refreshToken: newRefreshToken,
        tokenType: 'Bearer' as const,
        expiresIn: accessSeconds,
      };
    });
  }

  /**
   * Cierra la sesión actual: revoca el refresh token indicado o, si no se
   * envía, todas las sesiones activas del usuario.
   */
  async logout(
    user: AuthUser,
    input: LogoutInput,
    meta: RequestMeta,
  ): Promise<{ success: true }> {
    const now = new Date();
    if (input.refreshToken) {
      await this.prisma.refreshToken.updateMany({
        where: {
          userId: user.id,
          tokenHash: hashToken(input.refreshToken),
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
    } else {
      await this.prisma.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now },
      });
    }

    const event: LogoutEvent = {
      branchId: user.branchId,
      userId: user.id,
      name: user.name,
      email: user.email,
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    };
    this.eventEmitter.emit(DOMAIN_EVENTS.AUTH_LOGOUT, event);

    return { success: true };
  }

  /** Perfil del usuario autenticado y sus claves de permiso efectivas. */
  async me(user: AuthUser): Promise<MeResponse> {
    const record = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        email: true,
        name: true,
        roleId: true,
        preparationArea: true,
        isActive: true,
        autoGuidesEnabled: true,
        role: { select: { id: true, name: true, isSystem: true } },
        branches: {
          select: {
            branchId: true,
            isDefault: true,
            branch: { select: { id: true, name: true } },
          },
          orderBy: [{ isDefault: 'desc' }, { branchId: 'asc' }],
        },
      },
    });
    if (!record || !record.isActive) {
      throw new UnauthorizedException('Tu usuario está inactivo o ya no existe.');
    }

    return {
      id: record.id,
      email: record.email,
      name: record.name,
      roleId: record.roleId,
      role: record.role,
      preparationArea: record.preparationArea,
      isActive: record.isActive,
      autoGuidesEnabled: record.autoGuidesEnabled,
      branchId: user.branchId,
      branches: record.branches.map((membership) => ({
        id: membership.branch.id,
        name: membership.branch.name,
        isDefault: membership.isDefault,
      })),
      permissions: [...user.permissions],
    };
  }

  /** Crea el par de tokens (acceso + refresco) y guarda el hash del refresco. */
  private async issueTokenPair(
    userId: number,
    email: string,
    meta: RequestMeta,
    tx: Prisma.TransactionClient,
  ): Promise<AuthTokensResponse> {
    const accessSecret = this.config.getOrThrow<string>('JWT_ACCESS_SECRET');
    const refreshSecret = this.config.getOrThrow<string>('JWT_REFRESH_SECRET');
    const accessSeconds = parseDurationToSeconds(
      this.config.get<string>('JWT_ACCESS_EXPIRES_IN') ?? '15m',
      900,
    );
    const refreshSeconds = parseDurationToSeconds(
      this.config.get<string>('JWT_REFRESH_EXPIRES_IN') ?? '7d',
      604_800,
    );

    const accessToken = await this.jwtService.signAsync(
      { sub: userId, email, type: 'staff' } satisfies AccessTokenPayload,
      { secret: accessSecret, expiresIn: accessSeconds },
    );
    const refreshToken = await this.jwtService.signAsync(
      { sub: userId, jti: randomUUID(), type: 'refresh' } satisfies RefreshTokenPayload,
      { secret: refreshSecret, expiresIn: refreshSeconds },
    );

    await tx.refreshToken.create({
      data: {
        userId,
        tokenHash: hashToken(refreshToken),
        expiresAt: new Date(Date.now() + refreshSeconds * 1000),
        ip: meta.ip,
        deviceInfo: meta.deviceInfo,
      },
    });

    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer' as const,
      expiresIn: accessSeconds,
    };
  }

  private async verifyPassword(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  private async getDefaultBranchId(): Promise<number> {
    const branch = await this.prisma.branch.findFirst({
      where: { isActive: true },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    if (!branch) {
      throw new ServiceUnavailableException(
        'No hay un local activo configurado. Ejecuta el seed de la base de datos.',
      );
    }
    return branch.id;
  }

  private emitLoginFailed(
    payload: LoginFailedEvent & { reason: LoginFailureReason },
  ): void {
    this.eventEmitter.emit(DOMAIN_EVENTS.AUTH_LOGIN_FAILED, payload);
  }
}
