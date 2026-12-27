-- Fiados posteriores: recordatorios de vencimiento, devoluciones con reembolso
-- y subcuentas fiadas por comensal. Migracion aditiva.

CREATE TYPE "DebtReminderKind" AS ENUM ('PROXIMA', 'VENCIDA');

ALTER TABLE "LocalSettings"
  ADD COLUMN "debtReminderDaysBefore" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN "debtOverdueGraceDays" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "blockNewDebtsWhenOverdue" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "CustomerDebt"
  ADD COLUMN "refundedAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "lastReminderAt" TIMESTAMP(3),
  ADD COLUMN "lastReminderKind" "DebtReminderKind";

ALTER TABLE "Check" ADD COLUMN "parentCheckId" INTEGER;

ALTER TABLE "Check" ADD CONSTRAINT "Check_parentCheckId_fkey"
  FOREIGN KEY ("parentCheckId") REFERENCES "Check"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Check_parentCheckId_idx" ON "Check"("parentCheckId");
