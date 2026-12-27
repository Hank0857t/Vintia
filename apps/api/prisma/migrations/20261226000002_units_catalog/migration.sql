-- Catálogo global de unidades de medida y migración de Product.unit (texto)
-- a Product.unitId (relación). Se siembran unidades comunes y se mapean los
-- valores existentes; los textos desconocidos se conservan como unidad propia.

CREATE TABLE "Unit" (
  "id" SERIAL NOT NULL,
  "name" TEXT NOT NULL,
  "abbreviation" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Unit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Unit_name_key" ON "Unit"("name");
CREATE UNIQUE INDEX "Unit_abbreviation_key" ON "Unit"("abbreviation");
CREATE INDEX "Unit_isActive_idx" ON "Unit"("isActive");

INSERT INTO "Unit" ("name", "abbreviation", "updatedAt")
VALUES
  ('Unidad', 'UND', CURRENT_TIMESTAMP),
  ('Botella', 'BOT', CURRENT_TIMESTAMP),
  ('Caja', 'CJA', CURRENT_TIMESTAMP),
  ('Vaso', 'VAS', CURRENT_TIMESTAMP),
  ('Porción', 'POR', CURRENT_TIMESTAMP),
  ('Kilogramo', 'KG', CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;

ALTER TABLE "Product" ADD COLUMN "unitId" INTEGER;

UPDATE "Product" p
SET "unitId" = u."id"
FROM "Unit" u
WHERE p."unitId" IS NULL
  AND u."name" = CASE upper(trim(p."unit"))
    WHEN 'UNIDAD' THEN 'Unidad'
    WHEN 'BOTELLA' THEN 'Botella'
    WHEN 'CAJA' THEN 'Caja'
    WHEN 'VASO' THEN 'Vaso'
    WHEN 'PORCION' THEN 'Porción'
    WHEN 'PORCIÓN' THEN 'Porción'
    WHEN 'KG' THEN 'Kilogramo'
    WHEN 'KILOGRAMO' THEN 'Kilogramo'
  END;

INSERT INTO "Unit" ("name", "abbreviation", "updatedAt")
SELECT DISTINCT trim(p."unit"), upper(left(trim(p."unit"), 10)), CURRENT_TIMESTAMP
FROM "Product" p
WHERE p."unitId" IS NULL AND trim(p."unit") <> ''
ON CONFLICT DO NOTHING;

UPDATE "Product" p
SET "unitId" = u."id"
FROM "Unit" u
WHERE p."unitId" IS NULL AND lower(trim(p."unit")) = lower(u."name");

UPDATE "Product"
SET "unitId" = (SELECT "id" FROM "Unit" WHERE "abbreviation" = 'UND' LIMIT 1)
WHERE "unitId" IS NULL;

ALTER TABLE "Product" ALTER COLUMN "unitId" SET NOT NULL;
ALTER TABLE "Product" DROP COLUMN "unit";

CREATE INDEX "Product_unitId_idx" ON "Product"("unitId");
ALTER TABLE "Product" ADD CONSTRAINT "Product_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
