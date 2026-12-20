import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { CorsIoAdapter } from './common/adapters/cors-io.adapter';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);
  const logger = new Logger('Bootstrap');

  app.setGlobalPrefix('api');

  // Cabeceras de seguridad HTTP. La API solo sirve JSON/CSV; no usa CSP de HTML.
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));

  const corsOrigins = (config.get<string>('CORS_ORIGINS') ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  const cors = {
    origin: corsOrigins.length > 0 ? corsOrigins : (false as const),
    credentials: true,
  };

  app.enableCors(cors);
  app.useWebSocketAdapter(new CorsIoAdapter(app, cors));
  app.enableShutdownHooks();

  const rawPort = config.get<string>('PORT') ?? '3000';
  const port = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
    throw new Error(`PORT inválido en .env: "${rawPort}".`);
  }

  await app.listen(port);
  logger.log(`Vintia API escuchando en http://localhost:${port}/api (WebSocket: socket.io).`);
}

void bootstrap();
