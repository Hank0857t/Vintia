import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { Server, ServerOptions } from 'socket.io';

export interface CorsSettings {
  origin: string[] | false;
  credentials: boolean;
}

/**
 * Adaptador WebSocket (socket.io) sobre el mismo servidor HTTP de la API.
 * Aplica la misma política CORS que REST (`CORS_ORIGINS`).
 */
export class CorsIoAdapter extends IoAdapter {
  constructor(
    app: INestApplicationContext,
    private readonly cors: CorsSettings,
  ) {
    super(app);
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    return super.createIOServer(port, { ...options, cors: this.cors }) as Server;
  }
}
