-- Facturacion electronica y ticket interno configurable. Migracion aditiva.

ALTER TABLE "LocalSettings"
  ADD COLUMN "ticketPaperWidth" INTEGER NOT NULL DEFAULT 80,
  ADD COLUMN "autoPrintTicket" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "BillingDocument"
  ALTER COLUMN "customerDocumentType" DROP NOT NULL,
  ALTER COLUMN "customerDocumentNumber" DROP NOT NULL,
  ADD COLUMN "issuerTradeName" TEXT;

ALTER TABLE "BillingDocumentItem"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,3) USING "quantity"::numeric,
  ADD COLUMN "taxAffectation" "TaxAffectation" NOT NULL DEFAULT 'GRAVADO';
