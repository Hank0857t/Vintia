import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Post,
} from '@nestjs/common';
import {
  PERMISSIONS,
  pushSubscriptionSchema,
  pushUnsubscribeSchema,
  type PushSubscriptionInput,
  type PushUnsubscribeInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { RequestMetaParam } from '../common/decorators/request-meta.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { WebPushService } from './web-push.service';

@Controller('notificaciones')
export class NotificationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly webPush: WebPushService,
  ) {}

  @Get('estado')
  @RequirePermissions(PERMISSIONS.notificaciones.pedidos.recibir)
  async status(
    @CurrentUser() actor: AuthUser,
  ): Promise<{ enabled: boolean; publicKey: string | null; subscriptions: number }> {
    const subscriptions = await this.prisma.pushSubscription.count({
      where: { userId: actor.id, isActive: true },
    });
    return { ...this.webPush.getConfig(), subscriptions };
  }

  @Post('suscripciones')
  @RequirePermissions(PERMISSIONS.notificaciones.pedidos.recibir)
  @Idempotent()
  async subscribe(
    @Body(new ZodValidationPipe(pushSubscriptionSchema)) body: PushSubscriptionInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<{ success: true; endpoint: string }> {
    const data = {
      userId: actor.id,
      deviceId: body.deviceId,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
      userAgent: meta.deviceInfo ? meta.deviceInfo.slice(0, 255) : null,
      isActive: true,
      lastUsedAt: new Date(),
    };
    await this.prisma.pushSubscription.upsert({
      where: { endpoint: body.endpoint },
      update: data,
      create: { ...data, endpoint: body.endpoint },
    });
    return { success: true, endpoint: body.endpoint };
  }

  @Delete('suscripciones')
  @RequirePermissions(PERMISSIONS.notificaciones.pedidos.recibir)
  @Idempotent()
  @HttpCode(200)
  async unsubscribe(
    @Body(new ZodValidationPipe(pushUnsubscribeSchema)) body: PushUnsubscribeInput,
    @CurrentUser() actor: AuthUser,
  ): Promise<{ success: true }> {
    await this.prisma.pushSubscription.deleteMany({
      where: { endpoint: body.endpoint, userId: actor.id },
    });
    return { success: true };
  }
}
