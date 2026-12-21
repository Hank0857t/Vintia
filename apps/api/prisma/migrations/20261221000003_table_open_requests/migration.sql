-- Solicitudes de clientes para que el personal abra una mesa libre desde el QR.
CREATE TYPE "TableOpenRequestStatus" AS ENUM ('PENDIENTE', 'ACEPTADA', 'RECHAZADA', 'CANCELADA');

CREATE TABLE "TableOpenRequest" (
    "id" SERIAL NOT NULL,
    "branchId" INTEGER NOT NULL,
    "tableId" INTEGER NOT NULL,
    "alias" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "ageConfirmedAt" TIMESTAMP(3) NOT NULL,
    "items" JSONB NOT NULL,
    "estimatedTotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "status" "TableOpenRequestStatus" NOT NULL DEFAULT 'PENDIENTE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" INTEGER,
    "sessionId" INTEGER,

    CONSTRAINT "TableOpenRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TableOpenRequest_branchId_status_idx" ON "TableOpenRequest"("branchId", "status");
CREATE INDEX "TableOpenRequest_tableId_status_idx" ON "TableOpenRequest"("tableId", "status");
CREATE INDEX "TableOpenRequest_tableId_deviceId_createdAt_idx" ON "TableOpenRequest"("tableId", "deviceId", "createdAt");

ALTER TABLE "TableOpenRequest" ADD CONSTRAINT "TableOpenRequest_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TableOpenRequest" ADD CONSTRAINT "TableOpenRequest_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "Table"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TableOpenRequest" ADD CONSTRAINT "TableOpenRequest_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TableOpenRequest" ADD CONSTRAINT "TableOpenRequest_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "TableSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
