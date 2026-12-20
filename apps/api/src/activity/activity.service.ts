import { Injectable, Logger } from '@nestjs/common';
import { Prisma, type ActorType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface ActivityRecordInput {
  branchId: number;
  actorType: ActorType;
  actorId?: string | null;
  actorName: string;
  /** Acción puntual, por ejemplo `order.item.delivered` o `attendance.clock_in`. */
  action: string;
  entityType: string;
  entityId: string;
  tableId?: number | null;
  sessionId?: number | null;
  cashRegisterId?: number | null;
  metadata?: Record<string, unknown> | null;
  ip?: string | null;
  deviceInfo?: string | null;
}

/**
 * Escritura del historial unificado (`ActivityLog`).
 *
 * `ActivityLog` es solo de inserción: no existe ningún método para editar o
 * eliminar registros. Las operaciones críticas llaman a `record` pasando el
 * cliente de su transacción (`tx`) para que el cambio y su huella se
 * confirmen o reviertan juntos.
 */
@Injectable()
export class ActivityService {
  private readonly logger = new Logger(ActivityService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(
    entry: ActivityRecordInput,
    client?: Prisma.TransactionClient,
  ): Promise<void> {
    const db = client ?? this.prisma;
    const metadata = entry.metadata
      ? (JSON.parse(JSON.stringify(entry.metadata)) as Prisma.InputJsonValue)
      : Prisma.JsonNull;

    await db.activityLog.create({
      data: {
        branchId: entry.branchId,
        actorType: entry.actorType,
        actorId: entry.actorId ?? null,
        actorName: entry.actorName,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        tableId: entry.tableId ?? null,
        sessionId: entry.sessionId ?? null,
        cashRegisterId: entry.cashRegisterId ?? null,
        metadata,
        ip: entry.ip ?? null,
        deviceInfo: entry.deviceInfo ?? null,
      },
    });
  }

  /**
   * Variante para eventos de dominio no críticos: si el historial falla, se
   * registra el error pero no se tumba la operación principal.
   */
  async recordSafely(entry: ActivityRecordInput): Promise<void> {
    try {
      await this.record(entry);
    } catch (error: unknown) {
      this.logger.error(
        `No se pudo registrar la actividad "${entry.action}" para ${entry.entityType}#${entry.entityId}.`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
