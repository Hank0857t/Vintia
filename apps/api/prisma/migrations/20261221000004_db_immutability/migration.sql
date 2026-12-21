-- Hito 3 (C-11): inmutabilidad en base de datos de los registros de solo inserción.
-- ActivityLog, InventoryMovement y CashMovement se corrigen con ajustes/reversas,
-- nunca con UPDATE ni DELETE. Rollback (solo en mantenimiento):
--   DROP TRIGGER IF EXISTS activity_log_immutable ON "ActivityLog";
--   DROP TRIGGER IF EXISTS inventory_movement_immutable ON "InventoryMovement";
--   DROP TRIGGER IF EXISTS cash_movement_immutable ON "CashMovement";
--   DROP FUNCTION IF EXISTS vintia_immutable_row();

CREATE OR REPLACE FUNCTION vintia_immutable_row() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'La tabla % es solo de inserción: % no permitido', TG_TABLE_NAME, TG_OP
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS activity_log_immutable ON "ActivityLog";
CREATE TRIGGER activity_log_immutable
  BEFORE UPDATE OR DELETE ON "ActivityLog"
  FOR EACH ROW EXECUTE FUNCTION vintia_immutable_row();

DROP TRIGGER IF EXISTS inventory_movement_immutable ON "InventoryMovement";
CREATE TRIGGER inventory_movement_immutable
  BEFORE UPDATE OR DELETE ON "InventoryMovement"
  FOR EACH ROW EXECUTE FUNCTION vintia_immutable_row();

DROP TRIGGER IF EXISTS cash_movement_immutable ON "CashMovement";
CREATE TRIGGER cash_movement_immutable
  BEFORE UPDATE OR DELETE ON "CashMovement"
  FOR EACH ROW EXECUTE FUNCTION vintia_immutable_row();
