-- Hito 2: confirmación de pedidos QR (C-04) e idempotencia de invitados (C-10).

-- Confirmación del personal: pedido QR nace POR_CONFIRMAR hasta que el personal lo confirma.
ALTER TYPE "OrderItemStatus" ADD VALUE IF NOT EXISTS 'POR_CONFIRMAR' BEFORE 'PENDIENTE';

ALTER TABLE "OrderItem"
  ADD COLUMN "confirmedById" INTEGER,
  ADD COLUMN "confirmedAt" TIMESTAMP(3);

ALTER TABLE "OrderItem"
  ADD CONSTRAINT "OrderItem_confirmedById_fkey"
  FOREIGN KEY ("confirmedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "OrderItem_confirmedById_idx" ON "OrderItem"("confirmedById");

-- Idempotencia para invitados: la clave pertenece a un usuario del personal o a un invitado.
ALTER TABLE "IdempotencyKey" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "IdempotencyKey" ADD COLUMN "guestId" INTEGER;

ALTER TABLE "IdempotencyKey"
  ADD CONSTRAINT "IdempotencyKey_guestId_fkey"
  FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "IdempotencyKey_guestId_key_key" ON "IdempotencyKey"("guestId", "key");
