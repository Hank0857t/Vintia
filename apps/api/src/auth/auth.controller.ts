import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  loginSchema,
  logoutSchema,
  refreshTokenSchema,
  type LoginInput,
  type LogoutInput,
  type RefreshTokenInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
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
}
