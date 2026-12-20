/**
 * Eventos de dominio de la API (EventEmitter2).
 *
 * Los módulos de negocio emiten estos eventos y `ActivityListener` los
 * persiste en `ActivityLog`; `PermissionsGateway` escucha
 * `permissions.updated` para avisar a los clientes conectados.
 */
export const DOMAIN_EVENTS = {
  AUTH_LOGIN_SUCCEEDED: 'auth.login.succeeded',
  AUTH_LOGIN_FAILED: 'auth.login.failed',
  AUTH_LOGOUT: 'auth.logout',
  ROLE_CREATED: 'role.created',
  ROLE_UPDATED: 'role.updated',
  ROLE_DELETED: 'role.deleted',
  USER_CREATED: 'user.created',
  USER_UPDATED: 'user.updated',
  USER_DEACTIVATED: 'user.deactivated',
  SHIFT_CREATED: 'shift.created',
  SHIFT_UPDATED: 'shift.updated',
  SHIFT_DELETED: 'shift.deleted',
  /**
   * Cambia la disponibilidad de un empleado para recibir avisos de pedidos
   * (inicio de turno, descanso, vuelta o salida). En la Fase 6 lo escuchará
   * `NotificationService` para activar/desactivar avisos sin borrar sus
   * suscripciones Push.
   */
  ATTENDANCE_DUTY_CHANGED: 'attendance.duty.changed',
  /** Evento de tiempo real: los clientes deben refrescar sus permisos. */
  PERMISSIONS_UPDATED: 'permissions.updated',
} as const;

/** Un empleado pasa a estar o dejar de estar "de turno" para notificaciones. */
export interface AttendanceDutyChangedEvent {
  branchId: number;
  userId: number;
  onDuty: boolean;
  reason: 'clock_in' | 'break_started' | 'break_ended' | 'clock_out' | 'auto_closed';
  occurredAt: string;
}

export interface LoginSucceededEvent {
  branchId: number;
  userId: number;
  name: string;
  email: string;
  ip: string | null;
  deviceInfo: string | null;
}

export type LoginFailureReason = 'user_not_found' | 'bad_password' | 'locked' | 'inactive';

export interface LoginFailedEvent {
  branchId: number;
  userId: number | null;
  actorName: string;
  email: string;
  reason: LoginFailureReason;
  ip: string | null;
  deviceInfo: string | null;
}

export interface LogoutEvent {
  branchId: number;
  userId: number;
  name: string;
  email: string;
  ip: string | null;
  deviceInfo: string | null;
}

/** Evento genérico de gestión (roles, usuarios, turnos) con su detalle en `metadata`. */
export interface ManagementEvent {
  branchId: number;
  actorId: number;
  actorName: string;
  /** Id de la entidad afectada (rol, usuario o turno). */
  entityId: number;
  metadata: Record<string, unknown>;
  ip: string | null;
  deviceInfo: string | null;
}

/** Payload que se emite por WebSocket como `permissions.updated`. */
export interface PermissionsUpdatedEvent {
  roleId?: number;
  userId?: number;
  reason: string;
  updatedAt: string;
}
