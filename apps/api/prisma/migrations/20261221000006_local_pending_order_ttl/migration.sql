-- Hito 3 (seguimiento C-15): TTL de vencimiento de pedidos activos por local.
-- 0 desactiva el vencimiento. Migración aditiva con valor por defecto (30 min).
ALTER TABLE "LocalSettings"
  ADD COLUMN "pendingOrderTtlMinutes" INTEGER NOT NULL DEFAULT 30;
