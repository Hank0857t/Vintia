-- Hito 3 (seguimiento C-11): Payment también es solo de inserción.
-- Rollback (solo mantenimiento):
--   DROP TRIGGER IF EXISTS payment_immutable ON "Payment";

DROP TRIGGER IF EXISTS payment_immutable ON "Payment";
CREATE TRIGGER payment_immutable
  BEFORE UPDATE OR DELETE ON "Payment"
  FOR EACH ROW EXECUTE FUNCTION vintia_immutable_row();
