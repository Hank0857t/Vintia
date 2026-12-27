import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

const LOG_THROTTLE_MS = 30_000;

/**
 * Cliente Redis opcional para despliegues con mas de una instancia de API.
 * Sin `REDIS_URL` la API funciona igual que antes (adaptador Socket.IO en
 * memoria, rate limit en memoria, cron local y cache de permisos local).
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly url: string | null;
  private readonly client: Redis | null = null;
  private readonly subscriber: Redis | null = null;
  private readonly dedicatedClients: Redis[] = [];
  private readonly handlers = new Map<string, (message: string) => void>();
  private lastWarningAt = 0;

  constructor(config: ConfigService) {
    const configured = (config.get<string>('REDIS_URL') ?? '').trim();
    this.url = configured.length > 0 ? configured : null;
    if (this.url === null) return;
    this.client = this.createClient(this.url);
    this.subscriber = this.createClient(this.url);
    this.subscriber.on('message', (channel, message) => {
      this.handlers.get(channel)?.(message);
    });
  }

  isEnabled(): boolean {
    return this.client !== null && this.url !== null;
  }

  getClient(): Redis | null {
    return this.client;
  }

  createDedicatedClient(): Redis | null {
    if (this.url === null) return null;
    const client = this.createClient(this.url);
    this.dedicatedClients.push(client);
    return client;
  }

  private createClient(url: string): Redis {
    const client = new Redis(url, {
      maxRetriesPerRequest: 2,
      enableOfflineQueue: true,
      retryStrategy: (times) => Math.min(times * 250, 2_000),
    });
    client.on('error', (error: Error) => this.warn(`Redis: ${error.message}`));
    client.on('ready', () => this.logger.log('Redis conectado.'));
    return client;
  }

  private warn(message: string): void {
    const now = Date.now();
    if (now - this.lastWarningAt < LOG_THROTTLE_MS) return;
    this.lastWarningAt = now;
    this.logger.warn(message);
  }

  async publish(channel: string, message: string): Promise<void> {
    if (!this.client) return;
    try {
      await this.client.publish(channel, message);
    } catch (error: unknown) {
      this.warn(`No se pudo publicar en Redis: ${error instanceof Error ? error.message : 'error'}`);
    }
  }

  subscribe(channel: string, handler: (message: string) => void): void {
    if (!this.subscriber) return;
    this.handlers.set(channel, handler);
    void this.subscriber.subscribe(channel).catch((error: unknown) => {
      this.warn(
        `No se pudo suscribir a Redis (${channel}): ${error instanceof Error ? error.message : 'error'}`,
      );
    });
  }

  async get(key: string): Promise<string | null> {
    if (!this.client) return null;
    try {
      return await this.client.get(key);
    } catch (error: unknown) {
      this.warn(`Redis GET fallo: ${error instanceof Error ? error.message : 'error'}`);
      return null;
    }
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    if (!this.client) return;
    try {
      await this.client.set(key, value, 'PX', ttlMs);
    } catch (error: unknown) {
      this.warn(`Redis SET fallo: ${error instanceof Error ? error.message : 'error'}`);
    }
  }

  async deleteKeys(keys: readonly string[]): Promise<boolean> {
    if (!this.client || keys.length === 0) return false;
    try {
      await this.client.del(...keys);
      return true;
    } catch (error: unknown) {
      this.warn(`Redis DEL fallo: ${error instanceof Error ? error.message : 'error'}`);
      return false;
    }
  }

  async pttl(key: string): Promise<number | null> {
    if (!this.client) return null;
    try {
      return await this.client.pttl(key);
    } catch (error: unknown) {
      this.warn(`Redis PTTL fallo: ${error instanceof Error ? error.message : 'error'}`);
      return null;
    }
  }

  /** Contador con ventana fija: devuelve el total de intentos o null si Redis fallo. */
  async incrementWindowed(key: string, windowMs: number): Promise<number | null> {
    if (!this.client) return null;
    const script = `
      local hits = redis.call('INCR', KEYS[1])
      if hits == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
      return hits
    `;
    try {
      const result = await this.client.eval(script, 1, key, String(windowMs));
      return Number(result);
    } catch (error: unknown) {
      this.warn(`Redis INCR fallo: ${error instanceof Error ? error.message : 'error'}`);
      return null;
    }
  }

  /**
   * Registra un fallo en ventana; al alcanzar el maximo activa un bloqueo TTL y
   * reinicia el contador. Devuelve los ms de bloqueo (0 si aun no bloquea) o null.
   */
  async recordFailureWithLockout(
    key: string,
    windowMs: number,
    maxFailures: number,
    lockMs: number,
  ): Promise<number | null> {
    if (!this.client) return null;
    const lockKey = `${key}:lock`;
    const script = `
      local hits = redis.call('INCR', KEYS[1])
      if hits == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
      if hits >= tonumber(ARGV[2]) then
        redis.call('DEL', KEYS[1])
        redis.call('SET', KEYS[2], '1', 'PX', ARGV[3])
        return tonumber(ARGV[3])
      end
      return 0
    `;
    try {
      const result = await this.client.eval(
        script,
        2,
        key,
        lockKey,
        String(windowMs),
        String(maxFailures),
        String(lockMs),
      );
      return Number(result);
    } catch (error: unknown) {
      this.warn(`Redis fallo: ${error instanceof Error ? error.message : 'error'}`);
      return null;
    }
  }

  /** SET NX PX para locks puntuales (cron por minuto). Devuelve true si se obtuvo. */
  async tryAcquireLock(key: string, ttlMs: number): Promise<boolean> {
    if (!this.client) return true;
    try {
      const result = await this.client.set(key, '1', 'PX', ttlMs, 'NX');
      return result === 'OK';
    } catch (error: unknown) {
      this.warn(`Redis lock fallo: ${error instanceof Error ? error.message : 'error'}`);
      return true;
    }
  }

  async onModuleDestroy(): Promise<void> {
    const clients = [this.client, this.subscriber, ...this.dedicatedClients].filter(
      (client): client is Redis => client !== null,
    );
    await Promise.all(
      clients.map(async (client) => {
        try {
          await client.quit();
        } catch {
          client.disconnect();
        }
      }),
    );
  }
}
