import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ActivityModule } from './activity/activity.module';
import { AttendanceModule } from './attendance/attendance.module';
import { AuthModule } from './auth/auth.module';
import { BillingModule } from './billing/billing.module';
import { CashModule } from './cash/cash.module';
import { ConfigurationModule } from './configuration/configuration.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { FiadosModule } from './fiados/fiados.module';
import { GuidesModule } from './guides/guides.module';
import { HistoryModule } from './history/history.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { OutboxModule } from './common/outbox/outbox.module';
import { RedisModule } from './common/redis/redis.module';
import { RedisService } from './common/redis/redis.service';
import { RedisThrottlerStorage } from './common/redis/redis-throttler.storage';
import { HealthController } from './health/health.controller';
import { IdempotencyInterceptor } from './idempotency/idempotency.interceptor';
import { IdempotencyModule } from './idempotency/idempotency.module';
import { InventoryModule } from './inventory/inventory.module';
import { NotificationsModule } from './notifications/notifications.module';
import { OrdersModule } from './orders/orders.module';
import { PrismaModule } from './prisma/prisma.module';
import { PublicModule } from './public/public.module';
import { RolesModule } from './roles/roles.module';
import { ShiftsModule } from './shifts/shifts.module';
import { TablesModule } from './tables/tables.module';
import { TakeawayModule } from './takeaway/takeaway.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // En el monorepo el `.env` vive en la raíz; se mantiene `.env` local
      // como alternativa para despliegues de la API por separado.
      envFilePath: ['../../.env', '.env'],
    }),
    RedisModule,
    OutboxModule,
    EventEmitterModule.forRoot(),
    ScheduleModule.forRoot(),
    // Límite general por IP (un local con varios invitados comparte salida);
    // login y refresh mantienen límites más estrictos con @Throttle.
    ThrottlerModule.forRootAsync({
      imports: [RedisModule],
      inject: [RedisService],
      useFactory: (redis: RedisService) => ({
        throttlers: [{ name: 'default', ttl: 60_000, limit: 1200 }],
        ...(redis.isEnabled() ? { storage: new RedisThrottlerStorage(redis) } : {}),
      }),
    }),
    PrismaModule,
    ActivityModule,
    IdempotencyModule,
    AuthModule,
    UsersModule,
    RolesModule,
    AttendanceModule,
    ShiftsModule,
    InventoryModule,
    CashModule,
    TablesModule,
    NotificationsModule,
    OrdersModule,
    PublicModule,
    HistoryModule,
    DashboardModule,
    ConfigurationModule,
    GuidesModule,
    TakeawayModule,
    FiadosModule,
    BillingModule,
  ],
  controllers: [HealthController],
  providers: [
    // El orden importa: primero rate limit, luego autenticación y permisos.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
})
export class AppModule {}
