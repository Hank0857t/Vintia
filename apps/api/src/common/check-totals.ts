import { Prisma } from '@prisma/client';
import {
  calculateLineTotalsFromNet,
  calculateManualDiscount,
  roundMoney,
} from './money';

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
 * Recalcula totales de una cuenta aplicando descuentos por linea y de cuenta.
 * 1) Calcula el descuento de producto de cada linea (snapshot `discountAmount`).
 * 2) Aplica el descuento de cuenta (Check.discountType/discountValue) de forma
 *    proporcional al total de cada linea.
 * 3) Actualiza base/IGV/total de cada linea y `Check.total`/`discountAmount`.
 * Debe llamarse dentro de la transaccion que ya bloquea la fila de la cuenta.
 */
export async function recalculateCheckTotal(
  tx: Prisma.TransactionClient,
  checkId: number,
): Promise<Prisma.Decimal> {
  const check = await tx.check.findUnique({
    where: { id: checkId },
    select: { discountType: true, discountValue: true },
  });
  if (!check) return new Prisma.Decimal(0);

  const items = await tx.orderItem.findMany({
    where: { checkId, status: { not: 'ANULADO' } },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      unitPrice: true,
      quantity: true,
      discountType: true,
      discountValue: true,
      discountQuantity: true,
      taxRate: true,
      priceIncludesIgv: true,
      taxAffectation: true,
    },
  });

  const computed = items.map((item) => {
    const productDiscount = calculateManualDiscount(
      item.unitPrice,
      item.quantity,
      item.discountType,
      item.discountValue,
      item.discountQuantity,
    );
    const gross = roundMoney(item.unitPrice.times(item.quantity));
    const netAfterProduct = gross.minus(productDiscount).lessThan(0)
      ? new Prisma.Decimal(0)
      : gross.minus(productDiscount);
    const baseTotals = calculateLineTotalsFromNet(
      netAfterProduct,
      item.taxRate,
      item.priceIncludesIgv,
      item.taxAffectation,
    );
    return { item, productDiscount, baseTotals };
  });

  const subtotal = roundMoney(
    computed.reduce(
      (acc, entry) => acc.plus(entry.baseTotals.lineTotal),
      new Prisma.Decimal(0),
    ),
  );

  let checkDiscount = new Prisma.Decimal(0);
  if (check.discountType && check.discountValue !== null) {
    if (check.discountType === 'PERCENT') {
      const percent = check.discountValue.greaterThan(100)
        ? new Prisma.Decimal(100)
        : check.discountValue;
      checkDiscount = roundMoney(subtotal.times(percent).div(100));
    } else {
      checkDiscount = roundMoney(check.discountValue);
    }
    if (checkDiscount.greaterThan(subtotal)) checkDiscount = subtotal;
    if (checkDiscount.lessThan(0)) checkDiscount = new Prisma.Decimal(0);
  }

  let remainingDiscount = checkDiscount;
  let remainingSubtotal = subtotal;
  let finalTotal = new Prisma.Decimal(0);
  for (let index = 0; index < computed.length; index += 1) {
    const entry = computed[index];
    if (!entry) continue;
    const { item, productDiscount, baseTotals } = entry;
    const baseLineTotal = baseTotals.lineTotal;
    let share = new Prisma.Decimal(0);
    if (checkDiscount.greaterThan(0) && subtotal.greaterThan(0)) {
      if (index === computed.length - 1) {
        share = remainingDiscount;
      } else if (remainingSubtotal.greaterThan(0)) {
        share = roundMoney(
          remainingDiscount.times(baseLineTotal).div(remainingSubtotal),
        );
      }
      if (share.greaterThan(baseLineTotal)) share = baseLineTotal;
      if (share.greaterThan(remainingDiscount)) share = remainingDiscount;
      if (share.lessThan(0)) share = new Prisma.Decimal(0);
    }
    remainingDiscount = remainingDiscount.minus(share);
    remainingSubtotal = remainingSubtotal.minus(baseLineTotal);

    const netAfterAll = baseLineTotal.minus(share);
    const finalTotals = calculateLineTotalsFromNet(
      netAfterAll,
      item.taxRate,
      item.priceIncludesIgv,
      item.taxAffectation,
    );
    await tx.orderItem.update({
      where: { id: item.id },
      data: {
        discountAmount: productDiscount,
        accountDiscountAmount: share,
        taxableBase: finalTotals.taxableBase,
        igvAmount: finalTotals.igvAmount,
        lineTotal: finalTotals.lineTotal,
      },
    });
    finalTotal = finalTotal.plus(finalTotals.lineTotal);
  }

  const total = roundMoney(finalTotal);
  await tx.check.update({
    where: { id: checkId },
    data: { total, discountAmount: checkDiscount },
  });
  return total;
}

/** Crea una cuenta abierta nueva en la sesion con etiqueta automatica o indicada. */
export async function createOpenCheck(
  tx: Prisma.TransactionClient,
  sessionId: number,
  options: { label?: string | null; guestId?: number | null } = {},
): Promise<{ id: number; label: string }> {
  const count = await tx.check.count({ where: { sessionId } });
  const label = options.label?.trim() || `Cuenta ${count + 1}`;
  const check = await tx.check.create({
    data: {
      sessionId,
      guestId: options.guestId ?? null,
      label,
      status: 'ABIERTA',
      total: new Prisma.Decimal(0),
    },
    select: { id: true, label: true },
  });
  return { id: check.id, label: check.label ?? label };
}
