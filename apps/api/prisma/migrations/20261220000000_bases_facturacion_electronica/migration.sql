-- CreateEnum
CREATE TYPE "DocumentType" AS ENUM ('DNI', 'RUC', 'CE', 'PASAPORTE');

-- CreateEnum
CREATE TYPE "BillingDocumentType" AS ENUM ('BOLETA', 'FACTURA', 'NOTA_CREDITO', 'NOTA_DEBITO');

-- CreateEnum
CREATE TYPE "BillingDocumentStatus" AS ENUM ('PENDIENTE', 'EN_PROCESO', 'ACEPTADO', 'RECHAZADO', 'ANULADO');

-- AlterTable
ALTER TABLE "Check" ADD COLUMN     "customerId" INTEGER;

-- AlterTable
ALTER TABLE "LocalSettings" ADD COLUMN     "fiscalAddress" TEXT,
ADD COLUMN     "taxId" TEXT,
ADD COLUMN     "tradeName" TEXT;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "igvAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "lineTotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "priceIncludesIgv" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "taxRate" DECIMAL(5,2) NOT NULL DEFAULT 18,
ADD COLUMN     "taxableBase" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "priceIncludesIgv" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "taxRate" DECIMAL(5,2) NOT NULL DEFAULT 18;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "documentNumber" TEXT,
ADD COLUMN     "documentType" "DocumentType";

-- CreateTable
CREATE TABLE "Customer" (
    "id" SERIAL NOT NULL,
    "documentType" "DocumentType" NOT NULL,
    "documentNumber" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentSeries" (
    "id" SERIAL NOT NULL,
    "branchId" INTEGER NOT NULL,
    "documentType" "BillingDocumentType" NOT NULL,
    "serie" TEXT NOT NULL,
    "nextNumber" INTEGER NOT NULL DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentSeries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingDocument" (
    "id" SERIAL NOT NULL,
    "branchId" INTEGER NOT NULL,
    "documentType" "BillingDocumentType" NOT NULL,
    "serie" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "issueDate" TIMESTAMP(3) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'PEN',
    "status" "BillingDocumentStatus" NOT NULL DEFAULT 'PENDIENTE',
    "checkId" INTEGER,
    "customerId" INTEGER,
    "customerDocumentType" "DocumentType" NOT NULL,
    "customerDocumentNumber" TEXT NOT NULL,
    "customerName" TEXT NOT NULL,
    "customerAddress" TEXT,
    "customerEmail" TEXT,
    "issuerName" TEXT,
    "issuerTaxId" TEXT,
    "issuerAddress" TEXT,
    "taxableBase" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "exemptAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "igvAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(14,2) NOT NULL,
    "originalDocumentId" INTEGER,
    "reason" TEXT,
    "provider" TEXT,
    "externalId" TEXT,
    "providerResponse" JSONB,
    "pdfUrl" TEXT,
    "xmlUrl" TEXT,
    "cdrCode" TEXT,
    "cdrDescription" TEXT,
    "errorMessage" TEXT,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "acceptedAt" TIMESTAMP(3),
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingDocumentItem" (
    "id" SERIAL NOT NULL,
    "documentId" INTEGER NOT NULL,
    "orderItemId" INTEGER,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'UNIDAD',
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "taxRate" DECIMAL(5,2) NOT NULL,
    "priceIncludesIgv" BOOLEAN NOT NULL DEFAULT true,
    "taxableBase" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "igvAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "lineTotal" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "BillingDocumentItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Customer_name_idx" ON "Customer"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_documentType_documentNumber_key" ON "Customer"("documentType", "documentNumber");

-- CreateIndex
CREATE INDEX "DocumentSeries_branchId_isActive_idx" ON "DocumentSeries"("branchId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentSeries_branchId_documentType_serie_key" ON "DocumentSeries"("branchId", "documentType", "serie");

-- CreateIndex
CREATE INDEX "BillingDocument_branchId_issueDate_idx" ON "BillingDocument"("branchId", "issueDate");

-- CreateIndex
CREATE INDEX "BillingDocument_status_createdAt_idx" ON "BillingDocument"("status", "createdAt");

-- CreateIndex
CREATE INDEX "BillingDocument_checkId_idx" ON "BillingDocument"("checkId");

-- CreateIndex
CREATE INDEX "BillingDocument_customerId_idx" ON "BillingDocument"("customerId");

-- CreateIndex
CREATE INDEX "BillingDocument_originalDocumentId_idx" ON "BillingDocument"("originalDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "BillingDocument_branchId_documentType_serie_number_key" ON "BillingDocument"("branchId", "documentType", "serie", "number");

-- CreateIndex
CREATE INDEX "BillingDocumentItem_documentId_idx" ON "BillingDocumentItem"("documentId");

-- CreateIndex
CREATE INDEX "BillingDocumentItem_orderItemId_idx" ON "BillingDocumentItem"("orderItemId");

-- CreateIndex
CREATE INDEX "Check_customerId_idx" ON "Check"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "User_documentType_documentNumber_key" ON "User"("documentType", "documentNumber");

-- AddForeignKey
ALTER TABLE "Check" ADD CONSTRAINT "Check_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentSeries" ADD CONSTRAINT "DocumentSeries_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingDocument" ADD CONSTRAINT "BillingDocument_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingDocument" ADD CONSTRAINT "BillingDocument_checkId_fkey" FOREIGN KEY ("checkId") REFERENCES "Check"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingDocument" ADD CONSTRAINT "BillingDocument_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingDocument" ADD CONSTRAINT "BillingDocument_originalDocumentId_fkey" FOREIGN KEY ("originalDocumentId") REFERENCES "BillingDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingDocument" ADD CONSTRAINT "BillingDocument_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingDocumentItem" ADD CONSTRAINT "BillingDocumentItem_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "BillingDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
