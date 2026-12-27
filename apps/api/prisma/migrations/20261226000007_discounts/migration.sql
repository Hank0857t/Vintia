-- Descuentos manuales por linea de producto y por cuenta.

CREATE TYPE "DiscountType" AS ENUM ('PERCENT', 'FIXED');

ALTER TABLE "Check"
  ADD COLUMN "discountType" "DiscountType",
  ADD COLUMN "discountValue" DECIMAL(12,2),
  ADD COLUMN "discountAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "discountReason" TEXT;

ALTER TABLE "OrderItem"
  ADD COLUMN "discountType" "DiscountType",
  ADD COLUMN "discountValue" DECIMAL(12,2),
  ADD COLUMN "discountQuantity" INTEGER,
  ADD COLUMN "discountAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN "accountDiscountAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN "discountReason" TEXT;
