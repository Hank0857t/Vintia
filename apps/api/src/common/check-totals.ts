import { Prisma } from '@prisma/client';
import { roundMoney } from './money';

/** Total pagado (pagos parciales o completos) de una cuenta. */
export async function paidAmountForCheck(
  tx: Prisma.TransactionClient,
  checkId: number,
): Promise<Prisma.Decimal> {
  const aggregate = await tx.payment.aggregate({
    where: { checkId },
    _sum: { amount: true },
  });
  return roundMoney(aggregate._sum.amount ?? new Prisma.Decimal(0));
}

/**
 * Recalcula `Check.total` sumando las líneas no anuladas del pedido.
 * Debe llamarse dentro de la transacción que ya bloquea la fila de la cuenta.
 */
export async function recalculateCheckTotal(
  tx: Prisma.TransactionClient,
  checkId: number,
): Promise<Prisma.Decimal> {
  const aggregate = await tx.orderItem.aggregate({
    where: { checkId, status: { not: 'ANULADO' } },
    _sum: { lineTotal: true },
  });
  const total = roundMoney(aggregate._sum.lineTotal ?? new Prisma.Decimal(0));
  await tx.check.update({ where: { id: checkId }, data: { total } });
  return total;
}
