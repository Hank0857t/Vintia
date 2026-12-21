# ADR-017 — Inmutabilidad de `ActivityLog` y movimientos con triggers en Base de Datos

- **Status:** Accepted
- **Date:** 2026-12-21
- **Relacionado:** C-11, ADR-004

## Context
`ActivityLog`, `InventoryMovement` y `CashMovement` eran inmutables solo por convención de código.
Un error, script o acceso directo a PostgreSQL podía modificar o borrar la auditoría y los
movimientos de stock/caja.

## Decision
La migración `20261221000004_db_immutability` crea la función `vintia_immutable_row()` y triggers
`BEFORE UPDATE OR DELETE` en `ActivityLog`, `InventoryMovement` y `CashMovement`; la migración
`20261221000005_payment_immutable` agrega el trigger `payment_immutable` sobre `Payment`.
Cualquier `UPDATE` o `DELETE` falla con SQLSTATE `55000` y mensaje «La tabla … es solo de
inserción». Las correcciones se siguen haciendo con ajustes y movimientos `REVERSA`; nunca
editando filas.

Los tests de integración deshabilitan los triggers únicamente dentro de su helper de limpieza de
fixtures (`test/immutable-cleanup.ts`, requiere el rol dueño) y los reactivan al terminar; una
prueba de integración verifica que `UPDATE`/`DELETE` fallen con los triggers activos.

## Alternatives Considered
- Revocar `UPDATE, DELETE` al rol de aplicación: depende de separar roles de migración y runtime,
  que el MVP no tiene; el trigger protege incluso contra el dueño.
- Mantener solo convención: no cumple el requisito de inmutabilidad en BD.

## Consequences
- Los scripts de mantenimiento o limpieza de datos deben pedir explícitamente el desbloqueo
  documentado en la migración (solo en mantenimiento).
- Rollback: SQL documentado al inicio de `migration.sql` (`DROP TRIGGER`/`DROP FUNCTION`).
- `TRUNCATE` no dispara triggers de fila; los backups/restauraciones siguen usando herramientas
  administrativas de PostgreSQL.
