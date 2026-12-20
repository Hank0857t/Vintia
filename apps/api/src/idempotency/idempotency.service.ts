import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma, type IdempotencyKey } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Vigencia de una clave de idempotencia ya respondida. */
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Si una solicitud quedó "en proceso" más de este tiempo (proceso caído a
 * mitad de camino), la clave se libera para que el cliente pueda reintentar.
 */
const STALE_PROCESSING_MS = 2 * 60 * 1000;

export interface ClaimParams {
  userId: number;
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
 * Almacén de claves de idempotencia (`IdempotencyKey`, única por usuario).
 *
 * Ciclo de vida:
 * 1. `claim` reserva la clave. Si ya fue completada, devuelve la respuesta
 *    guardada; si está en curso, responde conflicto.
 * 2. `complete` guarda el estado HTTP y el cuerpo de la respuesta original.
 * 3. `release` libera la reserva si la operación falló, para permitir reintentos.
 */
@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  hashRequest(payload: unknown): string {
    return createHash('sha256').update(stableSerialize(payload)).digest('hex');
  }

  async claim(params: ClaimParams): Promise<ClaimResult> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const existing = await this.prisma.idempotencyKey.findUnique({
        where: { userId_key: { userId: params.userId, key: params.key } },
      });

      if (existing) {
        const evaluated = await this.evaluateExisting(existing, params);
        if (evaluated) return evaluated;
        continue;
      }

      try {
        const created = await this.prisma.idempotencyKey.create({
          data: {
            userId: params.userId,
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

  /** Devuelve la respuesta guardada, un conflicto o `null` si la clave caducó y hay que reintentar. */
  private async evaluateExisting(
    existing: IdempotencyKey,
    params: ClaimParams,
  ): Promise<ClaimResult | null> {
    const now = Date.now();

    if (existing.expiresAt !== null && existing.expiresAt.getTime() <= now) {
      await this.prisma.idempotencyKey.deleteMany({ where: { id: existing.id } });
      return null;
    }

    if (existing.action !== params.action || existing.requestHash !== params.requestHash) {
      return {
        kind: 'conflict',
        message: 'La clave de idempotencia ya fue usada con una solicitud distinta.',
      };
    }

    if (existing.responseStatus !== null) {
      return {
        kind: 'replay',
        statusCode: existing.responseStatus,
        body: existing.responseBody ?? null,
      };
    }

    if (now - existing.createdAt.getTime() > STALE_PROCESSING_MS) {
      await this.prisma.idempotencyKey.deleteMany({
        where: { id: existing.id, responseStatus: null },
      });
      return null;
    }

    return {
      kind: 'conflict',
      message: 'Ya hay una solicitud en curso con esta clave de idempotencia. Espera un momento.',
    };
  }
}
