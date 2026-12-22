import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { OrderItemEvent } from '../common/events/domain-events';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from './notifications.service';

/**
 * Escalamiento de pedidos pendientes: cada minuto busca pedidos `PENDIENTE`
 * que superaron `LocalSettings.pendingEscalationMinutes` sin ser aceptados y
 * avisa a los responsables de turno una sola vez (`OrderItem.escalatedAt`).
 */
@Injectable()
export class NotificationsScheduler {
  private readonly logger = new Logger(NotificationsScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async escalatePendingOrders(): Promise<void> {
    const settings = await this.prisma.localSettings.findMany({
      where: { pendingEscalationMinutes: { gt: 0 } },
      select: { branchId: true, pendingEscalationMinutes: true },
    });
    const now = Date.now();

    for (const setting of settings) {
      const threshold = new Date(now - setting.pendingEscalationMinutes * 60_000);
      const candidates = await this.prisma.orderItem.findMany({
        where: {
          status: 'PENDIENTE',
          escalatedAt: null,
          createdAt: { lte: threshold },
          session: { branchId: setting.branchId, closedAt: null },
        },
        select: {
          id: true,
          sessionId: true,
          checkId: true,
          productId: true,
          quantity: true,
          product: {
            select: {
              name: true,
              area: { select: { id: true, name: true, color: true } },
            },
          },
          session: {
            select: {
              tableId: true,
              table: { select: { number: true } },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
        take: 50,
      });

      for (const item of candidates) {
        const claimed = await this.prisma.orderItem.updateMany({
          where: { id: item.id, status: 'PENDIENTE', escalatedAt: null },
          data: { escalatedAt: new Date() },
        });
        if (claimed.count === 0) continue;

        const payload: OrderItemEvent = {
          branchId: setting.branchId,
          orderItemId: item.id,
          sessionId: item.sessionId,
          tableId: item.session.tableId,
          tableNumber: item.session.table.number,
          checkId: item.checkId,
          productId: item.productId,
          productName: item.product.name,
          quantity: item.quantity,
          area: item.product.area,
          status: 'PENDIENTE',
          occurredAt: new Date().toISOString(),
        };
        try {
          await this.notifications.notifyPendingEscalation(payload);
        } catch (error: unknown) {
          this.logger.warn(
            `No se pudo escalar el pedido #${item.id}: ${
              error instanceof Error ? error.message : 'error desconocido'
            }`,
          );
        }
      }
    }
  }
}
