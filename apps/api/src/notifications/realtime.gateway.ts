import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { OnEvent } from '@nestjs/event-emitter';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import {
  branchAreaRoom,
  branchStaffRoom,
  tableSessionRoom,
  userRoom,
} from '@vintia/shared';
import type {
  AccessTokenPayload,
  GuestTokenPayload,
} from '../common/auth/token-payloads';
import {
  DOMAIN_EVENTS,
  type PermissionsUpdatedEvent,
} from '../common/events/domain-events';
import { PrismaService } from '../prisma/prisma.service';

const STAFF_ALL_ROOM = 'staff:all';

interface SocketIdentity {
  kind: 'staff' | 'guest';
  userId?: number;
  guestId?: number;
  branchId: number;
  sessionId?: number;
}

function extractSocketToken(client: Socket): string | null {
  const auth: unknown = client.handshake.auth;
  if (typeof auth === 'object' && auth !== null && 'token' in auth) {
    const token = (auth as { token?: unknown }).token;
    if (typeof token === 'string' && token.trim().length > 0) return token.trim();
  }
  const header = client.handshake.headers.authorization;
  if (typeof header === 'string') {
    const [scheme, token] = header.split(' ');
    if (scheme?.toLowerCase() === 'bearer' && token) return token.trim();
  }
  return null;
}

function readAuthBranchId(client: Socket): number | null {
  const auth: unknown = client.handshake.auth;
  if (typeof auth === 'object' && auth !== null && 'branchId' in auth) {
    const value = (auth as { branchId?: unknown }).branchId;
    const parsed = Number(value);
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }
  return null;
}

/**
 * Gateway socket.io autenticado (Fase 6): personal con JWT corto e invitados
 * con su JWT de sesión de mesa.
 *
 * Salas:
 * - `user:{userId}` y `branch:{branchId}:staff` (y `staff:all`) para personal.
 * - `branch:{branchId}:area:{areaId}` para monitores por área.
 * - `table-session:{sessionId}` para los comensales de una mesa.
 */
@Injectable()
@WebSocketGateway()
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  private server?: Server;

  constructor(
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    try {
      const identity = await this.authenticate(client);
      if (!identity) {
        client.disconnect(true);
        this.logger.warn('Conexión WebSocket rechazada: token inválido o sesión cerrada.');
        return;
      }

      const data: SocketIdentity = identity;
      client.data = data;
      if (identity.kind === 'staff' && identity.userId !== undefined) {
        await client.join(userRoom(identity.userId));
        await client.join(branchStaffRoom(identity.branchId));
        await client.join(STAFF_ALL_ROOM);
        // Salas por área de preparación: un socket cubre las que coinciden por
        // nombre con el área de trabajo de su usuario y/o turno abierto.
        const user = await this.prisma.user.findUnique({
          where: { id: identity.userId },
          select: { workArea: { select: { name: true } } },
        });
        const openAttendance = await this.prisma.attendance.findFirst({
          where: { userId: identity.userId, status: 'OPEN' },
          orderBy: { clockInAt: 'desc' },
          select: { shift: { select: { workArea: { select: { name: true } } } } },
        });
        const workAreaNames = new Set<string>();
        if (user?.workArea?.name) workAreaNames.add(user.workArea.name);
        if (openAttendance?.shift?.workArea?.name) {
          workAreaNames.add(openAttendance.shift.workArea.name);
        }
        if (workAreaNames.size > 0) {
          const areas = await this.prisma.area.findMany({
            where: { name: { in: [...workAreaNames], mode: 'insensitive' } },
            select: { id: true },
          });
          for (const area of areas) {
            await client.join(branchAreaRoom(identity.branchId, area.id));
          }
        }
      } else if (identity.sessionId !== undefined) {
        await client.join(tableSessionRoom(identity.sessionId));
      }

      client.emit('connected', {
        kind: identity.kind,
        branchId: identity.branchId,
        userId: identity.userId ?? null,
        guestId: identity.guestId ?? null,
        sessionId: identity.sessionId ?? null,
      });
      this.logger.debug(
        `Socket conectado (${identity.kind}) branch=${identity.branchId} sockets=${this.server?.sockets.sockets.size ?? 0}`,
      );
    } catch (error: unknown) {
      this.logger.warn(
        `Error autenticando socket: ${error instanceof Error ? error.message : 'desconocido'}`,
      );
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    const data = client.data as Partial<SocketIdentity> | undefined;
    this.logger.debug(
      `Socket desconectado (${data?.kind ?? 'desconocido'}) sockets=${this.server?.sockets.sockets.size ?? 0}`,
    );
  }

  emitToUsers(userIds: readonly number[], event: string, payload: unknown): void {
    if (!this.server || userIds.length === 0) return;
    this.server.to(userIds.map((userId) => userRoom(userId))).emit(event, payload);
  }

  broadcastToBranchStaff(branchId: number, event: string, payload: unknown): void {
    if (!this.server) return;
    this.server.to(branchStaffRoom(branchId)).emit(event, payload);
  }

  broadcastToSession(sessionId: number, event: string, payload: unknown): void {
    if (!this.server) return;
    this.server.to(tableSessionRoom(sessionId)).emit(event, payload);
  }

  @OnEvent(DOMAIN_EVENTS.PERMISSIONS_UPDATED)
  handlePermissionsUpdated(payload: PermissionsUpdatedEvent): void {
    if (!this.server) return;
    if (payload.userId !== undefined) {
      this.emitToUsers([payload.userId], 'permissions.updated', payload);
    } else {
      this.server.to(STAFF_ALL_ROOM).emit('permissions.updated', payload);
    }
  }

  private async authenticate(client: Socket): Promise<SocketIdentity | null> {
    const token = extractSocketToken(client);
    if (!token) return null;

    const accessSecret = this.config.getOrThrow<string>('JWT_ACCESS_SECRET');
    try {
      const payload = await this.jwtService.verifyAsync<AccessTokenPayload>(token, {
        secret: accessSecret,
      });
      if (payload.type === 'staff' && typeof payload.sub === 'number') {
        const user = await this.prisma.user.findUnique({
          where: { id: payload.sub },
          select: {
            id: true,
            isActive: true,
            tokensValidAfter: true,
            branches: {
              select: { branchId: true },
              orderBy: [{ isDefault: 'desc' }, { branchId: 'asc' }],
            },
          },
        });
        if (!user || !user.isActive) return null;
        if (user.tokensValidAfter) {
          const issuedAtMs =
            payload.issuedAtMs ?? (typeof payload.iat === 'number' ? payload.iat * 1000 : 0);
          if (issuedAtMs < user.tokensValidAfter.getTime()) return null;
        }
        const requestedBranch = readAuthBranchId(client);
        const branchId =
          requestedBranch !== null &&
          user.branches.some((branch) => branch.branchId === requestedBranch)
            ? requestedBranch
            : user.branches[0]?.branchId;
        if (branchId === undefined) return null;
        return { kind: 'staff', userId: user.id, branchId };
      }
    } catch {
      // No es un token del personal; se intenta como token de invitado.
    }

    const guestSecret = this.config.getOrThrow<string>('JWT_GUEST_SECRET');
    try {
      const payload = await this.jwtService.verifyAsync<GuestTokenPayload>(token, {
        secret: guestSecret,
      });
      if (
        payload.type !== 'guest' ||
        typeof payload.sub !== 'number' ||
        typeof payload.sessionId !== 'number'
      ) {
        return null;
      }
      const guest = await this.prisma.guest.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          sessionId: true,
          session: {
            select: { branchId: true, closedAt: true, table: { select: { isActive: true } } },
          },
        },
      });
      if (
        !guest ||
        guest.sessionId !== payload.sessionId ||
        guest.session.closedAt ||
        !guest.session.table.isActive
      ) {
        return null;
      }
      return {
        kind: 'guest',
        guestId: guest.id,
        sessionId: guest.sessionId,
        branchId: guest.session.branchId,
      };
    } catch {
      return null;
    }
  }
}
