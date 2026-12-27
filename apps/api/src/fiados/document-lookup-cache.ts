import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { RedisService } from '../common/redis/redis.service';

const TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Cache de consultas de documento por local con TTL de 24 h. Usa memoria
 * siempre y Redis cuando `REDIS_URL` esta configurado; la clave lleva el hash
 * del documento para no guardar el numero plano.
 */
@Injectable()
export class DocumentLookupCache {
  private readonly memory = new Map<string, { value: string; expiresAt: number }>();

  constructor(private readonly redis: RedisService) {}

  private key(branchId: number, documentType: string, documentNumber: string): string {
    const hash = createHash('sha256').update(documentNumber).digest('hex');
    return `vintia:doc-lookup:${branchId}:${documentType}:${hash}`;
  }

  async get<T>(branchId: number, documentType: string, documentNumber: string): Promise<T | null> {
    const key = this.key(branchId, documentType, documentNumber);
    const now = Date.now();
    const local = this.memory.get(key);
    if (local) {
      if (local.expiresAt > now) {
        return JSON.parse(local.value) as T;
      }
      this.memory.delete(key);
    }
    const remote = await this.redis.get(key);
    if (!remote) return null;
    try {
      const parsed = JSON.parse(remote) as T;
      this.memory.set(key, { value: remote, expiresAt: now + TTL_MS });
      return parsed;
    } catch {
      return null;
    }
  }

  async set(branchId: number, documentType: string, documentNumber: string, value: unknown): Promise<void> {
    const key = this.key(branchId, documentType, documentNumber);
    const serialized = JSON.stringify(value);
    this.memory.set(key, { value: serialized, expiresAt: Date.now() + TTL_MS });
    await this.redis.set(key, serialized, TTL_MS);
  }
}
