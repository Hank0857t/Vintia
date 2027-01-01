-- Precio para llevar configurable al emitir comprobantes electronicos. Migracion aditiva.

ALTER TABLE "LocalSettings"
  ADD COLUMN "useTakeawayPriceForBilling" BOOLEAN NOT NULL DEFAULT false;
