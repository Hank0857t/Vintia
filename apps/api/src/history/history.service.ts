import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type ActivityLog } from '@prisma/client';
import type {
  ActorType,
  HistoryExportQuery,
  HistoryListQuery,
} from '@vintia/shared';
import { can, type AuthUser } from '../common/auth/auth-user';
import { CSV_MAX_ROWS, csvCell, csvDocument } from '../common/csv';
import { resolveDateRange, type ResolvedDateRange } from '../common/date-range';
import { PERMISSIONS } from '@vintia/shared';
import { PrismaService } from '../prisma/prisma.service';
import { formatInTimezone } from '../attendance/time.utils';

export interface HistoryItemResponse {
  id: string;
  occurredAt: string;
  branchId: number;
  actorType: ActorType;
  actorId: string | null;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  tableId: number | null;
  sessionId: number | null;
  cashRegisterId: number | null;
  metadata: unknown;
  ip: string | null;
  deviceInfo: string | null;
}

export interface HistoryListResponse {
  items: HistoryItemResponse[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface HistoryCsvResponse {
  filename: string;
  content: string;
  truncated: boolean;
}

type HistoryFilters = Omit<HistoryListQuery, 'page' | 'pageSize'>;

function toHistoryItem(row: ActivityLog): HistoryItemResponse {
  return {
    id: row.id.toString(),
    occurredAt: row.occurredAt.toISOString(),
    branchId: row.branchId,
    actorType: row.actorType,
    actorId: row.actorId,
    actorName: row.actorName,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    tableId: row.tableId,
    sessionId: row.sessionId,
    cashRegisterId: row.cashRegisterId,
    metadata: row.metadata ?? null,
    ip: row.ip,
    deviceInfo: row.deviceInfo,
  };
}

/**
 * Historial general y propio sobre `ActivityLog` (solo lectura; la tabla es
 * inmutable y sin FKs). Las consultas se filtran siempre por el local del
 * actor y por rango de días de negocio en su zona horaria.
 */
@Injectable()
export class HistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(actor: AuthUser, query: HistoryListQuery): Promise<HistoryListResponse> {
    return this.queryList(actor, query, undefined);
  }

  async listMine(actor: AuthUser, query: HistoryListQuery): Promise<HistoryListResponse> {
    return this.queryList(actor, query, String(actor.id));
  }

  async exportCsv(
    actor: AuthUser,
    query: HistoryExportQuery,
  ): Promise<HistoryCsvResponse> {
    const branch = await this.getBranch(actor.branchId);
    const range = resolveDateRange(branch.timezone, query.from, query.to, 29);
    const forcedActorId =
      query.scope === 'mine' || !can(actor, PERMISSIONS.historial.ver)
        ? String(actor.id)
        : undefined;
    const where = this.buildWhere(branch.id, range, query, forcedActorId);

    const fetched = await this.prisma.activityLog.findMany({
      where,
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      take: CSV_MAX_ROWS + 1,
    });
    const truncated = fetched.length > CSV_MAX_ROWS;
    const rows = truncated ? fetched.slice(0, CSV_MAX_ROWS) : fetched;

    const header = [
      'ID',
      'Fecha',
      'Tipo de actor',
      'Actor ID',
      'Actor',
      'Acción',
      'Entidad',
      'ID entidad',
      'Mesa',
      'Sesión',
      'Caja',
      'Metadatos',
      'IP',
      'Dispositivo',
    ];
    const lines: string[] = [header.map(csvCell).join(',')];
    for (const row of rows) {
      lines.push(
        [
          row.id.toString(),
          formatInTimezone(row.occurredAt, branch.timezone, 'yyyy-LL-dd HH:mm:ss'),
          row.actorType,
          row.actorId ?? '',
          row.actorName,
          row.action,
          row.entityType,
          row.entityId,
          row.tableId ?? '',
          row.sessionId ?? '',
          row.cashRegisterId ?? '',
          row.metadata === null ? '' : JSON.stringify(row.metadata),
          row.ip ?? '',
          row.deviceInfo ?? '',
        ]
          .map(csvCell)
          .join(','),
      );
    }
    return {
      filename: `historial_${range.from}_a_${range.to}.csv`,
      content: csvDocument(lines),
      truncated,
    };
  }

  private async queryList(
    actor: AuthUser,
    query: HistoryListQuery,
    forcedActorId: string | undefined,
  ): Promise<HistoryListResponse> {
    const branch = await this.getBranch(actor.branchId);
    const range = resolveDateRange(branch.timezone, query.from, query.to, 29);
    const where = this.buildWhere(branch.id, range, query, forcedActorId);
    const skip = (query.page - 1) * query.pageSize;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.activityLog.count({ where }),
      this.prisma.activityLog.findMany({
        where,
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.pageSize,
      }),
    ]);
    return {
      items: rows.map(toHistoryItem),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  private buildWhere(
    branchId: number,
    range: ResolvedDateRange,
    query: HistoryFilters,
    forcedActorId: string | undefined,
  ): Prisma.ActivityLogWhereInput {
    const where: Prisma.ActivityLogWhereInput = {
      branchId,
      occurredAt: { gte: range.startUtc, lt: range.endUtc },
    };
    const actorId =
      forcedActorId ?? (query.userId !== undefined ? String(query.userId) : undefined);
    if (actorId !== undefined) where.actorId = actorId;
    if (query.actorType !== undefined) where.actorType = query.actorType;
    if (query.action) where.action = query.action;
    if (query.entityType) where.entityType = query.entityType;
    if (query.tableId !== undefined) where.tableId = query.tableId;
    if (query.sessionId !== undefined) where.sessionId = query.sessionId;
    if (query.cashRegisterId !== undefined) where.cashRegisterId = query.cashRegisterId;
    if (query.search) {
      where.OR = [
        { actorName: { contains: query.search, mode: 'insensitive' } },
        { action: { contains: query.search, mode: 'insensitive' } },
        { entityType: { contains: query.search, mode: 'insensitive' } },
        { entityId: query.search },
      ];
    }
    return where;
  }

  private async getBranch(branchId: number): Promise<{ id: number; timezone: string }> {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { id: true, timezone: true },
    });
    if (!branch) throw new NotFoundException('El local no existe.');
    return branch;
  }
}
