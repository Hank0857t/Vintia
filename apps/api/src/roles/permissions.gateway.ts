import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Server } from 'socket.io';
import {
  DOMAIN_EVENTS,
  type PermissionsUpdatedEvent,
} from '../common/events/domain-events';

/**
 * Emite el evento WebSocket `permissions.updated` cuando cambian los permisos
 * de un rol o el rol de un usuario, para que los clientes conectados vuelvan
 * a consultar `GET /api/auth/me`.
 *
 * En la Fase 6 este gateway se amplía con autenticación de sockets, salas por
 * usuario/área y el resto de eventos en tiempo real. Por ahora el evento no
 * lleva datos sensibles (solo ids y motivo) y el CORS se configura en `main.ts`.
 */
@Injectable()
@WebSocketGateway()
export class PermissionsGateway {
  private readonly logger = new Logger(PermissionsGateway.name);

  @WebSocketServer()
  private server!: Server;

  @OnEvent(DOMAIN_EVENTS.PERMISSIONS_UPDATED)
  handlePermissionsUpdated(payload: PermissionsUpdatedEvent): void {
    if (!this.server) {
      this.logger.warn('El servidor WebSocket aún no está listo; se omite permissions.updated.');
      return;
    }
    this.server.emit('permissions.updated', payload);
  }
}
