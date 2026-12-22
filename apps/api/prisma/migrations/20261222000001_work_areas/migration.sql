-- Separa el área de trabajo del personal del área de preparación de productos.
-- Crea el catálogo WorkArea, migra User/WorkShift por coincidencia de nombre con
-- las áreas existentes (Barra, Cocina) y elimina la referencia al catálogo Area.

CREATE TABLE "WorkArea" (
  "id" SERIAL NOT NULL,
  "name" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkArea_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WorkArea_name_key" ON "WorkArea"("name");
CREATE INDEX "WorkArea_isActive_idx" ON "WorkArea"("isActive");

INSERT INTO "WorkArea" ("name", "updatedAt")
VALUES
  ('Salón', CURRENT_TIMESTAMP),
  ('Barra', CURRENT_TIMESTAMP),
  ('Cocina', CURRENT_TIMESTAMP),
  ('Caja', CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;

ALTER TABLE "User" ADD COLUMN "workAreaId" INTEGER;
ALTER TABLE "WorkShift" ADD COLUMN "workAreaId" INTEGER;

UPDATE "User" u
SET "workAreaId" = w."id"
FROM "Area" a
JOIN "WorkArea" w ON lower(w."name") = lower(a."name")
WHERE u."areaId" = a."id";

UPDATE "WorkShift" s
SET "workAreaId" = w."id"
FROM "Area" a
JOIN "WorkArea" w ON lower(w."name") = lower(a."name")
WHERE s."areaId" = a."id";

ALTER TABLE "User" DROP CONSTRAINT "User_areaId_fkey";
ALTER TABLE "WorkShift" DROP CONSTRAINT "WorkShift_areaId_fkey";
DROP INDEX "User_areaId_idx";
DROP INDEX "WorkShift_areaId_idx";
ALTER TABLE "User" DROP COLUMN "areaId";
ALTER TABLE "WorkShift" DROP COLUMN "areaId";

CREATE INDEX "User_workAreaId_idx" ON "User"("workAreaId");
CREATE INDEX "WorkShift_workAreaId_idx" ON "WorkShift"("workAreaId");

ALTER TABLE "User" ADD CONSTRAINT "User_workAreaId_fkey" FOREIGN KEY ("workAreaId") REFERENCES "WorkArea"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WorkShift" ADD CONSTRAINT "WorkShift_workAreaId_fkey" FOREIGN KEY ("workAreaId") REFERENCES "WorkArea"("id") ON DELETE SET NULL ON UPDATE CASCADE;
