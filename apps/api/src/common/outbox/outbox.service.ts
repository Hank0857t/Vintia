import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

interface ClaimedEvent {
  id: number;
  eventName: string;
  payload: Prisma.JsonValue;
  attempts: number;
}

const BATCH_SIZE = 25;
const LOCK_MS = 30_000;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Outbox de eventos de dominio en PostgreSQL.
 *
 * Los eventos se guardan en `OutboxEvent` antes de despacharse y un poller los
 * reclama con `FOR UPDATE SKIP LOCKED` para que una sola instancia los procese.
 * Si el proceso cae o un listener falla, el evento queda pendiente y se
 * reintenta con backoff. Con Redis + adaptador de Socket.IO, el gateway de la
 * instancia que procesa difunde a las salas de todas las instancias.
 */
@Injectable()
export class OutboxService {
  private readonly logger = new Logger(OutboxService.name);
  private processing = false;
  private lastCleanupAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async enqueueInTx(
    tx: Prisma.TransactionClient,
    eventName: string,
    payload: object,
  ): Promise<void> {
    const json = JSON.parse(JSON.stringify(payload)) as Prisma.InputJsonValue;
    await tx.outboxEvent.create({
      data: { eventName, payload: json, availableAt: new Date() },
    });
  }

  async enqueue(eventName: string, payload: object): Promise<void> {
    await this.enqueueInTx(this.prisma, eventName, payload);
    setImmediate(() => {
      void this.processPending();
    });
  }

  @Interval(200)
  async processPending(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      const rows = await this.claimBatch();
      for (const row of rows) {
        await this.dispatch(row);
      }
      await this.cleanupOld();
      if (rows.length === BATCH_SIZE) {
        setImmediate(() => {
          void this.processPending();
        });
      }
    } catch (error: unknown) {
      // Un fallo de lectura se reintenta en el siguiente intervalo.
      this.logger.warn(
        `No se pudo procesar el outbox: ${error instanceof Error ? error.message : 'error desconocido'}`,
      );
    } finally {
      this.processing = false;
    }
  }

  private async claimBatch(): Promise<ClaimedEvent[]> {
    const now = new Date();
    const lockUntil = new Date(now.getTime() + LOCK_MS);
    return this.prisma.$transaction(async (tx) => {
      const ids = await tx.$queryRaw<Array<{ id: number }>>`
        SELECT "id" FROM "OutboxEvent"
        WHERE "processedAt" IS NULL
          AND "availableAt" <= (NOW() AT TIME ZONE 'UTC')
          AND ("lockedUntil" IS NULL OR "lockedUntil" < (NOW() AT TIME ZONE 'UTC'))
        ORDER BY "id" ASC
        LIMIT ${BATCH_SIZE}
        FOR UPDATE SKIP LOCKED
      `;
      if (ids.length === 0) return [];
      const idList = ids.map((row) => row.id);
      await tx.outboxEvent.updateMany({
        where: { id: { in: idList } },
        data: { lockedUntil: lockUntil },
      });
      return tx.outboxEvent.findMany({
        where: { id: { in: idList } },
        orderBy: { id: 'asc' },
        select: { id: true, eventName: true, payload: true, attempts: true },
      });
    });
  }

  private async dispatch(row: ClaimedEvent): Promise<void> {
    try {
      await this.eventEmitter.emitAsync(row.eventName, row.payload);
      await this.prisma.outboxEvent.update({
        where: { id: row.id },
        data: { processedAt: new Date(), lockedUntil: null, lastError: null },
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Error desconocido';
      const delayMs = Math.min(
        60_000,
        500 * 2 ** Math.min(row.attempts, 6),
      );
      await this.prisma.outboxEvent.update({
        where: { id: row.id },
        data: {
          attempts: { increment: 1 },
          lockedUntil: null,
          availableAt: new Date(Date.now() + delayMs),
          lastError: message.slice(0, 500),
        },
      });
    }
  }

  private async cleanupOld(): Promise<void> {
    const now = Date.now();
    if (now - this.lastCleanupAt < 60 * 60 * 1000) return;
    this.lastCleanupAt = now;
    await this.prisma.outboxEvent.deleteMany({
      where: { processedAt: { lt: new Date(now - RETENTION_MS) } },
    });
  }
}
