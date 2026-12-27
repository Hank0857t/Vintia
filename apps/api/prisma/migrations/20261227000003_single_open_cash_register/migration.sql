-- Red de seguridad en base de datos: una sola caja ABIERTA por local.
-- El lock asesor de la API sigue serializando la apertura; este indice parcial
-- garantiza la invariante aunque dos instancias o una escritura directa fallen.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "CashRegister"
    WHERE "status" = 'ABIERTA'
    GROUP BY "branchId"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Hay mas de una caja ABIERTA por local; cierra las duplicadas antes de aplicar esta migracion.';
  END IF;
END $$;

CREATE UNIQUE INDEX "CashRegister_branchId_open_key"
  ON "CashRegister"("branchId")
  WHERE "status" = 'ABIERTA';
