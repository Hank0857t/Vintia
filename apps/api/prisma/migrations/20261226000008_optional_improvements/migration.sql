-- Mejoras opcionales: vuelto, descuento automatico por volumen y cantidades fraccionarias.

ALTER TABLE "Product"
  ADD COLUMN "volumeDiscountMinQuantity" DECIMAL(14,3),
  ADD COLUMN "volumeDiscountPercent" DECIMAL(5,2);

ALTER TABLE "OrderItem"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,3) USING "quantity"::numeric,
  ALTER COLUMN "discountQuantity" TYPE DECIMAL(14,3) USING "discountQuantity"::numeric;

ALTER TABLE "Payment"
  ADD COLUMN "cashReceived" DECIMAL(14,2),
  ADD COLUMN "changeAmount" DECIMAL(14,2);
