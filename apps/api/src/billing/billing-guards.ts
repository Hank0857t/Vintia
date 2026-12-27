import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

type BillingGuardClient = Prisma.TransactionClient | { billingDocument: Prisma.TransactionClient['billingDocument'] };

export function formatBillingNumber(serie: string, number: number): string {
  return `${serie}-${String(number).padStart(8, '0')}`;
}

/**
 * Impide anular o devolver una venta mientras tenga un comprobante electronico
 * vigente (no ANULADO). Las notas de credito llegan en una fase posterior; un
 * RECHAZADO debe descartarse primero.
 */
export async function assertNoActiveBillingDocument(
  db: BillingGuardClient,
  checkId: number,
): Promise<void> {
  const doc = await db.billingDocument.findFirst({
    where: { checkId, status: { not: 'ANULADO' } },
    select: { serie: true, number: true, status: true },
  });
  if (!doc) return;
  throw new ConflictException(
    `La venta tiene el comprobante electronico ${formatBillingNumber(doc.serie, doc.number)} (${doc.status}). Resuelvelo o descartalo en Comprobantes antes de anular o devolver.`,
  );
}
