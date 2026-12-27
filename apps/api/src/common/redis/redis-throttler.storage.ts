import { Injectable, Logger } from '@nestjs/common';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';

interface StorageRecord {
  totalHits: number;
  timeToExpire: number;
  isBlocked: boolean;
  timeToBlockExpire: number;
}
import { RedisService } from './redis.service';

/**
 * Rate limit compartido en Redis. Si Redis falla, cae al storage local para no
 * tumbar la API; en operacion normal todas las instancias comparten contador.
 */
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private readonly fallback = new ThrottlerStorageService();
  private lastWarningAt = 0;

  constructor(private readonly redis: RedisService) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<StorageRecord> {
    const client = this.redis.getClient();
    if (!client) {
      return this.fallback.increment(key, ttl, limit, blockDuration, throttlerName);
    }
    try {
      const fullKey = `vintia:throttle:${throttlerName}:${key}`;
      const blockKey = `${fullKey}:block`;
      const blockTtl = await client.pttl(blockKey);
      if (blockTtl > 0) {
        return {
          totalHits: limit + 1,
          timeToExpire: 0,
          isBlocked: true,
          timeToBlockExpire: Math.ceil(blockTtl / 1000),
        };
      }
      const script = `
        local hits = redis.call('INCR', KEYS[1])
        if hits == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
        return {hits, redis.call('PTTL', KEYS[1])}
      `;
      const result = (await client.eval(script, 1, fullKey, String(ttl))) as [
        number,
        number,
      ];
      const hits = Number(result[0]);
      const pttl = Number(result[1]);
      let blocked = false;
      let timeToBlockExpire = 0;
      if (hits > limit) {
        const effectiveBlock = blockDuration > 0 ? blockDuration : ttl;
        await client.set(blockKey, '1', 'PX', effectiveBlock);
        const ms = await client.pttl(blockKey);
        blocked = true;
        timeToBlockExpire = Math.max(0, Math.ceil(ms / 1000));
      }
      return {
        totalHits: hits,
        timeToExpire: Math.max(0, Math.ceil(pttl / 1000)),
        isBlocked: blocked,
        timeToBlockExpire,
      };
    } catch (error: unknown) {
      const now = Date.now();
      if (now - this.lastWarningAt > 30_000) {
        this.lastWarningAt = now;
        this.logger.warn(
          `Rate limit Redis fallo, usando memoria local: ${error instanceof Error ? error.message : 'error'}`,
        );
      }
      return this.fallback.increment(key, ttl, limit, blockDuration, throttlerName);
    }
  }
}
