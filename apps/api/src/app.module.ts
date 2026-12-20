import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HealthController } from './health/health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // En el monorepo el `.env` vive en la raíz; se mantiene `.env` local
      // como alternativa para despliegues de la API por separado.
      envFilePath: ['../../.env', '.env'],
    }),
  ],
  controllers: [HealthController],
})
export class AppModule {}
