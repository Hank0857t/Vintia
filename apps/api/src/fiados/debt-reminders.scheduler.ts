import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { RedisService } from '../common/redis/redis.service';
import { DebtRemindersService } from './debt-reminders.service';

/** Dispara los avisos de vencimiento de deudas una vez por hora. */
@Injectable()
export class DebtRemindersScheduler {
  private readonly logger = new Logger(DebtRemindersScheduler.name);
  private running = false;

  constructor(
    private readonly reminders: DebtRemindersService,
    private readonly redis: RedisService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'debt-reminders' })
  async handleDebtReminders(): Promise<void> {
    if (this.running) return;
    const bucket = Math.floor(Date.now() / 3_600_000);
    if (!(await this.redis.tryAcquireLock(`vintia:cron:debt-reminders:${bucket}`, 10 * 60_000))) {
      return;
    }
    this.running = true;
    try {
      const sent = await this.reminders.sendDueReminders();
      if (sent.proxima > 0 || sent.vencida > 0) {
        this.logger.log(
          `Recordatorios de deuda: ${sent.proxima} por vencer, ${sent.vencida} vencidas.`,
        );
      }
    } catch (error: unknown) {
      this.logger.error(
        'Fallo el envio de recordatorios de deuda.',
        error instanceof Error ? error.stack : undefined,
      );
    } finally {
      this.running = false;
    }
  }
}
