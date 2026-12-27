-- Afectación tributaria por producto y configuración del local.
-- Negocios acogidos a la exoneración de la Amazonía (Ley 27037) quedan
-- predeterminadamente en EXONERADO; los productos existentes se migran.

CREATE TYPE "TaxAffectation" AS ENUM (
  'GRAVADO',
  'EXONERADO',
  'INAFECTO',
  'EXPORTACION',
  'GRATUITO'
);

ALTER TABLE "LocalSettings"
ADD COLUMN "defaultTaxAffectation" "TaxAffectation" NOT NULL DEFAULT 'EXONERADO';

ALTER TABLE "Product"
ADD COLUMN "taxAffectation" "TaxAffectation" NOT NULL DEFAULT 'EXONERADO';

ALTER TABLE "OrderItem"
ADD COLUMN "taxAffectation" "TaxAffectation" NOT NULL DEFAULT 'GRAVADO';

-- Los productos actuales pasan a exonerados sin IGV; los pedidos históricos
-- conservan su snapshot anterior (GRAVADO) y sus importes ya calculados.
UPDATE "Product"
SET "taxAffectation" = 'EXONERADO',
    "taxRate" = 0,
    "priceIncludesIgv" = false;
