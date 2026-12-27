import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { RedisService } from '../common/redis/redis.service';
import { AttendanceService } from './attendance.service';

/**
 * Cierre automático de asistencias olvidadas.
 *
 * Cada minuto revisa las asistencias abiertas ligadas a un turno programado:
 * si ya pasó la hora de fin del turno más la tolerancia del local
 * (`LocalSettings.autoCloseToleranceMinutes`), las cierra a la hora de fin
 * programada, las deja en `PENDING_REVIEW` y registra `attendance.auto_closed`
 * en el historial. El cierre es convalidado por `updateMany` para no pisar una
 * salida marcada por el empleado en el mismo instante.
 */
@Injectable()
export class AttendanceScheduler {
  private readonly logger = new Logger(AttendanceScheduler.name);
  private running = false;

  constructor(
    private readonly attendance: AttendanceService,
    private readonly redis: RedisService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: 'attendance-auto-close' })
  async handleAutoClose(): Promise<void> {
    if (this.running) return;
    const bucket = Math.floor(Date.now() / 60_000);
    if (
      !(await this.redis.tryAcquireLock(`vintia:cron:attendance-auto-close:${bucket}`, 90_000))
    ) {
      return;
    }
    this.running = true;
    try {
      const closed = await this.attendance.autoCloseExpiredAttendances();
      if (closed > 0) {
        this.logger.log(`Cierre automático: ${closed} asistencia(s) pasaron a PENDING_REVIEW.`);
      }
    } catch (error: unknown) {
      this.logger.error(
        'Falló el cierre automático de asistencias.',
        error instanceof Error ? error.stack : undefined,
      );
    } finally {
      this.running = false;
    }
  }
}
