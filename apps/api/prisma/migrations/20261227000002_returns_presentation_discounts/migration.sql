-- Devoluciones parciales de Mostrador, conciliacion por medio de pago y
-- descuentos por volumen en presentaciones.

ALTER TABLE "ProductPresentation"
  ADD COLUMN "volumeDiscountMinQuantity" DECIMAL(14,3),
  ADD COLUMN "volumeDiscountPercent" DECIMAL(5,2);

ALTER TABLE "Check"
  ADD COLUMN "refundedAmount" DECIMAL(14,2) NOT NULL DEFAULT 0;

CREATE TABLE "PaymentRefund" (
  "id" SERIAL NOT NULL,
  "branchId" INTEGER NOT NULL,
  "checkId" INTEGER NOT NULL,
  "paymentId" INTEGER NOT NULL,
  "cashRegisterId" INTEGER NOT NULL,
  "cashMovementId" INTEGER NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "reason" TEXT NOT NULL,
  "createdById" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentRefund_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PaymentRefund_cashMovementId_key" ON "PaymentRefund"("cashMovementId");
CREATE INDEX "PaymentRefund_checkId_idx" ON "PaymentRefund"("checkId");
CREATE INDEX "PaymentRefund_paymentId_idx" ON "PaymentRefund"("paymentId");
CREATE INDEX "PaymentRefund_branchId_createdAt_idx" ON "PaymentRefund"("branchId", "createdAt");
CREATE INDEX "PaymentRefund_createdById_idx" ON "PaymentRefund"("createdById");

ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_checkId_fkey"
  FOREIGN KEY ("checkId") REFERENCES "Check"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_paymentId_fkey"
  FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_cashRegisterId_fkey"
  FOREIGN KEY ("cashRegisterId") REFERENCES "CashRegister"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_cashMovementId_fkey"
  FOREIGN KEY ("cashMovementId") REFERENCES "CashMovement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
