import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { CorsIoAdapter } from './common/adapters/cors-io.adapter';
import { RedisService } from './common/redis/redis.service';
import { parseTrustProxy } from './common/trust-proxy';

// Las imagenes viajan como dataURL base64 en JSON: 5 MB binarios ~6.7 MB de
// texto y el esquema compartido acepta hasta 7,200,000 caracteres. El limite
// por defecto de Express (100 KB) cortaba cualquier foto real con 413.
const JSON_BODY_LIMIT = '8mb';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  const config = app.get(ConfigService);
  const logger = new Logger('Bootstrap');

  // `useBodyParser` usa el parser de @nestjs/platform-express sin importar
  // `express` directamente (no es dependencia directa de la API en pnpm).
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
  app.useBodyParser('urlencoded', { limit: JSON_BODY_LIMIT, extended: true });
  app.setGlobalPrefix('api');

  // Detrás de un proxy inverso, confiar en X-Forwarded-For permite que el rate
  // limit y el ActivityLog usen la IP real del cliente. Desactivado por defecto.
  const trustProxy = parseTrustProxy(config.get<string>('TRUST_PROXY'));
  if (trustProxy !== null) {
    app.set('trust proxy', trustProxy);
    logger.log('trust proxy habilitado para X-Forwarded-For.');
  }

  // Cabeceras de seguridad HTTP. La API solo sirve JSON/CSV; no usa CSP de HTML.
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));

  const corsOrigins = (config.get<string>('CORS_ORIGINS') ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  const cors = {
    origin: corsOrigins.length > 0 ? corsOrigins : (false as const),
    credentials: true,
    // Permite que el frontend lea el nombre del archivo y el aviso de truncado.
    exposedHeaders: ['Content-Disposition', 'X-Export-Truncated'],
  };

  app.enableCors(cors);
  app.useWebSocketAdapter(new CorsIoAdapter(app, cors, app.get(RedisService)));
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
