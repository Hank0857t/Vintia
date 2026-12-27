import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ActivityService } from '../activity/activity.service';
import {
  DOMAIN_EVENTS,
  type CustomerDebtReminderEvent,
} from '../common/events/domain-events';
import { formatMoney, roundMoney } from '../common/money';
import { OutboxService } from '../common/outbox/outbox.service';
import {
  addDaysDateOnly,
  dateOnlyToDbDate,
  localDateOnly,
  subtractDaysDateOnly,
} from '../attendance/time.utils';
import { PrismaService } from '../prisma/prisma.service';

const TIMEZONE = 'America/Lima';

function balanceOf(debt: {
  totalAmount: Prisma.Decimal;
  paidAmount: Prisma.Decimal;
  refundedAmount: Prisma.Decimal;
}): Prisma.Decimal {
  const balance = roundMoney(debt.totalAmount.minus(debt.paidAmount).plus(debt.refundedAmount));
  return balance.lessThan(0) ? new Prisma.Decimal(0) : balance;
}

function daysBetween(fromDateOnly: string, toDateOnly: string): number {
  const from = dateOnlyToDbDate(fromDateOnly).getTime();
  const to = dateOnlyToDbDate(toDateOnly).getTime();
  return Math.round((to - from) / 86_400_000);
}

/**
 * Avisos de deudas por vencer o vencidas: una sola notificacion PROXIMA al
 * entrar en la ventana configurada y una sola VENCIDA al cruzar la fecha con
 * gracia. El claim de cada deuda es atomico para no duplicar avisos entre
 * instancias; el evento sale por el outbox del local.
 */
@Injectable()
export class DebtRemindersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly outbox: OutboxService,
  ) {}

  async sendDueReminders(now: Date = new Date()): Promise<{ proxima: number; vencida: number }> {
    const today = localDateOnly(now, TIMEZONE);
    const todayUtc = dateOnlyToDbDate(today);
    const settingsRows = await this.prisma.localSettings.findMany({
      select: {
        branchId: true,
        debtReminderDaysBefore: true,
        debtOverdueGraceDays: true,
      },
    });
    let proxima = 0;
    let vencida = 0;

    for (const settings of settingsRows) {
      const windowLimit = dateOnlyToDbDate(
        addDaysDateOnly(today, settings.debtReminderDaysBefore),
      );
      const overdueCutoff = dateOnlyToDbDate(
        subtractDaysDateOnly(today, settings.debtOverdueGraceDays),
      );

      const baseSelect = {
        id: true,
        customerId: true,
        dueDate: true,
        totalAmount: true,
        paidAmount: true,
        refundedAmount: true,
        customer: { select: { name: true } },
      } as const;

      const candidates = await this.prisma.customerDebt.findMany({
        where: {
          branchId: settings.branchId,
          status: { in: ['PENDIENTE', 'PARCIAL'] },
          dueDate: { not: null, gte: todayUtc, lte: windowLimit },
          lastReminderKind: null,
        },
        select: baseSelect,
      });
      const overdue = await this.prisma.customerDebt.findMany({
        where: {
          branchId: settings.branchId,
          status: { in: ['PENDIENTE', 'PARCIAL'] },
          dueDate: { not: null, lt: overdueCutoff },
          OR: [{ lastReminderKind: null }, { lastReminderKind: { not: 'VENCIDA' } }],
        },
        select: baseSelect,
      });

      const send = async (
        debt: (typeof candidates)[number],
        kind: 'PROXIMA' | 'VENCIDA',
      ): Promise<boolean> => {
        const balance = balanceOf(debt);
        if (balance.lessThanOrEqualTo(0) || !debt.dueDate) return false;
        const dueDate = debt.dueDate.toISOString().slice(0, 10);
        const payload: CustomerDebtReminderEvent = {
          branchId: settings.branchId,
          debtId: debt.id,
          customerId: debt.customerId,
          customerName: debt.customer.name,
          balance: formatMoney(balance),
          dueDate,
          kind,
          daysUntilDue: daysBetween(today, dueDate),
          occurredAt: now.toISOString(),
        };
        return this.prisma.$transaction(async (tx) => {
          const claimed = await tx.customerDebt.updateMany({
            where: {
              id: debt.id,
              status: { in: ['PENDIENTE', 'PARCIAL'] },
              ...(kind === 'VENCIDA'
                ? { OR: [{ lastReminderKind: null }, { lastReminderKind: { not: 'VENCIDA' } }] }
                : { lastReminderKind: null }),
            },
            data: { lastReminderKind: kind, lastReminderAt: now },
          });
          if (claimed.count === 0) return false;
          await this.activity.record(
            {
              branchId: settings.branchId,
              actorType: 'SYSTEM',
              actorId: null,
              actorName: 'Sistema',
              action: 'customer.debt.reminder',
              entityType: 'CustomerDebt',
              entityId: String(debt.id),
              metadata: { ...payload, dueDate, balance: payload.balance },
            },
            tx,
          );
          await this.outbox.enqueueInTx(tx, DOMAIN_EVENTS.CUSTOMER_DEBT_REMINDER, payload);
          return true;
        });
      };

      for (const debt of candidates) {
        if (await send(debt, 'PROXIMA')) proxima += 1;
      }
      for (const debt of overdue) {
        if (await send(debt, 'VENCIDA')) vencida += 1;
      }
    }
    return { proxima, vencida };
  }
}
