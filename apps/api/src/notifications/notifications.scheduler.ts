import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DOMAIN_EVENTS, type OrderItemEvent } from '../common/events/domain-events';
import { OutboxService } from '../common/outbox/outbox.service';
import { RedisService } from '../common/redis/redis.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Escalamiento de pedidos pendientes: cada minuto busca pedidos `PENDIENTE`
 * que superaron `LocalSettings.pendingEscalationMinutes` sin ser aceptados y
 * avisa a los responsables de turno una sola vez (`OrderItem.escalatedAt`).
 */
@Injectable()
export class NotificationsScheduler {
  private readonly logger = new Logger(NotificationsScheduler.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly redis: RedisService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async escalatePendingOrders(): Promise<void> {
    if (this.running) return;
    const bucket = Math.floor(Date.now() / 60_000);
    if (!(await this.redis.tryAcquireLock(`vintia:cron:notify-escalation:${bucket}`, 90_000))) return;
    this.running = true;
    try {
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
          presentationName: true,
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
        const escalatedAt = new Date();
        const payload: OrderItemEvent = {
          branchId: setting.branchId,
          orderItemId: item.id,
          sessionId: item.sessionId,
          tableId: item.session.tableId,
          tableNumber: item.session.table.number,
          checkId: item.checkId,
          productId: item.productId,
          productName: item.product.name,
          presentationName: item.presentationName,
          quantity: Number(item.quantity),
          area: item.product.area,
          status: 'PENDIENTE',
          occurredAt: escalatedAt.toISOString(),
        };
        try {
          await this.prisma.$transaction(async (tx) => {
            const claimed = await tx.orderItem.updateMany({
              where: { id: item.id, status: 'PENDIENTE', escalatedAt: null },
              data: { escalatedAt },
            });
            if (claimed.count === 0) return;
            await this.outbox.enqueueInTx(tx, DOMAIN_EVENTS.ORDER_ITEM_ESCALATED, payload);
          });
        } catch (error: unknown) {
          this.logger.warn(
            `No se pudo encolar el escalamiento del pedido #${item.id}: ${
              error instanceof Error ? error.message : 'error desconocido'
            }`,
          );
        }
      }
    }
    } finally {
      this.running = false;
    }
  }
}
