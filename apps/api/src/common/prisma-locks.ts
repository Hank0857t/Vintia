import { Prisma } from '@prisma/client';

/** Namespaces de locks asesores de transacción (primer argumento de `pg_advisory_xact_lock`). */
const SHIFT_USER_LOCK_NS = 4102;
const SHIFT_ROW_LOCK_NS = 4103;
const ROLE_NAME_LOCK_NS = 4104;
const ADMIN_INVARIANT_LOCK_NS = 4105;
const STOCK_PRODUCT_LOCK_NS = 4201;
const CASH_BRANCH_LOCK_NS = 4202;
const CATALOG_NAME_LOCK_NS = 4203;
const PURCHASE_DOCUMENT_LOCK_NS = 4204;

/**
 * Toma un lock de transacción por empleado para serializar la programación de
 * turnos y el momento en que una asistencia se liga a un turno.
 */
export async function lockShiftUser(
  tx: Prisma.TransactionClient,
  userId: number,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SHIFT_USER_LOCK_NS}::int, ${userId}::int)`;
}

/** Toma un lock por empleado en orden ascendente (evita interbloqueos entre turnos). */
export async function lockShiftUsers(
  tx: Prisma.TransactionClient,
  userIds: readonly number[],
): Promise<void> {
  const ordered = Array.from(new Set(userIds)).sort((a, b) => a - b);
  for (const userId of ordered) {
    await lockShiftUser(tx, userId);
  }
}

/** Serializa las ediciones/borrados de un mismo turno antes de leer su estado fresco. */
export async function lockShiftRow(
  tx: Prisma.TransactionClient,
  shiftId: number,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SHIFT_ROW_LOCK_NS}::int, ${shiftId}::int)`;
}

/**
 * Serializa la comprobación de nombre de rol sin distinguir mayúsculas
 * (`roles.service.ts`); el índice único funcional de la base es la red de seguridad.
 */
export async function lockRoleName(
  tx: Prisma.TransactionClient,
  name: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ROLE_NAME_LOCK_NS}::int, hashtext(lower(${name}::text)))`;
}

/**
 * Bloquea la fila del rol (`SELECT ... FOR UPDATE`). Devuelve `false` si el rol
 * ya no existe. Coordina con las inserciones de usuarios que referencian el rol.
 */
export async function lockRoleRow(
  tx: Prisma.TransactionClient,
  roleId: number,
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ id: number }>>`
    SELECT "id" FROM "Role" WHERE "id" = ${roleId} FOR UPDATE
  `;
  return rows.length > 0;
}

/**
 * Serializa los cambios que podrían dejar al sistema sin ningún usuario activo
 * con rol de sistema (degradar o desactivar administradores).
 */
export async function lockAdminInvariant(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ADMIN_INVARIANT_LOCK_NS}::int, 0::int)`;
}

// ------------------------------------------------------------------
// Fase 4: inventario, caja, mesas y pedidos
// ------------------------------------------------------------------

/**
 * Serializa las operaciones de stock de un producto en un local (compras,
 * anulaciones, ajustes, aceptación/liberación/anulación de pedidos).
 */
export async function lockStockProduct(
  tx: Prisma.TransactionClient,
  branchId: number,
  productId: number,
): Promise<void> {
  const key = `stock:${branchId}:${productId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${STOCK_PRODUCT_LOCK_NS}::int, hashtext(${key}::text))`;
}

/** Bloquea varios productos de stock en orden ascendente (evita interbloqueos). */
export async function lockStockProducts(
  tx: Prisma.TransactionClient,
  branchId: number,
  productIds: readonly number[],
): Promise<void> {
  const ordered = Array.from(new Set(productIds)).sort((a, b) => a - b);
  for (const productId of ordered) {
    await lockStockProduct(tx, branchId, productId);
  }
}

/**
 * Serializa la apertura de caja por local: garantiza que no existan dos cajas
 * abiertas al mismo tiempo aunque lleguen dos solicitudes concurrentes.
 */
export async function lockCashBranch(
  tx: Prisma.TransactionClient,
  branchId: number,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CASH_BRANCH_LOCK_NS}::int, ${branchId}::int)`;
}

/** Serializa las compras con el mismo documento por local/proveedor. */
export async function lockPurchaseDocument(
  tx: Prisma.TransactionClient,
  branchId: number,
  supplierId: number,
  documentNumber: string,
): Promise<void> {
  const key = `purchase-doc:${branchId}:${supplierId}:${documentNumber}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${PURCHASE_DOCUMENT_LOCK_NS}::int, hashtext(${key}::text))`;
}

/**
 * Serializa la comprobación de nombre del catálogo (categorías, marcas y
 * proveedores) sin distinguir mayúsculas/minúsculas.
 */
export async function lockCatalogName(
  tx: Prisma.TransactionClient,
  scope: string,
  name: string,
): Promise<void> {
  const key = `${scope}:${name.trim().toLowerCase()}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CATALOG_NAME_LOCK_NS}::int, hashtext(${key}::text))`;
}

/** Bloquea la fila de un cliente (serializa limite de credito y fiados). */
export async function lockCustomerRow(
  tx: Prisma.TransactionClient,
  customerId: number,
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ id: number }>>`
    SELECT "id" FROM "Customer" WHERE "id" = ${customerId} FOR UPDATE
  `;
  return rows.length > 0;
}

/** Bloquea la fila de una deuda para registrar abonos sin sobrepasar el saldo. */
export async function lockCustomerDebtRow(
  tx: Prisma.TransactionClient,
  debtId: number,
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ id: number }>>`
    SELECT "id" FROM "CustomerDebt" WHERE "id" = ${debtId} FOR UPDATE
  `;
  return rows.length > 0;
}

/** Bloquea la fila de una mesa (`SELECT ... FOR UPDATE`). */
export async function lockTableRow(
  tx: Prisma.TransactionClient,
  tableId: number,
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ id: number }>>`
    SELECT "id" FROM "Table" WHERE "id" = ${tableId} FOR UPDATE
  `;
  return rows.length > 0;
}

/** Bloquea la fila de una sesión de mesa. */
export async function lockSessionRow(
  tx: Prisma.TransactionClient,
  sessionId: number,
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ id: number }>>`
    SELECT "id" FROM "TableSession" WHERE "id" = ${sessionId} FOR UPDATE
  `;
  return rows.length > 0;
}

/** Bloquea la fila de una cuenta (`Check`). */
export async function lockCheckRow(
  tx: Prisma.TransactionClient,
  checkId: number,
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ id: number }>>`
    SELECT "id" FROM "Check" WHERE "id" = ${checkId} FOR UPDATE
  `;
  return rows.length > 0;
}

/** Bloquea varias cuentas en orden ascendente para evitar interbloqueos. */
export async function lockCheckRows(
  tx: Prisma.TransactionClient,
  checkIds: readonly number[],
): Promise<void> {
  const ordered = Array.from(new Set(checkIds)).sort((a, b) => a - b);
  for (const checkId of ordered) {
    await lockCheckRow(tx, checkId);
  }
}

/** Bloquea la fila de un producto. */
export async function lockProductRow(
  tx: Prisma.TransactionClient,
  productId: number,
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ id: number }>>`
    SELECT "id" FROM "Product" WHERE "id" = ${productId} FOR UPDATE
  `;
  return rows.length > 0;
}

/** Bloquea la fila de una compra. */
export async function lockPurchaseRow(
  tx: Prisma.TransactionClient,
  purchaseId: number,
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ id: number }>>`
    SELECT "id" FROM "Purchase" WHERE "id" = ${purchaseId} FOR UPDATE
  `;
  return rows.length > 0;
}

/** Bloquea la caja abierta del local y devuelve su id (o `null` si no hay). */
export async function lockOpenCashRegister(
  tx: Prisma.TransactionClient,
  branchId: number,
): Promise<number | null> {
  const rows = await tx.$queryRaw<Array<{ id: number }>>`
    SELECT "id" FROM "CashRegister"
    WHERE "branchId" = ${branchId} AND "status" = 'ABIERTA'
    ORDER BY "openedAt" DESC, "id" DESC
    LIMIT 1
    FOR UPDATE
  `;
  return rows[0]?.id ?? null;
}
