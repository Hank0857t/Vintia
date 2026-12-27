import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, type IdempotencyKey } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Vigencia de una clave de idempotencia ya respondida. */
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export interface ClaimParams {
  userId?: number;
  guestId?: number;
  key: string;
  action: string;
  requestHash: string;
}

export type ClaimResult =
  | { kind: 'claimed'; id: number }
  | { kind: 'replay'; statusCode: number; body: unknown }
  | { kind: 'conflict'; message: string };

export interface CompleteParams {
  id: number;
  statusCode: number;
  body: unknown;
}

/**
 * Serialización canónica para calcular la huella de la solicitud: el orden de
 * las llaves no debe cambiar el hash.
 */
function stableSerialize(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerialize(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableSerialize(record[key])}`)
    .join(',')}}`;
}

/**
 * Almacén de claves de idempotencia (`IdempotencyKey`), por usuario del
 * personal o por invitado de una sesión de mesa.
 *
 * Ciclo de vida:
 * 1. `claim` reserva la clave. Si ya fue completada, devuelve la respuesta
 *    guardada; si sigue en curso (o quedó huérfana), responde conflicto.
 * 2. `complete` guarda el estado HTTP y el cuerpo de la respuesta original.
 * 3. `release` libera la reserva solo si la operación falló antes de completarse.
 */
@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  hashRequest(payload: unknown): string {
    return createHash('sha256').update(stableSerialize(payload)).digest('hex');
  }

  async claim(params: ClaimParams): Promise<ClaimResult> {
    const hasStaff = params.userId !== undefined;
    const hasGuest = params.guestId !== undefined;
    if (hasStaff === hasGuest) {
      throw new Error('La clave de idempotencia debe tener un único dueño (usuario o invitado).');
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const existing =
        params.userId !== undefined
          ? await this.prisma.idempotencyKey.findUnique({
              where: { userId_key: { userId: params.userId, key: params.key } },
            })
          : await this.prisma.idempotencyKey.findUnique({
              where: { guestId_key: { guestId: params.guestId as number, key: params.key } },
            });

      if (existing) {
        const evaluated = await this.evaluateExisting(existing, params);
        if (evaluated) return evaluated;
        continue;
      }

      try {
        const created = await this.prisma.idempotencyKey.create({
          data: {
            userId: params.userId ?? null,
            guestId: params.guestId ?? null,
            key: params.key,
            action: params.action,
            requestHash: params.requestHash,
            expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
          },
          select: { id: true },
        });
        return { kind: 'claimed', id: created.id };
      } catch (error: unknown) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          // Otra solicitud simultánea ganó la reserva: se vuelve a evaluar.
          continue;
        }
        throw error;
      }
    }

    return {
      kind: 'conflict',
      message: 'No se pudo procesar la clave de idempotencia. Intenta nuevamente.',
    };
  }

  @Cron(CronExpression.EVERY_HOUR, { name: 'idempotency-cleanup' })
  async cleanupExpired(): Promise<void> {
    await this.prisma.idempotencyKey.deleteMany({
      where: { expiresAt: { lte: new Date() } },
    });
  }

  async complete(params: CompleteParams): Promise<void> {
    const responseBody =
      params.body === undefined || params.body === null
        ? Prisma.JsonNull
        : (JSON.parse(JSON.stringify(params.body)) as Prisma.InputJsonValue);

    await this.prisma.idempotencyKey.update({
      where: { id: params.id },
      data: { responseStatus: params.statusCode, responseBody },
    });
  }

  /** Libera la reserva cuando la operación falló antes de completarse. */
  async release(id: number): Promise<void> {
    await this.prisma.idempotencyKey.deleteMany({
      where: { id, responseStatus: null },
    });
  }

  /**
   * Devuelve la respuesta guardada, un conflicto o `null` si la clave caducó y
   * puede reutilizarse. Una clave "en proceso" nunca se borra ni se reejecuta:
   * se responde conflicto para no duplicar una acción que pudo haberse aplicado.
   */
  private async evaluateExisting(
    existing: IdempotencyKey,
    params: ClaimParams,
  ): Promise<ClaimResult | null> {
    const now = Date.now();

    if (existing.action !== params.action || existing.requestHash !== params.requestHash) {
      return {
        kind: 'conflict',
        message: 'La clave de idempotencia ya fue usada con una solicitud distinta.',
      };
    }

    if (existing.expiresAt !== null && existing.expiresAt.getTime() <= now) {
      await this.prisma.idempotencyKey.deleteMany({ where: { id: existing.id } });
      return null;
    }

    if (existing.responseStatus === null) {
      return {
        kind: 'conflict',
        message:
          'Ya hay una solicitud en curso o sin confirmar con esta clave de idempotencia. Espera un momento o usa una clave nueva.',
      };
    }

    return {
      kind: 'replay',
      statusCode: existing.responseStatus,
      body: existing.responseBody ?? null,
    };
  }
}
