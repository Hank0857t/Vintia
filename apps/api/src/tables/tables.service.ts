import { randomBytes, randomInt } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import QRCode from 'qrcode';
import {
  CUSTOMER_TABLE_PATH,
  type AccountMode,
  type CheckStatus,
  type CloseSessionInput,
  type CreateTableInput,
  type OpenSessionInput,
  type TableStatus,
  type UpdateSessionInput,
  type UpdateTableInput,
} from '@vintia/shared';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import {
  DOMAIN_EVENTS,
  type TableSessionEvent,
} from '../common/events/domain-events';
import { formatMoney } from '../common/money';
import {
  lockCatalogName,
  lockCheckRows,
  lockSessionRow,
  lockTableRow,
} from '../common/prisma-locks';
import { PrismaService } from '../prisma/prisma.service';
import {
  sessionInclude,
  toSessionResponse,
  type SessionResponse,
  type SessionWithRelations,
} from './table.types';
import { OutboxService } from '../common/outbox/outbox.service';

const tableInclude = {
  assignedWaiter: { select: { id: true, name: true } },
  sessions: {
    where: { closedAt: null },
    orderBy: { openedAt: 'desc' },
    take: 1,
    include: {
      openedBy: { select: { id: true, name: true } },
      checks: {
        select: {
          id: true,
          label: true,
          guestId: true,
          status: true,
          total: true,
        },
        orderBy: { id: 'asc' },
      },
    },
  },
  openRequests: {
    where: { status: 'PENDIENTE' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 5,
  },
} satisfies Prisma.TableInclude;

type TableWithRelations = Prisma.TableGetPayload<{ include: typeof tableInclude }>;

export interface ActiveSessionSummary {
  id: number;
  pin: string;
  accountMode: AccountMode;
  openedAt: Date;
  openedById: number;
  openedBy: { id: number; name: string };
  checks: Array<{
    id: number;
    label: string | null;
    guestId: number | null;
    status: CheckStatus;
    total: string;
  }>;
}

export interface OpenRequestItemSummary {
  productId: number;
  name: string;
  presentationId: number | null;
  presentationName: string | null;
  quantity: number;
  saleChannel: string;
  notes: string | null;
  lineTotal: string;
}

export interface OpenRequestSummary {
  id: number;
  alias: string;
  itemCount: number;
  estimatedTotal: string;
  createdAt: Date;
  items: OpenRequestItemSummary[];
}

export interface TableResponse {
  id: number;
  branchId: number;
  number: string;
  name: string | null;
  zone: string | null;
  capacity: number | null;
  status: TableStatus;
  assignedWaiterId: number | null;
  assignedWaiter: { id: number; name: string } | null;
  isActive: boolean;
  qrGeneratedAt: Date;
  activeSession: ActiveSessionSummary | null;
  openRequest: OpenRequestSummary | null;
  createdAt: Date;
  updatedAt: Date;
}

function parseOpenRequestItems(value: Prisma.JsonValue): OpenRequestItemSummary[] {
  if (!Array.isArray(value)) return [];
  const items: OpenRequestItemSummary[] = [];
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const record = raw as Record<string, unknown>;
    const productId = Number(record.productId);
    const quantity = Number(record.quantity);
    if (!Number.isInteger(productId) || productId <= 0 || !Number.isFinite(quantity) || quantity <= 0) {
      continue;
    }
    const rawPresentationId = Number(record.presentationId);
    items.push({
      productId,
      name: typeof record.name === 'string' ? record.name : `Producto #${productId}`,
      presentationId:
        Number.isInteger(rawPresentationId) && rawPresentationId > 0 ? rawPresentationId : null,
      presentationName: typeof record.presentationName === 'string' ? record.presentationName : null,
      quantity,
      saleChannel: typeof record.saleChannel === 'string' ? record.saleChannel : 'LOCAL',
      notes: typeof record.notes === 'string' ? record.notes : null,
      lineTotal: typeof record.lineTotal === 'string' ? record.lineTotal : '0.00',
    });
  }
  return items;
}

export interface TableQrResponse {
  tableId: number;
  number: string;
  qrToken: string;
  qrGeneratedAt: Date;
  qrUrl: string;
}

export interface TableQrImageResponse extends TableQrResponse {
  /** SVG del QR listo para mostrar o imprimir en la tarjeta de la mesa. */
  svg: string;
}

function toTableResponse(table: TableWithRelations): TableResponse {
  const session = table.sessions[0] ?? null;
  const request = table.openRequests[0] ?? null;
  const requestItems = request ? parseOpenRequestItems(request.items) : [];
  return {
    id: table.id,
    branchId: table.branchId,
    number: table.number,
    name: table.name,
    zone: table.zone,
    capacity: table.capacity,
    status: table.status,
    assignedWaiterId: table.assignedWaiterId,
    assignedWaiter: table.assignedWaiter,
    isActive: table.isActive,
    qrGeneratedAt: table.qrGeneratedAt,
    openRequest: request
      ? {
          id: request.id,
          alias: request.alias,
          itemCount: requestItems.reduce((sum, item) => sum + item.quantity, 0),
          estimatedTotal: formatMoney(request.estimatedTotal),
          createdAt: request.createdAt,
          items: requestItems,
        }
      : null,
    activeSession: session
      ? {
          id: session.id,
          pin: session.pin,
          accountMode: session.accountMode,
          openedAt: session.openedAt,
          openedById: session.openedById,
          openedBy: session.openedBy,
          checks: session.checks.map((check) => ({
            id: check.id,
            label: check.label,
            guestId: check.guestId,
            status: check.status,
            total: formatMoney(check.total),
          })),
        }
      : null,
    createdAt: table.createdAt,
    updatedAt: table.updatedAt,
  };
}

function buildActivity(
  actor: AuthUser,
  meta: RequestMeta,
  action: string,
  entityType: string,
  entityId: number | string,
  metadata: Record<string, unknown>,
  refs: { tableId?: number | null; sessionId?: number | null } = {},
): ActivityRecordInput {
  return {
    branchId: actor.branchId,
    actorType: 'USER',
    actorId: String(actor.id),
    actorName: actor.name,
    action,
    entityType,
    entityId: String(entityId),
    tableId: refs.tableId ?? null,
    sessionId: refs.sessionId ?? null,
    metadata,
    ip: meta.ip,
    deviceInfo: meta.deviceInfo,
  };
}

/**
 * Mesas, QR y sesiones de mesa. Abrir una sesión crea el PIN de 4 dígitos y la
 * primera cuenta (`Check`); cerrar la mesa exige que todas las cuentas estén
 * pagadas o anuladas (las cuentas abiertas sin consumos se anulan al cerrar).
 */
@Injectable()
export class TablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly config: ConfigService,
    private readonly outbox: OutboxService,
  ) {}

  // ------------------------------------------------------------------
  // Mesas
  // ------------------------------------------------------------------

  async list(actor: AuthUser): Promise<TableResponse[]> {
    const tables = await this.prisma.table.findMany({
      where: { branchId: actor.branchId, isVirtual: false },
      include: tableInclude,
      orderBy: [{ number: 'asc' }, { id: 'asc' }],
    });
    return tables.map(toTableResponse);
  }

  async getById(actor: AuthUser, id: number): Promise<TableResponse> {
    const table = await this.prisma.table.findFirst({
      where: { id, branchId: actor.branchId, isVirtual: false },
      include: tableInclude,
    });
    if (!table) throw new NotFoundException('La mesa no existe.');
    return toTableResponse(table);
  }

  async create(
    input: CreateTableInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<TableResponse> {
    const created = await this.prisma.$transaction(async (tx) => {
      await lockCatalogName(tx, `table:${actor.branchId}`, input.number);
      await this.assertNumberAvailable(tx, actor.branchId, input.number);
      if (input.assignedWaiterId !== null && input.assignedWaiterId !== undefined) {
        await this.assertAssignableWaiter(tx, actor.branchId, input.assignedWaiterId);
      }
      const qrToken = await this.generateUniqueQrToken(tx);
      const table = await tx.table.create({
        data: {
          branchId: actor.branchId,
          number: input.number,
          name: input.name ?? null,
          zone: input.zone ?? null,
          capacity: input.capacity ?? null,
          qrToken,
          qrGeneratedAt: new Date(),
          status: 'LIBRE',
          assignedWaiterId: input.assignedWaiterId ?? null,
          isActive: true,
        },
        include: tableInclude,
      });
      await this.activity.record(
        buildActivity(
          actor,
          meta,
          'table.created',
          'Table',
          table.id,
          {
            number: table.number,
            name: table.name,
            zone: table.zone,
            capacity: table.capacity,
            assignedWaiterId: table.assignedWaiterId,
          },
          { tableId: table.id },
        ),
        tx,
      );
      return table;
    });
    return toTableResponse(created);
  }

  async update(
    id: number,
    input: UpdateTableInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<TableResponse> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const locked = await lockTableRow(tx, id);
      if (!locked) throw new NotFoundException('La mesa no existe.');
      const existing = await tx.table.findFirst({
        where: { id, branchId: actor.branchId },
        include: tableInclude,
      });
      if (!existing) throw new NotFoundException('La mesa no existe.');

      if (input.number !== undefined && input.number !== existing.number) {
        await lockCatalogName(tx, `table:${actor.branchId}`, input.number);
        await this.assertNumberAvailable(tx, actor.branchId, input.number, id);
      }
      if (
        input.assignedWaiterId !== undefined &&
        input.assignedWaiterId !== null &&
        input.assignedWaiterId !== existing.assignedWaiterId
      ) {
        await this.assertAssignableWaiter(tx, actor.branchId, input.assignedWaiterId);
      }

      const next = {
        number: input.number ?? existing.number,
        name: input.name !== undefined ? input.name : existing.name,
        zone: input.zone !== undefined ? input.zone : existing.zone,
        capacity: input.capacity !== undefined ? input.capacity : existing.capacity,
        assignedWaiterId:
          input.assignedWaiterId !== undefined
            ? input.assignedWaiterId
            : existing.assignedWaiterId,
        isActive: input.isActive ?? existing.isActive,
      };

      if (!next.isActive && existing.sessions.length > 0) {
        throw new ConflictException(
          'No se puede desactivar una mesa con una sesión abierta.',
        );
      }

      const changedFields: string[] = [];
      if (next.number !== existing.number) changedFields.push('number');
      if (next.name !== existing.name) changedFields.push('name');
      if (next.zone !== existing.zone) changedFields.push('zone');
      if (next.capacity !== existing.capacity) changedFields.push('capacity');
      if (next.assignedWaiterId !== existing.assignedWaiterId) {
        changedFields.push('assignedWaiterId');
      }
      if (next.isActive !== existing.isActive) changedFields.push('isActive');
      if (changedFields.length === 0) return existing;

      let nextStatus: TableStatus = existing.status;
      if (!next.isActive) {
        nextStatus = 'INACTIVA';
      } else if (!existing.isActive) {
        nextStatus = 'LIBRE';
      }

      await tx.table.update({
        where: { id },
        data: {
          number: next.number,
          name: next.name,
          zone: next.zone,
          capacity: next.capacity,
          assignedWaiterId: next.assignedWaiterId,
          isActive: next.isActive,
          status: nextStatus,
        },
      });

      const statusOnly = changedFields.length === 1 && changedFields[0] === 'isActive';
      const action = statusOnly
        ? next.isActive
          ? 'table.reactivated'
          : 'table.deactivated'
        : 'table.updated';
      await this.activity.record(
        buildActivity(
          actor,
          meta,
          action,
          'Table',
          id,
          {
            changedFields,
            before: {
              number: existing.number,
              name: existing.name,
              zone: existing.zone,
              capacity: existing.capacity,
              assignedWaiterId: existing.assignedWaiterId,
              isActive: existing.isActive,
            },
            number: next.number,
            name: next.name,
            zone: next.zone,
            capacity: next.capacity,
            assignedWaiterId: next.assignedWaiterId,
            isActive: next.isActive,
            status: nextStatus,
          },
          { tableId: id },
        ),
        tx,
      );
      return tx.table.findUniqueOrThrow({ where: { id }, include: tableInclude });
    });
    return toTableResponse(updated);
  }

  async remove(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockTableRow(tx, id);
      if (!locked) throw new NotFoundException('La mesa no existe.');
      const existing = await tx.table.findFirst({
        where: { id, branchId: actor.branchId },
        include: tableInclude,
      });
      if (!existing) throw new NotFoundException('La mesa no existe.');
      if (!existing.isActive) return;
      if (existing.sessions.length > 0) {
        throw new ConflictException(
          'No se puede desactivar una mesa con una sesión abierta.',
        );
      }
      await tx.table.update({
        where: { id },
        data: { isActive: false, status: 'INACTIVA' },
      });
      await this.activity.record(
        buildActivity(
          actor,
          meta,
          'table.deactivated',
          'Table',
          id,
          { number: existing.number, name: existing.name },
          { tableId: id },
        ),
        tx,
      );
    });
    return { success: true, id };
  }

  // ------------------------------------------------------------------
  // QR
  // ------------------------------------------------------------------

  async getQr(actor: AuthUser, id: number): Promise<TableQrResponse> {
    const table = await this.prisma.table.findFirst({
      where: { id, branchId: actor.branchId },
      select: { id: true, number: true, qrToken: true, qrGeneratedAt: true },
    });
    if (!table) throw new NotFoundException('La mesa no existe.');
    return this.toQrResponse(table);
  }

  async getQrImage(actor: AuthUser, id: number): Promise<TableQrImageResponse> {
    const qr = await this.getQr(actor, id);
    const svg = await QRCode.toString(qr.qrUrl, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 512,
      color: { dark: '#0c0a09', light: '#ffffff' },
    });
    return { ...qr, svg };
  }

  async regenerateQr(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<TableQrResponse> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const locked = await lockTableRow(tx, id);
      if (!locked) throw new NotFoundException('La mesa no existe.');
      const table = await tx.table.findFirst({
        where: { id, branchId: actor.branchId },
        select: { id: true, number: true },
      });
      if (!table) throw new NotFoundException('La mesa no existe.');
      const qrToken = await this.generateUniqueQrToken(tx);
      const qrGeneratedAt = new Date();
      const saved = await tx.table.update({
        where: { id },
        data: { qrToken, qrGeneratedAt },
        select: { id: true, number: true, qrToken: true, qrGeneratedAt: true },
      });
      await this.activity.record(
        buildActivity(
          actor,
          meta,
          'table.qr.regenerated',
          'Table',
          id,
          {
            number: saved.number,
            qrGeneratedAt: saved.qrGeneratedAt.toISOString(),
          },
          { tableId: id },
        ),
        tx,
      );
      return saved;
    });
    return this.toQrResponse(updated);
  }

  // ------------------------------------------------------------------
  // Sesiones
  // ------------------------------------------------------------------

  async getSession(actor: AuthUser, id: number): Promise<SessionResponse> {
    const session = await this.findSession(this.prisma, actor.branchId, id);
    return toSessionResponse(session);
  }

  async openSession(
    tableId: number,
    input: OpenSessionInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<SessionResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await lockTableRow(tx, tableId);
      if (!locked) throw new NotFoundException('La mesa no existe.');
      const table = await tx.table.findFirst({
        where: { id: tableId, branchId: actor.branchId },
      });
      if (!table) throw new NotFoundException('La mesa no existe.');
      if (!table.isActive) {
        throw new ConflictException('La mesa está inactiva.');
      }
      const openSession = await tx.tableSession.findFirst({
        where: { tableId, closedAt: null },
        select: { id: true },
      });
      if (openSession) {
        throw new ConflictException('La mesa ya tiene una sesión abierta.');
      }

      await tx.tableOpenRequest.updateMany({
        where: { tableId, status: 'PENDIENTE' },
        data: { status: 'CANCELADA', resolvedAt: new Date(), resolvedById: actor.id },
      });

      let pin = '';
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const candidate = randomInt(0, 10_000).toString().padStart(4, '0');
        const taken = await tx.tableSession.findFirst({
          where: { branchId: actor.branchId, closedAt: null, pin: candidate },
          select: { id: true },
        });
        if (!taken) {
          pin = candidate;
          break;
        }
      }
      if (!pin) {
        throw new ConflictException(
          'No se pudo generar un PIN libre para la mesa. Intenta nuevamente.',
        );
      }

      const session = await tx.tableSession.create({
        data: {
          branchId: actor.branchId,
          tableId: table.id,
          pin,
          accountMode: input.accountMode,
          openedById: actor.id,
        },
      });
      await tx.check.create({
        data: {
          sessionId: session.id,
          status: 'ABIERTA',
          label: input.accountMode === 'SHARED' ? 'Cuenta general' : 'Cuenta 1',
          total: new Prisma.Decimal(0),
        },
      });
      await tx.table.update({
        where: { id: table.id },
        data: { status: 'OCUPADA' },
      });

      await this.activity.record(
        buildActivity(
          actor,
          meta,
          'table.session.opened',
          'TableSession',
          session.id,
          {
            tableNumber: table.number,
            accountMode: input.accountMode,
          },
          { tableId: table.id, sessionId: session.id },
        ),
        tx,
      );

      const fresh = await this.findSession(tx, actor.branchId, session.id);
      const payload: TableSessionEvent = {
        branchId: actor.branchId,
        sessionId: fresh.id,
        tableId: fresh.tableId,
        tableNumber: table.number,
        accountMode: fresh.accountMode,
        openedById: actor.id,
        occurredAt: new Date().toISOString(),
      };
      await this.outbox.enqueueInTx(tx, DOMAIN_EVENTS.TABLE_SESSION_OPENED, payload);
      return { session: fresh, tableNumber: table.number };
    });

    return toSessionResponse(result.session);
  }

  /** Acepta la solicitud de un cliente y abre la mesa con una cuenta compartida. */
  async acceptOpenRequest(
    tableId: number,
    requestId: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<SessionResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await lockTableRow(tx, tableId);
      if (!locked) throw new NotFoundException('La mesa no existe.');
      const table = await tx.table.findFirst({
        where: { id: tableId, branchId: actor.branchId },
      });
      if (!table) throw new NotFoundException('La mesa no existe.');
      if (!table.isActive) throw new ConflictException('La mesa está inactiva.');
      const request = await tx.tableOpenRequest.findFirst({
        where: { id: requestId, tableId, branchId: actor.branchId },
      });
      if (!request) throw new NotFoundException('La solicitud no existe.');
      if (request.status !== 'PENDIENTE') {
        throw new ConflictException('La solicitud ya fue atendida.');
      }
      const openSession = await tx.tableSession.findFirst({
        where: { tableId, closedAt: null },
        select: { id: true },
      });
      if (openSession) {
        throw new ConflictException('La mesa ya tiene una sesión abierta.');
      }

      let pin = '';
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const candidate = randomInt(0, 10_000).toString().padStart(4, '0');
        const taken = await tx.tableSession.findFirst({
          where: { branchId: actor.branchId, closedAt: null, pin: candidate },
          select: { id: true },
        });
        if (!taken) {
          pin = candidate;
          break;
        }
      }
      if (!pin) {
        throw new ConflictException(
          'No se pudo generar un PIN libre para la mesa. Intenta nuevamente.',
        );
      }

      const now = new Date();
      const session = await tx.tableSession.create({
        data: {
          branchId: actor.branchId,
          tableId: table.id,
          pin,
          accountMode: 'SHARED',
          openedById: actor.id,
        },
      });
      await tx.check.create({
        data: {
          sessionId: session.id,
          status: 'ABIERTA',
          label: 'Cuenta general',
          total: new Prisma.Decimal(0),
        },
      });
      await tx.table.update({ where: { id: table.id }, data: { status: 'OCUPADA' } });
      await tx.tableOpenRequest.update({
        where: { id: request.id },
        data: { status: 'ACEPTADA', resolvedAt: now, resolvedById: actor.id, sessionId: session.id },
      });
      await tx.tableOpenRequest.updateMany({
        where: { tableId, status: 'PENDIENTE', id: { not: request.id } },
        data: { status: 'CANCELADA', resolvedAt: now, resolvedById: actor.id },
      });
      await this.activity.record(
        buildActivity(
          actor,
          meta,
          'table.session.opened',
          'TableSession',
          session.id,
          {
            tableNumber: table.number,
            accountMode: 'SHARED',
            source: 'open_request',
            requestId: request.id,
            requesterAlias: request.alias,
          },
          { tableId: table.id, sessionId: session.id },
        ),
        tx,
      );
      await this.activity.record(
        buildActivity(
          actor,
          meta,
          'table.open_request.accepted',
          'TableOpenRequest',
          request.id,
          { tableNumber: table.number, alias: request.alias, sessionId: session.id },
          { tableId: table.id, sessionId: session.id },
        ),
        tx,
      );
      const fresh = await this.findSession(tx, actor.branchId, session.id);
      const payload: TableSessionEvent = {
        branchId: actor.branchId,
        sessionId: fresh.id,
        tableId: fresh.tableId,
        tableNumber: table.number,
        accountMode: fresh.accountMode,
        openedById: actor.id,
        occurredAt: new Date().toISOString(),
      };
      await this.outbox.enqueueInTx(tx, DOMAIN_EVENTS.TABLE_SESSION_OPENED, payload);
      return { session: fresh, tableNumber: table.number };
    });

    return toSessionResponse(result.session);
  }

  async rejectOpenRequest(
    tableId: number,
    requestId: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockTableRow(tx, tableId);
      if (!locked) throw new NotFoundException('La mesa no existe.');
      const table = await tx.table.findFirst({
        where: { id: tableId, branchId: actor.branchId },
        select: { id: true, number: true },
      });
      if (!table) throw new NotFoundException('La mesa no existe.');
      const request = await tx.tableOpenRequest.findFirst({
        where: { id: requestId, tableId, branchId: actor.branchId },
      });
      if (!request) throw new NotFoundException('La solicitud no existe.');
      if (request.status !== 'PENDIENTE') {
        throw new ConflictException('La solicitud ya fue atendida.');
      }
      await tx.tableOpenRequest.update({
        where: { id: request.id },
        data: { status: 'RECHAZADA', resolvedAt: new Date(), resolvedById: actor.id },
      });
      await this.activity.record(
        buildActivity(
          actor,
          meta,
          'table.open_request.rejected',
          'TableOpenRequest',
          request.id,
          { tableNumber: table.number, alias: request.alias },
          { tableId: table.id },
        ),
        tx,
      );
    });
    return { success: true, id: requestId };
  }

  async changeMode(
    id: number,
    input: UpdateSessionInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<SessionResponse> {
    const session = await this.prisma.$transaction(async (tx) => {
      const locked = await lockSessionRow(tx, id);
      if (!locked) throw new NotFoundException('La sesión no existe.');
      const existing = await tx.tableSession.findFirst({
        where: { id, branchId: actor.branchId },
        include: { checks: { select: { id: true, status: true } } },
      });
      if (!existing) throw new NotFoundException('La sesión no existe.');
      if (existing.closedAt) {
        throw new ConflictException('La sesión ya está cerrada.');
      }
      if (existing.accountMode === input.accountMode) {
        return this.findSession(tx, actor.branchId, id);
      }
      if (existing.checks.some((check) => check.status === 'PAGADA')) {
        throw new ConflictException(
          'No se puede cambiar el modo de cuenta cuando ya hay cuentas pagadas.',
        );
      }
      const openChecks = existing.checks.filter((check) => check.status === 'ABIERTA');
      if (input.accountMode === 'SHARED' && openChecks.length > 1) {
        throw new ConflictException(
          'No se puede volver a cuenta compartida con varias cuentas abiertas. Mueve los ítems antes.',
        );
      }

      await tx.tableSession.update({
        where: { id },
        data: { accountMode: input.accountMode },
      });
      await this.activity.record(
        buildActivity(
          actor,
          meta,
          'table.session.mode_changed',
          'TableSession',
          id,
          { previousMode: existing.accountMode, accountMode: input.accountMode },
          { tableId: existing.tableId, sessionId: id },
        ),
        tx,
      );
      return this.findSession(tx, actor.branchId, id);
    });
    return toSessionResponse(session);
  }

  async closeSession(
    id: number,
    input: CloseSessionInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<SessionResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await lockSessionRow(tx, id);
      if (!locked) throw new NotFoundException('La sesión no existe.');
      const session = await tx.tableSession.findFirst({
        where: { id, branchId: actor.branchId },
        include: {
          table: { select: { id: true, number: true, isActive: true } },
        },
      });
      if (!session) throw new NotFoundException('La sesión no existe.');
      if (session.closedAt) {
        throw new ConflictException('La sesión ya está cerrada.');
      }

      const checkRows = await tx.check.findMany({
        where: { sessionId: id },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      await lockCheckRows(
        tx,
        checkRows.map((row) => row.id),
      );
      const checks = await tx.check.findMany({
        where: { sessionId: id },
        include: {
          orderItems: { select: { status: true } },
          payments: { select: { id: true } },
        },
        orderBy: { id: 'asc' },
      });

      const now = new Date();
      const annulledCheckIds: number[] = [];
      for (const check of checks) {
        if (check.status !== 'ABIERTA') continue;
        const activeItems = check.orderItems.filter((item) => item.status !== 'ANULADO').length;
        if (activeItems > 0) {
          throw new ConflictException(
            `No se puede cerrar la mesa: la cuenta "${check.label ?? `#${check.id}`}" sigue abierta.`,
          );
        }
        if (check.payments.length > 0) {
          throw new ConflictException(
            `No se puede cerrar la mesa: la cuenta "${check.label ?? `#${check.id}`}" tiene pagos registrados.`,
          );
        }
        await tx.check.update({
          where: { id: check.id },
          data: { status: 'ANULADA', total: new Prisma.Decimal(0), closedAt: now },
        });
        annulledCheckIds.push(check.id);
      }

      await tx.tableSession.update({
        where: { id },
        data: {
          closedAt: now,
          closedById: actor.id,
          closeReason: input.reason ?? null,
        },
      });
      const tableStatus: TableStatus = session.table.isActive ? 'LIBRE' : 'INACTIVA';
      await tx.table.update({
        where: { id: session.tableId },
        data: { status: tableStatus },
      });

      await this.activity.record(
        buildActivity(
          actor,
          meta,
          'table.session.closed',
          'TableSession',
          id,
          {
            tableId: session.tableId,
            tableNumber: session.table.number,
            reason: input.reason ?? null,
            annulledCheckIds,
            checks: checks.map((check) => ({
              id: check.id,
              label: check.label,
              status: annulledCheckIds.includes(check.id) ? 'ANULADA' : check.status,
              total: formatMoney(check.total),
            })),
          },
          { tableId: session.tableId, sessionId: id },
        ),
        tx,
      );

      const fresh = await this.findSession(tx, actor.branchId, id);
      const payload: TableSessionEvent = {
        branchId: actor.branchId,
        sessionId: fresh.id,
        tableId: session.tableId,
        tableNumber: session.table.number,
        closedById: actor.id,
        occurredAt: new Date().toISOString(),
      };
      await this.outbox.enqueueInTx(tx, DOMAIN_EVENTS.TABLE_SESSION_CLOSED, payload);
      return {
        session: fresh,
        tableNumber: session.table.number,
        tableId: session.tableId,
      };
    });

    return toSessionResponse(result.session);
  }

  // ------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------

  private async findSession(
    client: Prisma.TransactionClient | PrismaService,
    branchId: number,
    id: number,
  ): Promise<SessionWithRelations> {
    const session = await client.tableSession.findFirst({
      where: { id, branchId },
      include: sessionInclude,
    });
    if (!session) throw new NotFoundException('La sesión no existe.');
    return session;
  }

  private async assertNumberAvailable(
    tx: Prisma.TransactionClient,
    branchId: number,
    number: string,
    excludeId?: number,
  ): Promise<void> {
    const duplicate = await tx.table.findFirst({
      where: {
        branchId,
        number,
        ...(excludeId !== undefined ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException('Ya existe una mesa con ese número en este local.');
    }
  }

  private async assertAssignableWaiter(
    tx: Prisma.TransactionClient,
    branchId: number,
    userId: number,
  ): Promise<void> {
    const membership = await tx.userBranch.findUnique({
      where: { userId_branchId: { userId, branchId } },
      select: { user: { select: { id: true, isActive: true } } },
    });
    if (!membership || !membership.user.isActive) {
      throw new BadRequestException(
        'El mesero indicado no existe, está inactivo o no pertenece a este local.',
      );
    }
  }

  private async generateUniqueQrToken(tx: Prisma.TransactionClient): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const token = randomBytes(24).toString('base64url');
      const existing = await tx.table.findUnique({
        where: { qrToken: token },
        select: { id: true },
      });
      if (!existing) return token;
    }
    throw new Error('No se pudo generar un token QR único.');
  }

  private toQrResponse(table: {
    id: number;
    number: string;
    qrToken: string;
    qrGeneratedAt: Date;
  }): TableQrResponse {
    const base = (
      this.config.get<string>('PUBLIC_APP_URL') ??
      this.config.get<string>('CUSTOMER_APP_URL') ??
      'http://localhost:5174'
    ).replace(/\/+$/, '');
    return {
      tableId: table.id,
      number: table.number,
      qrToken: table.qrToken,
      qrGeneratedAt: table.qrGeneratedAt,
      qrUrl: `${base}${CUSTOMER_TABLE_PATH}/${table.qrToken}`,
    };
  }
}
