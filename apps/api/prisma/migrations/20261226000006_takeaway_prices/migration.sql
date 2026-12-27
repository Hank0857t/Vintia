-- Precios de consumo en local vs para llevar, canal en pedidos y mesa virtual
-- para ventas de mostrador.

CREATE TYPE "SaleChannel" AS ENUM ('LOCAL', 'PARA_LLEVAR');

ALTER TABLE "Product" ADD COLUMN "takeawayPrice" DECIMAL(12,2);
ALTER TABLE "ProductPresentation" ADD COLUMN "takeawayPrice" DECIMAL(12,2);
ALTER TABLE "OrderItem" ADD COLUMN "saleChannel" "SaleChannel" NOT NULL DEFAULT 'LOCAL';
ALTER TABLE "Table" ADD COLUMN "isVirtual" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "Table_branchId_isVirtual_idx" ON "Table"("branchId", "isVirtual");
