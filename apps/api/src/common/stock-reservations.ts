import { Prisma } from '@prisma/client';

/** Estados de pedido que retienen stock (reserva blanda, sin `InventoryMovement`). */
export const RESERVING_ORDER_STATUSES = ['POR_CONFIRMAR', 'PENDIENTE'] as const;

type StockReader = Pick<Prisma.TransactionClient, 'orderItem' | 'stockLevel'>;

/**
 * Cantidad reservada por producto en el local: suma de ítems `POR_CONFIRMAR` y
 * `PENDIENTE`. Debe llamarse con los locks de stock de los productos tomados si
 * el resultado se usará para validar una nueva reserva.
 */
export async function reservedQuantitiesByProduct(
  tx: StockReader,
  branchId: number,
  productIds: readonly number[],
): Promise<Map<number, Prisma.Decimal>> {
  const reserved = new Map<number, Prisma.Decimal>();
  if (productIds.length === 0) return reserved;
  const rows = await tx.orderItem.groupBy({
    by: ['productId'],
    where: {
      productId: { in: [...productIds] },
      status: { in: [...RESERVING_ORDER_STATUSES] },
      session: { branchId },
    },
    _sum: { baseQuantity: true },
  });
  for (const row of rows) {
    reserved.set(row.productId, new Prisma.Decimal(row._sum.baseQuantity ?? 0));
  }
  return reserved;
}

/**
 * Disponible real por producto = stock físico en `StockLevel` − reservado por
 * pedidos activos. Si no hay fila de stock, el disponible es 0.
 */
export async function availableQuantitiesByProduct(
  tx: StockReader,
  branchId: number,
  productIds: readonly number[],
): Promise<Map<number, Prisma.Decimal>> {
  const available = new Map<number, Prisma.Decimal>();
  if (productIds.length === 0) return available;
  const levels = await tx.stockLevel.findMany({
    where: { branchId, productId: { in: [...productIds] } },
    select: { productId: true, quantity: true },
  });
  const reserved = await reservedQuantitiesByProduct(tx, branchId, productIds);
  for (const level of levels) {
    const held = reserved.get(level.productId) ?? new Prisma.Decimal(0);
    available.set(level.productId, level.quantity.minus(held));
  }
  return available;
}
