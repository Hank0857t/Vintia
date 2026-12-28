/**
 * Eventos de dominio de la API (EventEmitter2).
 *
 * `ActivityLog` se escribe dentro de la transacción de cada operación con
 * `ActivityService.record(..., tx)`; estos eventos los consumen `RealtimeGateway`
 * (salas de personal y de sesión de mesa) y `NotificationService` (destinatarios
 * por turno/permiso/área + Web Push). Se emiten después de confirmar la
 * transacción.
 */
export const DOMAIN_EVENTS = {
  /**
   * Cambia la disponibilidad de un empleado para recibir avisos de pedidos
   * (inicio de turno, descanso, vuelta, salida o corrección). En la Fase 6 lo
   * escuchará `NotificationService` para activar/desactivar avisos sin borrar
   * sus suscripciones Push.
   */
  ATTENDANCE_DUTY_CHANGED: 'attendance.duty.changed',
  /** Evento de tiempo real: los clientes deben refrescar sus permisos. */
  PERMISSIONS_UPDATED: 'permissions.updated',

  // Fase 4 — pedidos, mesas y cuentas (los consumirá el tiempo real/notificaciones)
  /** Pedido QR creado pero aún sin confirmar por el personal. */
  ORDER_ITEM_CONFIRMATION_REQUESTED: 'order.item.confirmation_requested',
  ORDER_ITEM_CONFIRMED: 'order.item.confirmed',
  ORDER_ITEM_CREATED: 'order.item.created',
  ORDER_ITEM_ACCEPTED: 'order.item.accepted',
  ORDER_ITEM_RELEASED: 'order.item.released',
  ORDER_ITEM_REASSIGNED: 'order.item.reassigned',
  ORDER_ITEM_PREPARING: 'order.item.preparing',
  ORDER_ITEM_READY: 'order.item.ready',
  ORDER_ITEM_DELIVERED: 'order.item.delivered',
  ORDER_ITEM_DELIVERY_REVERTED: 'order.item.delivery_reverted',
  ORDER_ITEM_CANCELLED: 'order.item.cancelled',
  ORDER_ITEM_ESCALATED: 'order.item.escalated',
  TABLE_SESSION_OPENED: 'table.session.opened',
  TABLE_SESSION_CLOSED: 'table.session.closed',
  CHECK_PAID: 'check.paid',
  /** Un cliente pidió desde el QR que el personal abra una mesa libre. */
  TABLE_OPEN_REQUESTED: 'table.open_requested',
  /** Una deuda fiada está por vencer o ya venció (aviso único por fase). */
  CUSTOMER_DEBT_REMINDER: 'customer.debt.reminder',
  /** Un comprobante electronico pendiente debe enviarse al proveedor. */
  BILLING_DOCUMENT_REQUESTED: 'billing.document.requested',
  /** Se giro la ruleta de una mesa; solo notifica al personal si hubo premio. */
  ROULETTE_SPUN: 'roulette.spun',
} as const;

export interface RouletteSpunEvent {
  branchId: number;
  sessionId: number;
  tableId: number;
  tableNumber: string;
  guestAlias: string;
  won: boolean;
  prizeId: number | null;
  prizeName: string | null;
  orderItemId: number | null;
  checkId: number;
  occurredAt: string;
}

export interface BillingDocumentRequestedEvent {
  documentId: number;
  branchId: number;
}

export interface CustomerDebtReminderEvent {
  branchId: number;
  debtId: number;
  customerId: number;
  customerName: string;
  balance: string;
  dueDate: string | null;
  kind: 'PROXIMA' | 'VENCIDA';
  daysUntilDue: number;
  occurredAt: string;
}

export interface TableOpenRequestEvent {
  branchId: number;
  requestId: number;
  tableId: number;
  tableNumber: string;
  alias: string;
  itemCount: number;
  estimatedTotal: string;
  occurredAt: string;
}

/** Un empleado pasa a estar o dejar de estar "de turno" para notificaciones. */
export interface AttendanceDutyChangedEvent {
  branchId: number;
  userId: number;
  onDuty: boolean;
  reason: 'clock_in' | 'break_started' | 'break_ended' | 'clock_out' | 'auto_closed' | 'corrected';
  occurredAt: string;
}

/** Payload que se emite por WebSocket como `permissions.updated`. */
export interface PermissionsUpdatedEvent {
  roleId?: number;
  userId?: number;
  reason: string;
  updatedAt: string;
}

/** Datos comunes de un evento de pedido (ítem, mesa, sesión y cuenta). */
export interface OrderItemEvent {
  branchId: number;
  orderItemId: number;
  sessionId: number;
  tableId: number;
  tableNumber: string;
  checkId: number;
  productId: number;
  productName: string;
  presentationName?: string | null;
  quantity: number;
  area: { id: number; name: string; color: string };
  status: string;
  occurredAt: string;
  /** Empleado responsable del evento (aceptación, entrega, anulación...). */
  userId?: number | null;
  userName?: string | null;
  reason?: string | null;
  notes?: string | null;
  /** Distingue pedidos creados por personal o por un invitado desde el QR. */
  createdBy?: 'staff' | 'guest';
  guestAlias?: string | null;
}

export interface TableSessionEvent {
  branchId: number;
  sessionId: number;
  tableId: number;
  tableNumber: string;
  accountMode?: string;
  openedById?: number;
  closedById?: number | null;
  occurredAt: string;
}

export interface CheckPaidEvent {
  branchId: number;
  checkId: number;
  sessionId: number;
  tableId: number;
  tableNumber: string;
  total: string;
  paidById: number;
  paidAt: string;
}
