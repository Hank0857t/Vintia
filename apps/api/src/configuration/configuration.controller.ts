import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  PERMISSIONS,
  updateLocalSettingsSchema,
  uploadBrandLogoSchema,
  uploadLoginImageSchema,
  type UpdateLocalSettingsInput,
  type UploadBrandLogoInput,
  type UploadLoginImageInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { Public } from '../common/decorators/public.decorator';
import { RequestMetaParam } from '../common/decorators/request-meta.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  ConfigurationService,
  type LocalSettingsResponse,
} from './configuration.service';

@Controller('configuracion/local')
@RequirePermissions(PERMISSIONS.configuracion.local.editar)
export class ConfigurationController {
  constructor(private readonly configuration: ConfigurationService) {}

  @Get()
  getLocal(@CurrentUser() actor: AuthUser): Promise<LocalSettingsResponse> {
    return this.configuration.getLocal(actor);
  }

  @Patch()
  @Idempotent()
  updateLocal(
    @Body(new ZodValidationPipe(updateLocalSettingsSchema)) body: UpdateLocalSettingsInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<LocalSettingsResponse> {
    return this.configuration.updateLocal(body, actor, meta);
  }

  @Post('logo')
  @HttpCode(200)
  @Idempotent()
  uploadLogo(
    @Body(new ZodValidationPipe(uploadBrandLogoSchema)) body: UploadBrandLogoInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<LocalSettingsResponse> {
    return this.configuration.uploadLogo(body, actor, meta);
  }

  @Post('login-image')
  @HttpCode(200)
  @Idempotent()
  uploadLoginImage(
    @Body(new ZodValidationPipe(uploadLoginImageSchema)) body: UploadLoginImageInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<LocalSettingsResponse> {
    return this.configuration.uploadLoginImage(body, actor, meta);
  }
}

@Controller('uploads/branding')
@Public()
export class BrandingController {
  constructor(private readonly configuration: ConfigurationService) {}

  @Get(':filename')
  async getLogo(
    @Param('filename') filename: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.configuration.readLogoFile(filename);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    return new StreamableFile(file.data);
  }
}
