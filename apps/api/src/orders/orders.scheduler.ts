import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { OrdersService } from './orders.service';

/**
 * Vencimiento de pedidos activos: cada minuto anula los pedidos `POR_CONFIRMAR`
 * y `PENDIENTE` que superaron el TTL configurado por local
 * (`LocalSettings.pendingOrderTtlMinutes`), liberando la reserva blanda de stock.
 */
@Injectable()
export class OrdersScheduler {
  private readonly logger = new Logger(OrdersScheduler.name);
  private running = false;

  constructor(private readonly orders: OrdersService) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: 'pending-order-expiry' })
  async handleExpiry(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const expired = await this.orders.expireStaleOrders();
      if (expired > 0) {
        this.logger.log(`Vencimiento automático: ${expired} pedido(s) anulado(s).`);
      }
    } catch (error: unknown) {
      this.logger.error(
        'Falló el vencimiento automático de pedidos.',
        error instanceof Error ? error.stack : undefined,
      );
    } finally {
      this.running = false;
    }
  }
}
