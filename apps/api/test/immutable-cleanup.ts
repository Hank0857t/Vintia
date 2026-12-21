import type { PrismaClient } from '@prisma/client';

/**
 * Solo para limpieza de fixtures en pruebas de integración: pausa los triggers
 * de inmutabilidad de la migración `20261221000004_db_immutability` mientras
 * se borran datos del local de prueba y los vuelve a activar al terminar.
 * Requiere el rol dueño de las tablas (el mismo que usa `db:deploy`).
 */
const IMMUTABLE_TRIGGERS = [
  { table: 'ActivityLog', trigger: 'activity_log_immutable' },
  { table: 'InventoryMovement', trigger: 'inventory_movement_immutable' },
  { table: 'CashMovement', trigger: 'cash_movement_immutable' },
  { table: 'Payment', trigger: 'payment_immutable' },
] as const;

export async function withoutImmutableGuards<T>(
  prisma: PrismaClient,
  run: () => Promise<T>,
): Promise<T> {
  const disabled: string[] = [];
  try {
    for (const item of IMMUTABLE_TRIGGERS) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "${item.table}" DISABLE TRIGGER "${item.trigger}"`,
      );
      disabled.push(item.table);
    }
    return await run();
  } finally {
    for (const table of disabled.reverse()) {
      const item = IMMUTABLE_TRIGGERS.find((candidate) => candidate.table === table);
      if (!item) continue;
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "${item.table}" ENABLE TRIGGER "${item.trigger}"`,
      );
    }
  }
}
