import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import argon2 from 'argon2';
import type {
  ClockMethod,
  TaxAffectation,
  WorkAreaRef,
  LoginInput,
  LogoutInput,
  PermissionKey,
  RefreshTokenInput,
  UploadAvatarInput,
  UpdateProfileInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import type {
  AccessTokenPayload,
  RefreshTokenPayload,
} from '../common/auth/token-payloads';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import {
  imageContentTypeForFilename,
  parseImageDataUrl,
} from '../common/image-data-url';
import { normalizeImage } from '../common/image-processor';
import { formatRate } from '../common/money';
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
  avatarUrl: string | null;
  roleId: number;
  role: { id: number; name: string; isSystem: boolean };
  workArea: WorkAreaRef | null;
  isActive: boolean;
  autoGuidesEnabled: boolean;
  branchId: number;
  branches: Array<{ id: number; name: string; isDefault: boolean }>;
  permissions: PermissionKey[];
  /** Ajustes del local necesarios en la UI (marca, IGV por defecto, marcación, guías). */
  settings: {
    brandName: string;
    logoUrl: string | null;
    primaryColor: string;
    taxRate: string;
    defaultTaxAffectation: TaxAffectation;
    activeClockMethods: ClockMethod[];
    autoGuidesEnabled: boolean;
    ticketPaperWidth: number;
    autoPrintTicket: boolean;
  };
}

/** Intentos fallidos consecutivos antes de bloquear temporalmente la cuenta. */
const MAX_FAILED_ATTEMPTS = 5;
/** Minutos de bloqueo temporal tras superar los intentos fallidos. */
const LOCK_MINUTES = 15;

export const AVATAR_URL_PREFIX = '/api/uploads/avatars/';

function avatarsDir(): string {
  return join(process.cwd(), 'storage', 'avatars');
}

function avatarFilenameFromUrl(url: string): string | null {
  if (!url.startsWith(AVATAR_URL_PREFIX)) return null;
  const filename = url.slice(AVATAR_URL_PREFIX.length);
  if (!/^[A-Za-z0-9._-]+$/.test(filename) || filename.includes('..')) return null;
  return filename;
}

type LoginFailureReason = 'user_not_found' | 'bad_password' | 'locked' | 'inactive';

interface LoginAuditUser {
  id: number;
  name: string;
  email: string;
}

type LoginOutcome =
  | { kind: 'ok'; tokens: AuthTokensResponse }
  | { kind: 'locked'; lockedUntil: Date }
  | { kind: 'inactive' };

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly activity: ActivityService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'refresh-token-cleanup' })
  async cleanupExpiredRefreshTokens(): Promise<void> {
    await this.prisma.refreshToken.deleteMany({
      where: { expiresAt: { lte: new Date() } },
    });
  }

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
      await this.recordLoginFailure(null, email, branchId, 'user_not_found', meta);
      // Mismo mensaje que contraseña incorrecta para no revelar si el correo existe.
      throw new UnauthorizedException('Correo o contraseña incorrectos.');
    }

    const logBranchId = user.branches[0]?.branchId ?? (await this.getDefaultBranchId());
    const now = new Date();

    if (user.lockedUntil && user.lockedUntil.getTime() > now.getTime()) {
      await this.recordLoginFailure(user, email, logBranchId, 'locked', meta);
      throw new UnauthorizedException(this.lockedMessage(user.lockedUntil, now));
    }

    const passwordValid = await this.verifyPassword(user.passwordHash, input.password);
    if (!passwordValid) {
      const result = await this.registerFailedAttempt(user, logBranchId, now, meta);
      if (result.alreadyLocked && result.lockedUntil) {
        throw new UnauthorizedException(this.lockedMessage(result.lockedUntil, now));
      }
      throw new UnauthorizedException('Correo o contraseña incorrectos.');
    }

    const outcome = await this.prisma.$transaction(async (tx): Promise<LoginOutcome> => {
      // Serializa contra intentos fallidos concurrentes que puedan estar bloqueando la cuenta.
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR UPDATE`;
      const fresh = await tx.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { lockedUntil: true, isActive: true },
      });
      if (fresh.lockedUntil && fresh.lockedUntil.getTime() > now.getTime()) {
        await this.recordLoginFailure(user, email, logBranchId, 'locked', meta, tx);
        return { kind: 'locked', lockedUntil: fresh.lockedUntil };
      }
      if (!fresh.isActive) {
        await this.recordLoginFailure(user, email, logBranchId, 'inactive', meta, tx);
        return { kind: 'inactive' };
      }

      await tx.user.update({
        where: { id: user.id },
        data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: now },
      });
      const tokens = await this.issueTokenPair(user.id, user.email, meta, tx);
      await this.activity.record(
        {
          branchId: logBranchId,
          actorType: 'USER',
          actorId: String(user.id),
          actorName: user.name,
          action: 'auth.login',
          entityType: 'User',
          entityId: String(user.id),
          metadata: { email: user.email, result: 'ok' },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );
      return { kind: 'ok', tokens };
    });

    if (outcome.kind === 'locked') {
      throw new UnauthorizedException(this.lockedMessage(outcome.lockedUntil, now));
    }
    if (outcome.kind === 'inactive') {
      throw new UnauthorizedException('Tu usuario está desactivado. Contacta al administrador.');
    }
    return outcome.tokens;
  }

  /**
   * Rota el refresh token: el token presentado se marca como revocado y
   * reemplazado por uno nuevo. Si se presenta un token ya revocado (posible
   * robo/reuso), se revoca solo su cadena de reemplazos (descendientes); las
   * sesiones nuevas e independientes del mismo usuario no se tocan.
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
      // Reuso de un refresh ya rotado: solo se revoca su cadena (descendientes),
      // no las sesiones nuevas e independientes del mismo usuario.
      await this.revokeDescendantTokens(stored.replacedByTokenHash, now);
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
      this.config.get<string>('JWT_REFRESH_EXPIRES_IN') ?? '3d',
      259_200,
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
        {
          sub: stored.userId,
          email: stored.user.email,
          type: 'staff',
          issuedAtMs: Date.now(),
        } satisfies AccessTokenPayload,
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
   * envía, todas las sesiones activas del usuario. En ambos casos invalida los
   * tokens de acceso ya emitidos (`tokensValidAfter`); las demás sesiones que
   * sigan con su refresh vigente pueden renovar el acceso.
   */
  async logout(
    user: AuthUser,
    input: LogoutInput,
    meta: RequestMeta,
  ): Promise<{ success: true }> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      if (input.refreshToken) {
        await tx.refreshToken.updateMany({
          where: {
            userId: user.id,
            tokenHash: hashToken(input.refreshToken),
            revokedAt: null,
          },
          data: { revokedAt: now },
        });
      } else {
        await tx.refreshToken.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: now },
        });
      }
      await tx.user.update({
        where: { id: user.id },
        data: { tokensValidAfter: now },
      });
      await this.activity.record(
        {
          branchId: user.branchId,
          actorType: 'USER',
          actorId: String(user.id),
          actorName: user.name,
          action: 'auth.logout',
          entityType: 'User',
          entityId: String(user.id),
          metadata: { email: user.email },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );
    });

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
        avatarUrl: true,
        roleId: true,
        workArea: { select: { id: true, name: true } },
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
    const branch = await this.prisma.branch.findUnique({
      where: { id: user.branchId },
      select: {
        name: true,
        settings: {
          select: {
            businessName: true,
            tradeName: true,
            logoUrl: true,
            primaryColor: true,
            taxRate: true,
            defaultTaxAffectation: true,
            activeClockMethods: true,
            autoGuidesEnabled: true,
            ticketPaperWidth: true,
            autoPrintTicket: true,
          },
        },
      },
    });
    const settings = branch?.settings;

    return {
      id: record.id,
      email: record.email,
      name: record.name,
      avatarUrl: record.avatarUrl,
      roleId: record.roleId,
      role: record.role,
      workArea: record.workArea,
      isActive: record.isActive,
      autoGuidesEnabled: record.autoGuidesEnabled,
      branchId: user.branchId,
      branches: record.branches.map((membership) => ({
        id: membership.branch.id,
        name: membership.branch.name,
        isDefault: membership.isDefault,
      })),
      permissions: [...user.permissions],
      settings: {
        brandName:
          settings?.tradeName?.trim() ||
          settings?.businessName?.trim() ||
          branch?.name ||
          'Vintia',
        logoUrl: settings?.logoUrl ?? null,
        primaryColor: settings?.primaryColor ?? '#f59e0b',
        taxRate: formatRate(settings?.taxRate ?? new Prisma.Decimal(18)),
        defaultTaxAffectation: settings?.defaultTaxAffectation ?? 'EXONERADO',
        activeClockMethods: settings?.activeClockMethods ?? ['APP'],
        autoGuidesEnabled: settings?.autoGuidesEnabled ?? true,
        ticketPaperWidth: settings?.ticketPaperWidth ?? 80,
        autoPrintTicket: settings?.autoPrintTicket ?? true,
      },
    };
  }

  /** Actualiza el nombre o correo del propio usuario autenticado. */
  async updateProfile(
    actor: AuthUser,
    input: UpdateProfileInput,
    meta: RequestMeta,
  ): Promise<MeResponse> {
    const nextEmail = input.email !== undefined ? input.email.trim().toLowerCase() : undefined;
    const nextName = input.name !== undefined ? input.name.trim() : undefined;

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${actor.id} FOR UPDATE`;
      const existing = await tx.user.findUnique({
        where: { id: actor.id },
        select: { id: true, name: true, email: true },
      });
      if (!existing) {
        throw new UnauthorizedException('Tu usuario está inactivo o ya no existe.');
      }

      if (nextEmail !== undefined && nextEmail !== existing.email.toLowerCase()) {
        const duplicate = await tx.user.findFirst({
          where: {
            email: { equals: nextEmail, mode: 'insensitive' },
            id: { not: actor.id },
          },
          select: { id: true },
        });
        if (duplicate) {
          throw new ConflictException('Ya existe un usuario con ese correo electrónico.');
        }
      }

      const name = nextName ?? existing.name;
      const email = nextEmail ?? existing.email;
      const changedFields: string[] = [];
      if (name !== existing.name) changedFields.push('name');
      if (email !== existing.email) changedFields.push('email');
      if (changedFields.length === 0) return;

      await tx.user.update({
        where: { id: actor.id },
        data: {
          ...(name !== existing.name ? { name } : {}),
          ...(email !== existing.email ? { email } : {}),
        },
      });
      await this.activity.record(
        {
          branchId: actor.branchId,
          actorType: 'USER',
          actorId: String(actor.id),
          actorName: actor.name,
          action: 'user.updated',
          entityType: 'User',
          entityId: String(actor.id),
          metadata: {
            self: true,
            email,
            name,
            changedFields,
            before: { name: existing.name, email: existing.email },
          },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );
    });

    return this.me(actor);
  }

  /** Sube o reemplaza la foto de perfil del usuario autenticado. */
  async uploadAvatar(
    actor: AuthUser,
    input: UploadAvatarInput,
    meta: RequestMeta,
  ): Promise<MeResponse> {
    const parsed = parseImageDataUrl(input.dataUrl, 'foto');
    const { extension } = parsed;
    const bytes = await normalizeImage(parsed.bytes, parsed.format, 'avatar', input.crop ?? null);
    const dir = avatarsDir();
    await mkdir(dir, { recursive: true });
    const filename = `${actor.id}-${randomBytes(8).toString('hex')}.${extension}`;
    const target = join(dir, filename);
    await writeFile(target, bytes);
    let previousUrl: string | null = null;

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${actor.id} FOR UPDATE`;
        const existing = await tx.user.findUnique({
          where: { id: actor.id },
          select: { id: true, name: true, avatarUrl: true },
        });
        if (!existing) {
          throw new UnauthorizedException('Tu usuario está inactivo o ya no existe.');
        }
        previousUrl = existing.avatarUrl;
        const avatarUrl = `${AVATAR_URL_PREFIX}${filename}`;
        await tx.user.update({ where: { id: actor.id }, data: { avatarUrl } });
        await this.activity.record(
          {
            branchId: actor.branchId,
            actorType: 'USER',
            actorId: String(actor.id),
            actorName: actor.name,
            action: 'user.avatar_updated',
            entityType: 'User',
            entityId: String(actor.id),
            metadata: { name: existing.name, avatarUrl },
            ip: meta.ip,
            deviceInfo: meta.deviceInfo,
          },
          tx,
        );
      });
      if (previousUrl) await this.deleteAvatarFile(previousUrl);
      return this.me(actor);
    } catch (error: unknown) {
      await unlink(target).catch(() => undefined);
      throw error;
    }
  }

  /** Quita la foto de perfil del usuario autenticado. */
  async removeAvatar(actor: AuthUser, meta: RequestMeta): Promise<MeResponse> {
    const previousUrl = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${actor.id} FOR UPDATE`;
      const existing = await tx.user.findUnique({
        where: { id: actor.id },
        select: { id: true, name: true, avatarUrl: true },
      });
      if (!existing) {
        throw new UnauthorizedException('Tu usuario está inactivo o ya no existe.');
      }
      if (!existing.avatarUrl) return null;
      await tx.user.update({ where: { id: actor.id }, data: { avatarUrl: null } });
      await this.activity.record(
        {
          branchId: actor.branchId,
          actorType: 'USER',
          actorId: String(actor.id),
          actorName: actor.name,
          action: 'user.avatar_removed',
          entityType: 'User',
          entityId: String(actor.id),
          metadata: { name: existing.name },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );
      return existing.avatarUrl;
    });
    if (previousUrl) await this.deleteAvatarFile(previousUrl);
    return this.me(actor);
  }

  async readAvatarFile(filename: string): Promise<{ data: Buffer; contentType: string }> {
    if (!/^[A-Za-z0-9._-]+$/.test(filename) || filename.includes('..')) {
      throw new NotFoundException('La foto no existe.');
    }
    const contentType = imageContentTypeForFilename(filename);
    if (!contentType) throw new NotFoundException('La foto no existe.');
    try {
      const data = await readFile(join(avatarsDir(), filename));
      return { data, contentType };
    } catch {
      throw new NotFoundException('La foto no existe.');
    }
  }

  private async deleteAvatarFile(avatarUrl: string): Promise<void> {
    const filename = avatarFilenameFromUrl(avatarUrl);
    if (!filename) return;
    await unlink(join(avatarsDir(), filename)).catch(() => undefined);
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
      this.config.get<string>('JWT_REFRESH_EXPIRES_IN') ?? '3d',
      259_200,
    );

    const accessToken = await this.jwtService.signAsync(
      {
        sub: userId,
        email,
        type: 'staff',
        issuedAtMs: Date.now(),
      } satisfies AccessTokenPayload,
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

  private lockedMessage(lockedUntil: Date, now: Date): string {
    const remainingMinutes = Math.max(
      1,
      Math.ceil((lockedUntil.getTime() - now.getTime()) / 60_000),
    );
    return `Demasiados intentos fallidos. Tu cuenta está bloqueada temporalmente; intenta de nuevo en ${remainingMinutes} minuto(s).`;
  }

  /**
   * Registra un intento fallido de forma atómica (fila del usuario bloqueada):
   * los intentos concurrentes se serializan y no se pierde ninguno. El registro
   * de auditoría se escribe en la misma transacción.
   */
  private async registerFailedAttempt(
    user: LoginAuditUser,
    branchId: number,
    now: Date,
    meta: RequestMeta,
  ): Promise<{ alreadyLocked: boolean; lockedUntil: Date | null; attempts: number }> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR UPDATE`;
      const current = await tx.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { failedLoginAttempts: true, lockedUntil: true },
      });
      if (current.lockedUntil && current.lockedUntil.getTime() > now.getTime()) {
        await this.recordLoginFailure(user, user.email, branchId, 'locked', meta, tx);
        return {
          alreadyLocked: true,
          lockedUntil: current.lockedUntil,
          attempts: current.failedLoginAttempts,
        };
      }
      const attempts = current.failedLoginAttempts + 1;
      if (attempts >= MAX_FAILED_ATTEMPTS) {
        const lockedUntil = new Date(now.getTime() + LOCK_MINUTES * 60_000);
        await tx.user.update({
          where: { id: user.id },
          data: { failedLoginAttempts: 0, lockedUntil },
        });
        await this.recordLoginFailure(user, user.email, branchId, 'bad_password', meta, tx);
        return { alreadyLocked: false, lockedUntil, attempts };
      }
      await tx.user.update({
        where: { id: user.id },
        data: { failedLoginAttempts: attempts },
      });
      await this.recordLoginFailure(user, user.email, branchId, 'bad_password', meta, tx);
      return { alreadyLocked: false, lockedUntil: null, attempts };
    });
  }

  private async recordLoginFailure(
    user: LoginAuditUser | null,
    email: string,
    branchId: number,
    reason: LoginFailureReason,
    meta: RequestMeta,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const entry: ActivityRecordInput = {
      branchId,
      actorType: 'USER',
      actorId: user ? String(user.id) : null,
      actorName: user ? user.name : 'Usuario desconocido',
      action: 'auth.login.failed',
      entityType: 'User',
      entityId: user ? String(user.id) : email,
      metadata: { email, reason },
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    };
    await this.activity.record(entry, tx);
  }

  /**
   * Revoca los refresh tokens que descienden del token reemplazado indicado.
   * Bloquea cada fila (`FOR UPDATE`) para no perder de vista una rotación
   * concurrente que esté reemplazando el token en ese instante.
   */
  private async revokeDescendantTokens(startHash: string | null, now: Date): Promise<void> {
    if (!startHash) return;
    await this.prisma.$transaction(async (tx) => {
      let hash: string | null = startHash;
      const visited = new Set<string>();
      while (hash && !visited.has(hash)) {
        visited.add(hash);
        type ChainRow = {
          id: number;
          revokedAt: Date | null;
          replacedByTokenHash: string | null;
        };
        const rows: ChainRow[] = await tx.$queryRaw<ChainRow[]>`
          SELECT "id", "revokedAt", "replacedByTokenHash"
          FROM "RefreshToken"
          WHERE "tokenHash" = ${hash}
          FOR UPDATE
        `;
        const token: ChainRow | undefined = rows[0];
        if (!token) break;
        if (token.revokedAt === null) {
          await tx.refreshToken.updateMany({
            where: { id: token.id, revokedAt: null },
            data: { revokedAt: now },
          });
        }
        hash = token.replacedByTokenHash;
      }
    });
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
}
