-- Áreas de preparación dinámicas (catálogo global). Migra los valores fijos
-- BARRA/COCINA de Product, User y WorkShift a la nueva tabla Area.

CREATE TABLE "Area" (
  "id" SERIAL NOT NULL,
  "name" TEXT NOT NULL,
  "color" TEXT NOT NULL DEFAULT '#6b7280',
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Area_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Area_name_key" ON "Area"("name");
CREATE INDEX "Area_isActive_idx" ON "Area"("isActive");

INSERT INTO "Area" ("name", "color", "updatedAt")
VALUES ('Barra', '#0ea5e9', CURRENT_TIMESTAMP), ('Cocina', '#f97316', CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;

ALTER TABLE "Product" ADD COLUMN "areaId" INTEGER;
ALTER TABLE "User" ADD COLUMN "areaId" INTEGER;
ALTER TABLE "WorkShift" ADD COLUMN "areaId" INTEGER;

UPDATE "Product" p
SET "areaId" = a."id"
FROM "Area" a
WHERE a."name" = CASE p."preparationArea"::text
  WHEN 'BARRA' THEN 'Barra'
  WHEN 'COCINA' THEN 'Cocina'
END;

UPDATE "User" u
SET "areaId" = a."id"
FROM "Area" a
WHERE a."name" = CASE u."preparationArea"::text
  WHEN 'BARRA' THEN 'Barra'
  WHEN 'COCINA' THEN 'Cocina'
END;

UPDATE "WorkShift" s
SET "areaId" = a."id"
FROM "Area" a
WHERE a."name" = CASE s."area"::text
  WHEN 'BARRA' THEN 'Barra'
  WHEN 'COCINA' THEN 'Cocina'
END;

ALTER TABLE "Product" ALTER COLUMN "areaId" SET NOT NULL;

ALTER TABLE "Product" DROP COLUMN "preparationArea";
ALTER TABLE "User" DROP COLUMN "preparationArea";
ALTER TABLE "WorkShift" DROP COLUMN "area";

DROP TYPE "PreparationArea";

CREATE INDEX "Product_areaId_idx" ON "Product"("areaId");
CREATE INDEX "User_areaId_idx" ON "User"("areaId");
CREATE INDEX "WorkShift_areaId_idx" ON "WorkShift"("areaId");

ALTER TABLE "Product" ADD CONSTRAINT "Product_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "User" ADD CONSTRAINT "User_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WorkShift" ADD CONSTRAINT "WorkShift_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE SET NULL ON UPDATE CASCADE;
