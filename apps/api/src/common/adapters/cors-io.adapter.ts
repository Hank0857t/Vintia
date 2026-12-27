import { createAdapter } from '@socket.io/redis-adapter';
import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { Server, ServerOptions } from 'socket.io';
import type { RedisService } from '../redis/redis.service';

export interface CorsSettings {
  origin: string[] | false;
  credentials: boolean;
}

/**
 * Adaptador WebSocket (socket.io) sobre el mismo servidor HTTP de la API.
 * Aplica la misma politica CORS que REST (CORS_ORIGINS). Con Redis configurado
 * usa el adaptador de Redis para difundir eventos entre instancias.
 */
export class CorsIoAdapter extends IoAdapter {
  constructor(
    app: INestApplicationContext,
    private readonly cors: CorsSettings,
    private readonly redis?: RedisService,
  ) {
    super(app);
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const server = super.createIOServer(port, { ...options, cors: this.cors }) as Server;
    if (this.redis?.isEnabled()) {
      const publishClient = this.redis.createDedicatedClient();
      const subscribeClient = this.redis.createDedicatedClient();
      if (publishClient && subscribeClient) {
        server.adapter(createAdapter(publishClient, subscribeClient));
      }
    }
    return server;
  }
}
