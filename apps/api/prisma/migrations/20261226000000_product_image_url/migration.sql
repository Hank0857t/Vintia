-- Foto opcional del producto (archivo local servido en /api/uploads/products/).
-- La columna guarda la URL relativa; el archivo vive en apps/api/storage/products/.

ALTER TABLE "Product" ADD COLUMN "imageUrl" TEXT;
