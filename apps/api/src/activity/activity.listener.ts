import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  DOMAIN_EVENTS,
  type LoginFailedEvent,
  type LoginSucceededEvent,
  type LogoutEvent,
  type ManagementEvent,
} from '../common/events/domain-events';
import { ActivityService } from './activity.service';

/**
 * Traduce los eventos de dominio en filas de `ActivityLog`.
 *
 * Las operaciones críticas (asistencia, caja, stock, pedidos) escriben su
 * huella dentro de la misma transacción con `ActivityService.record(..., tx)`
 * y no pasan por este listener; aquí llegan los eventos no críticos de
 * seguridad, gestión de usuarios/roles y programación de turnos.
 */
@Injectable()
export class ActivityListener {
  constructor(private readonly activity: ActivityService) {}

  @OnEvent(DOMAIN_EVENTS.AUTH_LOGIN_SUCCEEDED)
  async handleLoginSucceeded(payload: LoginSucceededEvent): Promise<void> {
    await this.activity.recordSafely({
      branchId: payload.branchId,
      actorType: 'USER',
      actorId: String(payload.userId),
      actorName: payload.name,
      action: 'auth.login',
      entityType: 'User',
      entityId: String(payload.userId),
      metadata: { email: payload.email, result: 'ok' },
      ip: payload.ip,
      deviceInfo: payload.deviceInfo,
    });
  }

  @OnEvent(DOMAIN_EVENTS.AUTH_LOGIN_FAILED)
  async handleLoginFailed(payload: LoginFailedEvent): Promise<void> {
    await this.activity.recordSafely({
      branchId: payload.branchId,
      actorType: 'USER',
      actorId: payload.userId !== null ? String(payload.userId) : null,
      actorName: payload.actorName,
      action: 'auth.login.failed',
      entityType: 'User',
      entityId: payload.userId !== null ? String(payload.userId) : payload.email,
      metadata: { email: payload.email, reason: payload.reason },
      ip: payload.ip,
      deviceInfo: payload.deviceInfo,
    });
  }

  @OnEvent(DOMAIN_EVENTS.AUTH_LOGOUT)
  async handleLogout(payload: LogoutEvent): Promise<void> {
    await this.activity.recordSafely({
      branchId: payload.branchId,
      actorType: 'USER',
      actorId: String(payload.userId),
      actorName: payload.name,
      action: 'auth.logout',
      entityType: 'User',
      entityId: String(payload.userId),
      metadata: { email: payload.email },
      ip: payload.ip,
      deviceInfo: payload.deviceInfo,
    });
  }

  @OnEvent(DOMAIN_EVENTS.ROLE_CREATED)
  handleRoleCreated(payload: ManagementEvent): Promise<void> {
    return this.recordManagement('role.created', 'Role', payload);
  }

  @OnEvent(DOMAIN_EVENTS.ROLE_UPDATED)
  handleRoleUpdated(payload: ManagementEvent): Promise<void> {
    return this.recordManagement('role.updated', 'Role', payload);
  }

  @OnEvent(DOMAIN_EVENTS.ROLE_DELETED)
  handleRoleDeleted(payload: ManagementEvent): Promise<void> {
    return this.recordManagement('role.deleted', 'Role', payload);
  }

  @OnEvent(DOMAIN_EVENTS.USER_CREATED)
  handleUserCreated(payload: ManagementEvent): Promise<void> {
    return this.recordManagement('user.created', 'User', payload);
  }

  @OnEvent(DOMAIN_EVENTS.USER_UPDATED)
  handleUserUpdated(payload: ManagementEvent): Promise<void> {
    return this.recordManagement('user.updated', 'User', payload);
  }

  @OnEvent(DOMAIN_EVENTS.USER_DEACTIVATED)
  handleUserDeactivated(payload: ManagementEvent): Promise<void> {
    return this.recordManagement('user.deactivated', 'User', payload);
  }

  @OnEvent(DOMAIN_EVENTS.SHIFT_CREATED)
  handleShiftCreated(payload: ManagementEvent): Promise<void> {
    return this.recordManagement('shift.created', 'WorkShift', payload);
  }

  @OnEvent(DOMAIN_EVENTS.SHIFT_UPDATED)
  handleShiftUpdated(payload: ManagementEvent): Promise<void> {
    return this.recordManagement('shift.updated', 'WorkShift', payload);
  }

  @OnEvent(DOMAIN_EVENTS.SHIFT_DELETED)
  handleShiftDeleted(payload: ManagementEvent): Promise<void> {
    return this.recordManagement('shift.deleted', 'WorkShift', payload);
  }

  private recordManagement(
    action: string,
    entityType: string,
    payload: ManagementEvent,
  ): Promise<void> {
    return this.activity.recordSafely({
      branchId: payload.branchId,
      actorType: 'USER',
      actorId: String(payload.actorId),
      actorName: payload.actorName,
      action,
      entityType,
      entityId: String(payload.entityId),
      metadata: payload.metadata,
      ip: payload.ip,
      deviceInfo: payload.deviceInfo,
    });
  }
}
