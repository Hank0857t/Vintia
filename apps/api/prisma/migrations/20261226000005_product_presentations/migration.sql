-- Presentaciones por producto (Six Pack, Docena...) con factor a unidad base.
-- Los pedidos y compras guardan snapshot de presentacion/factor y la cantidad
-- en unidad base para descontar/sumar stock sin perder legibilidad.

CREATE TABLE "ProductPresentation" (
  "id" SERIAL NOT NULL,
  "productId" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "factor" DECIMAL(14,3) NOT NULL,
  "salePrice" DECIMAL(12,2) NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProductPresentation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductPresentation_productId_name_key" ON "ProductPresentation"("productId", "name");
CREATE INDEX "ProductPresentation_productId_isActive_idx" ON "ProductPresentation"("productId", "isActive");

ALTER TABLE "ProductPresentation" ADD CONSTRAINT "ProductPresentation_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "OrderItem"
  ADD COLUMN "presentationId" INTEGER,
  ADD COLUMN "presentationName" TEXT,
  ADD COLUMN "factor" DECIMAL(14,3) NOT NULL DEFAULT 1,
  ADD COLUMN "baseQuantity" DECIMAL(14,3) NOT NULL DEFAULT 0;

UPDATE "OrderItem" SET "baseQuantity" = "quantity";

CREATE INDEX "OrderItem_presentationId_idx" ON "OrderItem"("presentationId");
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_presentationId_fkey" FOREIGN KEY ("presentationId") REFERENCES "ProductPresentation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PurchaseItem"
  ADD COLUMN "presentationId" INTEGER,
  ADD COLUMN "presentationName" TEXT,
  ADD COLUMN "factor" DECIMAL(14,3) NOT NULL DEFAULT 1,
  ADD COLUMN "baseQuantity" DECIMAL(14,3) NOT NULL DEFAULT 0;

UPDATE "PurchaseItem" SET "baseQuantity" = "quantity";

CREATE INDEX "PurchaseItem_presentationId_idx" ON "PurchaseItem"("presentationId");
ALTER TABLE "PurchaseItem" ADD CONSTRAINT "PurchaseItem_presentationId_fkey" FOREIGN KEY ("presentationId") REFERENCES "ProductPresentation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
