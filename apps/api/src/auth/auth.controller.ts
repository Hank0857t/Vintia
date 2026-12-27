import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import {
  loginSchema,
  logoutSchema,
  refreshTokenSchema,
  uploadAvatarSchema,
  updateProfileSchema,
  type LoginInput,
  type LogoutInput,
  type RefreshTokenInput,
  type UploadAvatarInput,
  type UpdateProfileInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { Public } from '../common/decorators/public.decorator';
import { RequestMetaParam } from '../common/decorators/request-meta.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  AuthService,
  type AuthTokensResponse,
  type MeResponse,
} from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** Login del personal. Limitado a 10 intentos por minuto y por IP. */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  login(
    @Body(new ZodValidationPipe(loginSchema)) body: LoginInput,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<AuthTokensResponse> {
    return this.auth.login(body, meta);
  }

  /** Renueva el token de acceso usando el refresh token (con rotación). */
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  refresh(
    @Body(new ZodValidationPipe(refreshTokenSchema)) body: RefreshTokenInput,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<AuthTokensResponse> {
    return this.auth.refresh(body, meta);
  }

  /** Revoca el refresh token actual (o todas las sesiones si no se envía). */
  @Post('logout')
  @HttpCode(200)
  logout(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(logoutSchema)) body: LogoutInput,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<{ success: true }> {
    return this.auth.logout(user, body, meta);
  }

  /** Usuario autenticado y sus claves de permiso efectivas. */
  @Get('me')
  me(@CurrentUser() user: AuthUser): Promise<MeResponse> {
    return this.auth.me(user);
  }

  /** Edita el nombre o correo del propio perfil. */
  @Patch('me')
  @Idempotent()
  updateMe(
    @Body(new ZodValidationPipe(updateProfileSchema)) body: UpdateProfileInput,
    @CurrentUser() user: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<MeResponse> {
    return this.auth.updateProfile(user, body, meta);
  }

  /** Sube o reemplaza la foto de perfil (PNG, JPG, WebP o GIF, máx. 2 MB). */
  @Post('me/avatar')
  @HttpCode(200)
  @Idempotent()
  uploadAvatar(
    @Body(new ZodValidationPipe(uploadAvatarSchema)) body: UploadAvatarInput,
    @CurrentUser() user: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<MeResponse> {
    return this.auth.uploadAvatar(user, body, meta);
  }

  /** Quita la foto de perfil. */
  @Delete('me/avatar')
  @Idempotent()
  removeAvatar(
    @CurrentUser() user: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<MeResponse> {
    return this.auth.removeAvatar(user, meta);
  }
}

@Controller('uploads/avatars')
@Public()
export class AvatarImagesController {
  constructor(private readonly auth: AuthService) {}

  @Get(':filename')
  async getAvatar(
    @Param('filename') filename: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.auth.readAvatarFile(filename);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    return new StreamableFile(file.data);
  }
}
