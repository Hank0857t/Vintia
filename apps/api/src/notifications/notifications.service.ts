import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { PERMISSIONS } from '@vintia/shared';
import {
  DOMAIN_EVENTS,
  type AttendanceDutyChangedEvent,
  type CheckPaidEvent,
  type CustomerDebtReminderEvent,
  type OrderItemEvent,
  type RouletteSpunEvent,
  type TableOpenRequestEvent,
  type TableSessionEvent,
} from '../common/events/domain-events';
import { PrismaService } from '../prisma/prisma.service';
import { OrderRecipientsService } from './order-recipients.service';
import { RealtimeGateway } from './realtime.gateway';
import { WebPushService, type PushNotification } from './web-push.service';

export interface NotificationMessage {
  event: string;
  title: string;
  body: string;
  data: Record<string, string | number | null>;
}

/** Canal intercambiable (WebSocket ahora, Web Push ahora, FCM a futuro). */
export interface NotificationChannel {
  readonly name: string;
  send(userIds: readonly number[], notification: PushNotification, message: NotificationMessage): Promise<void>;
}

/**
 * Orquesta eventos de dominio hacia tiempo real y notificaciones:
 * - Emite los eventos de pedidos/mesas a las salas de personal y de sesión.
 * - Para pedidos nuevos confirmados (`order.item.created`) calcula los
 *   destinatarios por turno/permiso/área y reparte la alerta por los canales
 *   registrados (WebSocket + Web Push).
 * - El escalamiento de pendientes lo dispara `NotificationsScheduler`.
 */
@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);
  private readonly channels: NotificationChannel[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly recipients: OrderRecipientsService,
    private readonly gateway: RealtimeGateway,
    private readonly webPush: WebPushService,
  ) {
    const websocketChannel: NotificationChannel = {
      name: 'websocket',
      send: (userIds, _push, message) => {
        this.gateway.emitToUsers(userIds, 'notification', message);
        return Promise.resolve();
      },
    };
    const webPushChannel: NotificationChannel = {
      name: 'webpush',
      send: (userIds, push) => this.webPush.sendToUsers(userIds, push).then(() => undefined),
    };
    this.channels = [websocketChannel, webPushChannel];
  }

  // ------------------------------------------------------------------
  // Tiempo real (salas de personal y de sesión de mesa)
  // ------------------------------------------------------------------

  @OnEvent(DOMAIN_EVENTS.ORDER_ITEM_CONFIRMATION_REQUESTED)
  handleOrderConfirmationRequested(payload: OrderItemEvent): void {
    this.broadcastOrderEvent(DOMAIN_EVENTS.ORDER_ITEM_CONFIRMATION_REQUESTED, payload);
  }

  @OnEvent(DOMAIN_EVENTS.ORDER_ITEM_CONFIRMED)
  handleOrderConfirmed(payload: OrderItemEvent): void {
    this.broadcastOrderEvent(DOMAIN_EVENTS.ORDER_ITEM_CONFIRMED, payload);
  }

  @OnEvent(DOMAIN_EVENTS.ORDER_ITEM_ACCEPTED)
  handleOrderAccepted(payload: OrderItemEvent): void {
    this.broadcastOrderEvent(DOMAIN_EVENTS.ORDER_ITEM_ACCEPTED, payload);
  }

  @OnEvent(DOMAIN_EVENTS.ORDER_ITEM_RELEASED)
  handleOrderReleased(payload: OrderItemEvent): void {
    this.broadcastOrderEvent(DOMAIN_EVENTS.ORDER_ITEM_RELEASED, payload);
  }

  @OnEvent(DOMAIN_EVENTS.ORDER_ITEM_REASSIGNED)
  handleOrderReassigned(payload: OrderItemEvent): void {
    this.broadcastOrderEvent(DOMAIN_EVENTS.ORDER_ITEM_REASSIGNED, payload);
  }

  @OnEvent(DOMAIN_EVENTS.ORDER_ITEM_PREPARING)
  handleOrderPreparing(payload: OrderItemEvent): void {
    this.broadcastOrderEvent(DOMAIN_EVENTS.ORDER_ITEM_PREPARING, payload);
  }

  @OnEvent(DOMAIN_EVENTS.ORDER_ITEM_READY)
  handleOrderReady(payload: OrderItemEvent): void {
    this.broadcastOrderEvent(DOMAIN_EVENTS.ORDER_ITEM_READY, payload);
  }

  @OnEvent(DOMAIN_EVENTS.ORDER_ITEM_DELIVERED)
  handleOrderDelivered(payload: OrderItemEvent): void {
    this.broadcastOrderEvent(DOMAIN_EVENTS.ORDER_ITEM_DELIVERED, payload);
  }

  @OnEvent(DOMAIN_EVENTS.ORDER_ITEM_DELIVERY_REVERTED)
  handleOrderDeliveryReverted(payload: OrderItemEvent): void {
    this.broadcastOrderEvent(DOMAIN_EVENTS.ORDER_ITEM_DELIVERY_REVERTED, payload);
  }

  @OnEvent(DOMAIN_EVENTS.ORDER_ITEM_CANCELLED)
  handleOrderCancelled(payload: OrderItemEvent): void {
    this.broadcastOrderEvent(DOMAIN_EVENTS.ORDER_ITEM_CANCELLED, payload);
  }

  @OnEvent(DOMAIN_EVENTS.ORDER_ITEM_ESCALATED)
  async handleOrderItemEscalated(payload: OrderItemEvent): Promise<void> {
    await this.notifyPendingEscalation(payload);
  }

  @OnEvent(DOMAIN_EVENTS.TABLE_SESSION_OPENED)
  handleSessionOpened(payload: TableSessionEvent): void {
    this.gateway.broadcastToBranchStaff(payload.branchId, DOMAIN_EVENTS.TABLE_SESSION_OPENED, payload);
    this.gateway.broadcastToSession(payload.sessionId, DOMAIN_EVENTS.TABLE_SESSION_OPENED, payload);
  }

  @OnEvent(DOMAIN_EVENTS.TABLE_SESSION_CLOSED)
  handleSessionClosed(payload: TableSessionEvent): void {
    this.gateway.broadcastToBranchStaff(payload.branchId, DOMAIN_EVENTS.TABLE_SESSION_CLOSED, payload);
    this.gateway.broadcastToSession(payload.sessionId, DOMAIN_EVENTS.TABLE_SESSION_CLOSED, payload);
  }

  @OnEvent(DOMAIN_EVENTS.CHECK_PAID)
  handleCheckPaid(payload: CheckPaidEvent): void {
    this.gateway.broadcastToBranchStaff(payload.branchId, DOMAIN_EVENTS.CHECK_PAID, payload);
  }

  @OnEvent(DOMAIN_EVENTS.ROULETTE_SPUN)
  async handleRouletteSpun(payload: RouletteSpunEvent): Promise<void> {
    this.gateway.broadcastToSession(payload.sessionId, DOMAIN_EVENTS.ROULETTE_SPUN, payload);
    if (!payload.won || !payload.prizeName) return;
    try {
      this.gateway.broadcastToBranchStaff(
        payload.branchId,
        DOMAIN_EVENTS.ROULETTE_SPUN,
        payload,
      );
      const userIds = await this.recipients.resolveByPermission(
        payload.branchId,
        PERMISSIONS.notificaciones.pedidos.recibir,
      );
      if (userIds.length === 0) return;
      const title = 'Premio de ruleta';
      const body = `El cliente ${payload.guestAlias} de la mesa ${payload.tableNumber} ganó ${payload.prizeName}`;
      const data = {
        url: '/pedidos',
        event: DOMAIN_EVENTS.ROULETTE_SPUN,
        sessionId: payload.sessionId,
        tableId: payload.tableId,
        ...(payload.orderItemId !== null ? { orderItemId: payload.orderItemId } : {}),
      };
      const push: PushNotification = {
        title,
        body,
        tag: `roulette-${payload.sessionId}`,
        data,
      };
      const message: NotificationMessage = {
        event: DOMAIN_EVENTS.ROULETTE_SPUN,
        title,
        body,
        data,
      };
      await this.dispatch(userIds, push, message);
    } catch (error: unknown) {
      this.logger.error(
        `No se pudo notificar el premio de ruleta de la sesion #${payload.sessionId}: ${
          error instanceof Error ? error.message : 'error desconocido'
        }`,
      );
      throw error;
    }
  }

  @OnEvent(DOMAIN_EVENTS.TABLE_OPEN_REQUESTED)
  async handleTableOpenRequested(payload: TableOpenRequestEvent): Promise<void> {
    try {
      const userIds = await this.recipients.resolveByPermission(
        payload.branchId,
        PERMISSIONS.mesas.sesiones.abrir,
      );
      if (userIds.length === 0) return;
      const title = `Mesa ${payload.tableNumber} solicita abrir`;
      const body = `${payload.alias} quiere pedir ${payload.itemCount} producto(s) · S/ ${payload.estimatedTotal}`;
      const data = {
        url: '/mesas',
        event: DOMAIN_EVENTS.TABLE_OPEN_REQUESTED,
        requestId: payload.requestId,
        tableId: payload.tableId,
      };
      const push: PushNotification = {
        title,
        body,
        tag: `open-request-${payload.requestId}`,
        data,
      };
      const message: NotificationMessage = {
        event: DOMAIN_EVENTS.TABLE_OPEN_REQUESTED,
        title,
        body,
        data,
      };
      await this.dispatch(userIds, push, message);
    } catch (error: unknown) {
      this.logger.error(
        `No se pudo notificar la solicitud de apertura #${payload.requestId}: ${
          error instanceof Error ? error.message : 'error desconocido'
        }`,
      );
      throw error;
    }
  }

  @OnEvent(DOMAIN_EVENTS.CUSTOMER_DEBT_REMINDER)
  async handleDebtReminder(payload: CustomerDebtReminderEvent): Promise<void> {
    try {
      const userIds = await this.recipients.resolveByPermission(
        payload.branchId,
        PERMISSIONS.fiados.ver,
      );
      if (userIds.length === 0) return;
      const expired = payload.kind === 'VENCIDA';
      const title = expired ? 'Deuda vencida' : 'Deuda por vencer';
      const dueText = payload.dueDate ? ` · vence ${payload.dueDate}` : '';
      const body = `${payload.customerName} · S/ ${payload.balance}${dueText}`;
      const data = {
        url: '/fiados',
        event: DOMAIN_EVENTS.CUSTOMER_DEBT_REMINDER,
        debtId: payload.debtId,
        customerId: payload.customerId,
        kind: payload.kind,
      };
      const push: PushNotification = {
        title,
        body,
        tag: `debt-${payload.debtId}-${payload.kind}`,
        data,
      };
      const message: NotificationMessage = {
        event: DOMAIN_EVENTS.CUSTOMER_DEBT_REMINDER,
        title,
        body,
        data,
      };
      await this.dispatch(userIds, push, message);
    } catch (error: unknown) {
      this.logger.error(
        `No se pudo notificar la deuda #${payload.debtId}: ${
          error instanceof Error ? error.message : 'error desconocido'
        }`,
      );
      throw error;
    }
  }

  @OnEvent(DOMAIN_EVENTS.ATTENDANCE_DUTY_CHANGED)
  handleDutyChanged(payload: AttendanceDutyChangedEvent): void {
    // La disponibilidad se evalúa al enviar cada notificación; no se borran
    // suscripciones Push al salir a descanso o terminar turno.
    this.logger.debug(
      `Duty changed user=${payload.userId} onDuty=${payload.onDuty} reason=${payload.reason}`,
    );
  }

  // ------------------------------------------------------------------
  // Notificaciones de pedidos nuevos confirmados
  // ------------------------------------------------------------------

  @OnEvent(DOMAIN_EVENTS.ORDER_ITEM_CREATED)
  async handleOrderItemCreated(payload: OrderItemEvent): Promise<void> {
    try {
      this.broadcastOrderEvent(DOMAIN_EVENTS.ORDER_ITEM_CREATED, payload);
      await this.notifyOrderCreated(payload);
    } catch (error: unknown) {
      this.logger.error(
        `No se pudo notificar el pedido #${payload.orderItemId}: ${
          error instanceof Error ? error.message : 'error desconocido'
        }`,
      );
      throw error;
    }
  }

  private async notifyOrderCreated(payload: OrderItemEvent): Promise<void> {
    const table = await this.prisma.table.findUnique({
      where: { id: payload.tableId },
      select: { assignedWaiterId: true },
    });
    const areaId = payload.area.id;
    const areaName = payload.area.name;
    const userIds = await this.recipients.resolveRecipients(
      payload.branchId,
      areaName,
      table?.assignedWaiterId ?? null,
    );
    if (userIds.length === 0) {
      this.logger.warn(
        `Pedido #${payload.orderItemId} sin destinatarios de turno (branch=${payload.branchId}, area=${areaName}/${areaId}).`,
      );
      return;
    }

    const title = 'Nuevo pedido';
    const body = `Mesa ${payload.tableNumber}: ${payload.quantity} × ${payload.productName}${payload.presentationName ? ` (${payload.presentationName})` : ''}`;
    const push: PushNotification = {
      title,
      body,
      tag: `order-${payload.orderItemId}`,
      data: {
        url: '/pedidos',
        event: DOMAIN_EVENTS.ORDER_ITEM_CREATED,
        orderItemId: payload.orderItemId,
        sessionId: payload.sessionId,
        tableId: payload.tableId,
        checkId: payload.checkId,
      },
    };
    const message: NotificationMessage = {
      event: DOMAIN_EVENTS.ORDER_ITEM_CREATED,
      title,
      body,
      data: {
        url: '/pedidos',
        orderItemId: payload.orderItemId,
        sessionId: payload.sessionId,
        tableId: payload.tableId,
        checkId: payload.checkId,
      },
    };
    await this.dispatch(userIds, push, message);
  }

  /** Escala un pedido pendiente que nadie aceptó en el tiempo configurado. */
  async notifyPendingEscalation(payload: OrderItemEvent): Promise<void> {
    const userIds = await this.recipients.resolveSupervisors(payload.branchId);
    if (userIds.length === 0) return;
    const title = 'Pedido sin atender';
    const body = `Mesa ${payload.tableNumber}: ${payload.quantity} × ${payload.productName}${payload.presentationName ? ` (${payload.presentationName})` : ''} sigue pendiente.`;
    const push: PushNotification = {
      title,
      body,
      tag: `escalation-${payload.orderItemId}`,
      data: {
        url: '/pedidos',
        event: 'order.item.escalated',
        orderItemId: payload.orderItemId,
        sessionId: payload.sessionId,
        tableId: payload.tableId,
        checkId: payload.checkId,
      },
    };
    const message: NotificationMessage = {
      event: 'order.item.escalated',
      title,
      body,
      data: {
        url: '/pedidos',
        orderItemId: payload.orderItemId,
        sessionId: payload.sessionId,
        tableId: payload.tableId,
        checkId: payload.checkId,
      },
    };
    await this.dispatch(userIds, push, message);
    this.logger.log(
      `Pedido #${payload.orderItemId} escalado a ${userIds.length} responsable(s) de turno.`,
    );
  }

  private async dispatch(
    userIds: readonly number[],
    push: PushNotification,
    message: NotificationMessage,
  ): Promise<void> {
    const results = await Promise.allSettled(
      this.channels.map((channel) => channel.send(userIds, push, message)),
    );
    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        const channel = this.channels[index];
        this.logger.warn(
          `Canal ${channel?.name ?? 'desconocido'} falló: ${
            result.reason instanceof Error ? result.reason.message : 'error desconocido'
          }`,
        );
      }
    });
    this.logger.debug(
      `Notificación ${message.event} enviada a ${userIds.length} usuario(s) por ${this.channels.length} canal(es).`,
    );
  }

  private broadcastOrderEvent(event: string, payload: OrderItemEvent): void {
    this.gateway.broadcastToBranchStaff(payload.branchId, event, payload);
    this.gateway.broadcastToSession(payload.sessionId, event, payload);
  }
}
