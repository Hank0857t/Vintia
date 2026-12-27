-- Trazabilidad de movimientos parciales de una línea de pedido.
ALTER TABLE "OrderItem" ADD COLUMN "splitFromId" INTEGER;

CREATE INDEX "OrderItem_splitFromId_idx" ON "OrderItem"("splitFromId");

ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_splitFromId_fkey" FOREIGN KEY ("splitFromId") REFERENCES "OrderItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
