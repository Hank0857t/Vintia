import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import webpush from 'web-push';
import { PrismaService } from '../prisma/prisma.service';

export interface PushNotification {
  title: string;
  body: string;
  data: {
    url: string;
    orderItemId?: number;
    sessionId?: number;
    tableId?: number;
    checkId?: number;
    event?: string;
  };
  tag?: string;
}

export interface WebPushConfig {
  enabled: boolean;
  publicKey: string | null;
}

interface PushSubscriptionRow {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * Canal Web Push con VAPID (`web-push`). Si faltan las claves en `.env`, el
 * canal queda deshabilitado sin romper WebSocket ni el resto de la API.
 * Las suscripciones inválidas (404/410) se eliminan al detectarse.
 */
@Injectable()
export class WebPushService {
  private readonly logger = new Logger(WebPushService.name);
  private readonly enabled: boolean;
  private readonly publicKey: string | null;

  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    const subject = (config.get<string>('VAPID_SUBJECT') ?? '').trim();
    const publicKey = (config.get<string>('VAPID_PUBLIC_KEY') ?? '').trim();
    const privateKey = (config.get<string>('VAPID_PRIVATE_KEY') ?? '').trim();

    if (subject.length > 0 && publicKey.length > 0 && privateKey.length > 0) {
      webpush.setVapidDetails(subject, publicKey, privateKey);
      this.enabled = true;
      this.publicKey = publicKey;
    } else {
      this.enabled = false;
      this.publicKey = null;
      this.logger.warn('Web Push deshabilitado: faltan VAPID_SUBJECT/VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY.');
    }
  }

  getConfig(): WebPushConfig {
    return { enabled: this.enabled, publicKey: this.publicKey };
  }

  async sendToUsers(userIds: readonly number[], notification: PushNotification): Promise<number> {
    if (!this.enabled || userIds.length === 0) return 0;

    const subscriptions: PushSubscriptionRow[] = await this.prisma.pushSubscription.findMany({
      where: { userId: { in: [...userIds] }, isActive: true },
      select: { id: true, endpoint: true, p256dh: true, auth: true },
    });

    let sent = 0;
    const invalidIds: number[] = [];
    for (const subscription of subscriptions) {
      try {
        await webpush.sendNotification(
          {
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth },
          },
          JSON.stringify({
            title: notification.title,
            body: notification.body,
            data: notification.data,
            tag: notification.tag,
          }),
          { TTL: 120, urgency: 'high' },
        );
        sent += 1;
        await this.prisma.pushSubscription.update({
          where: { id: subscription.id },
          data: { lastUsedAt: new Date() },
        });
      } catch (error: unknown) {
        const statusCode =
          typeof error === 'object' && error !== null && 'statusCode' in error
            ? Number((error as { statusCode?: unknown }).statusCode)
            : null;
        if (statusCode === 404 || statusCode === 410) {
          invalidIds.push(subscription.id);
        } else {
          this.logger.warn(
            `Error enviando Web Push a suscripción #${subscription.id} (status=${statusCode ?? 'sin código'}).`,
          );
        }
      }
    }

    if (invalidIds.length > 0) {
      await this.prisma.pushSubscription.deleteMany({ where: { id: { in: invalidIds } } });
      this.logger.log(`Suscripciones Push inválidas eliminadas: ${invalidIds.length}.`);
    }
    return sent;
  }
}
