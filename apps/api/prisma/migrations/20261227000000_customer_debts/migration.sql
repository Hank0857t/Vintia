-- Fiados / deudores: clientes con credito y cuentas por cobrar con abonos.

CREATE TYPE "CustomerDebtStatus" AS ENUM ('PENDIENTE', 'PARCIAL', 'PAGADA');

ALTER TABLE "Customer"
  ADD COLUMN "creditLimit" DECIMAL(12,2),
  ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "CustomerDebt" (
  "id" SERIAL NOT NULL,
  "branchId" INTEGER NOT NULL,
  "customerId" INTEGER NOT NULL,
  "checkId" INTEGER NOT NULL,
  "totalAmount" DECIMAL(14,2) NOT NULL,
  "paidAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "status" "CustomerDebtStatus" NOT NULL DEFAULT 'PENDIENTE',
  "dueDate" DATE,
  "notes" TEXT,
  "createdById" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CustomerDebt_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CustomerDebtPayment" (
  "id" SERIAL NOT NULL,
  "debtId" INTEGER NOT NULL,
  "branchId" INTEGER NOT NULL,
  "cashRegisterId" INTEGER NOT NULL,
  "cashMovementId" INTEGER,
  "paymentId" INTEGER,
  "amount" DECIMAL(14,2) NOT NULL,
  "method" "PaymentMethod" NOT NULL,
  "reference" TEXT,
  "createdById" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CustomerDebtPayment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CustomerDebt_checkId_key" ON "CustomerDebt"("checkId");
CREATE INDEX "CustomerDebt_branchId_status_idx" ON "CustomerDebt"("branchId", "status");
CREATE INDEX "CustomerDebt_customerId_status_idx" ON "CustomerDebt"("customerId", "status");
CREATE INDEX "CustomerDebt_createdAt_idx" ON "CustomerDebt"("createdAt");
CREATE UNIQUE INDEX "CustomerDebtPayment_cashMovementId_key" ON "CustomerDebtPayment"("cashMovementId");
CREATE UNIQUE INDEX "CustomerDebtPayment_paymentId_key" ON "CustomerDebtPayment"("paymentId");
CREATE INDEX "CustomerDebtPayment_debtId_idx" ON "CustomerDebtPayment"("debtId");
CREATE INDEX "CustomerDebtPayment_branchId_createdAt_idx" ON "CustomerDebtPayment"("branchId", "createdAt");
CREATE INDEX "CustomerDebtPayment_createdById_idx" ON "CustomerDebtPayment"("createdById");
CREATE INDEX "Customer_isActive_idx" ON "Customer"("isActive");

ALTER TABLE "CustomerDebt" ADD CONSTRAINT "CustomerDebt_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerDebt" ADD CONSTRAINT "CustomerDebt_customerId_fkey"
  FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerDebt" ADD CONSTRAINT "CustomerDebt_checkId_fkey"
  FOREIGN KEY ("checkId") REFERENCES "Check"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerDebt" ADD CONSTRAINT "CustomerDebt_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CustomerDebtPayment" ADD CONSTRAINT "CustomerDebtPayment_debtId_fkey"
  FOREIGN KEY ("debtId") REFERENCES "CustomerDebt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerDebtPayment" ADD CONSTRAINT "CustomerDebtPayment_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerDebtPayment" ADD CONSTRAINT "CustomerDebtPayment_cashRegisterId_fkey"
  FOREIGN KEY ("cashRegisterId") REFERENCES "CashRegister"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerDebtPayment" ADD CONSTRAINT "CustomerDebtPayment_cashMovementId_fkey"
  FOREIGN KEY ("cashMovementId") REFERENCES "CashMovement"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CustomerDebtPayment" ADD CONSTRAINT "CustomerDebtPayment_paymentId_fkey"
  FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CustomerDebtPayment" ADD CONSTRAINT "CustomerDebtPayment_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
