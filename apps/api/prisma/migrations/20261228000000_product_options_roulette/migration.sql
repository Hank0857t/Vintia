-- Opciones/adicionales por producto y ruleta promocional por sesion.

ALTER TABLE "LocalSettings"
  ADD COLUMN "rouletteEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "OrderItem"
  ADD COLUMN "selectedOptions" JSONB;

CREATE TABLE "ProductOptionGroup" (
  "id" SERIAL NOT NULL,
  "productId" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "required" BOOLEAN NOT NULL DEFAULT false,
  "multiple" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProductOptionGroup_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductOptionGroup_productId_name_key"
  ON "ProductOptionGroup"("productId", "name");
CREATE INDEX "ProductOptionGroup_productId_sortOrder_idx"
  ON "ProductOptionGroup"("productId", "sortOrder");

ALTER TABLE "ProductOptionGroup"
  ADD CONSTRAINT "ProductOptionGroup_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ProductOption" (
  "id" SERIAL NOT NULL,
  "groupId" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "priceDelta" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProductOption_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductOption_groupId_name_key"
  ON "ProductOption"("groupId", "name");
CREATE INDEX "ProductOption_groupId_sortOrder_idx"
  ON "ProductOption"("groupId", "sortOrder");

ALTER TABLE "ProductOption"
  ADD CONSTRAINT "ProductOption_groupId_fkey"
  FOREIGN KEY ("groupId") REFERENCES "ProductOptionGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "RoulettePrize" (
  "id" SERIAL NOT NULL,
  "branchId" INTEGER NOT NULL,
  "productId" INTEGER NOT NULL,
  "presentationId" INTEGER,
  "probabilityPercent" DECIMAL(5,2) NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RoulettePrize_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RoulettePrize_branchId_isActive_sortOrder_idx"
  ON "RoulettePrize"("branchId", "isActive", "sortOrder");

ALTER TABLE "RoulettePrize"
  ADD CONSTRAINT "RoulettePrize_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RoulettePrize"
  ADD CONSTRAINT "RoulettePrize_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RoulettePrize"
  ADD CONSTRAINT "RoulettePrize_presentationId_fkey"
  FOREIGN KEY ("presentationId") REFERENCES "ProductPresentation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "RouletteSpin" (
  "id" SERIAL NOT NULL,
  "branchId" INTEGER NOT NULL,
  "sessionId" INTEGER NOT NULL,
  "guestId" INTEGER NOT NULL,
  "alias" TEXT NOT NULL,
  "prizeId" INTEGER,
  "prizeName" TEXT,
  "productId" INTEGER,
  "presentationId" INTEGER,
  "orderItemId" INTEGER,
  "won" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RouletteSpin_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RouletteSpin_sessionId_key" ON "RouletteSpin"("sessionId");
CREATE UNIQUE INDEX "RouletteSpin_orderItemId_key" ON "RouletteSpin"("orderItemId");
CREATE INDEX "RouletteSpin_branchId_createdAt_idx" ON "RouletteSpin"("branchId", "createdAt");

ALTER TABLE "RouletteSpin"
  ADD CONSTRAINT "RouletteSpin_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RouletteSpin"
  ADD CONSTRAINT "RouletteSpin_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "TableSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RouletteSpin"
  ADD CONSTRAINT "RouletteSpin_guestId_fkey"
  FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RouletteSpin"
  ADD CONSTRAINT "RouletteSpin_prizeId_fkey"
  FOREIGN KEY ("prizeId") REFERENCES "RoulettePrize"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RouletteSpin"
  ADD CONSTRAINT "RouletteSpin_orderItemId_fkey"
  FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
