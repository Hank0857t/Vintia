-- Outbox de eventos de dominio: permite reintentos y despacho unico entre
-- instancias con FOR UPDATE SKIP LOCKED.
CREATE TABLE "OutboxEvent" (
  "id" SERIAL NOT NULL,
  "eventName" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedUntil" TIMESTAMP(3),
  "processedAt" TIMESTAMP(3),
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OutboxEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OutboxEvent_processedAt_availableAt_idx"
  ON "OutboxEvent"("processedAt", "availableAt");
CREATE INDEX "OutboxEvent_lockedUntil_idx" ON "OutboxEvent"("lockedUntil");
