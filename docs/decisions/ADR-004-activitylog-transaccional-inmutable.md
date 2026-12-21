# ADR-004: Historial unificado de solo inserción y movimientos inmutables

## Status

Accepted

## Date

2026-12-20

## Context

Vintia necesita auditoría total de operaciones sensibles (anulaciones, ajustes de stock, cierres
de caja, correcciones de asistencia, cobros, cambios de permisos, pedidos) para que el historial
siga siendo legible aunque un usuario o producto cambie o se elimine, y para que las cuentas de
caja e inventario siempre cuadren. El prompt original proponía eventos de dominio con un listener
que persistiera `ActivityLog`; la revisión de auditoría detectó que un listener asíncrono podía
perder la huella si fallaba después de confirmar el cambio de negocio.

## Decision

- `ActivityLog` es una tabla unificada, **solo de inserción**, sin claves foráneas a propósito,
  con `branchId`, `occurredAt` (hora del servidor), `actorType` (`USER`/`GUEST`/`SYSTEM`),
  `actorId`, `actorName` (copia del nombre), `action`, `entityType`, `entityId`, referencias
  opcionales (`tableId`, `sessionId`, `cashRegisterId`), `metadata` JSON, `ip` y `deviceInfo`.
- Las operaciones críticas escriben `ActivityLog` con `ActivityService.record(entry, tx)` usando
  el cliente de su propia transacción: el cambio de negocio y su huella se confirman o revierten
  juntos. Esto aplica a autenticación (login, fallos, logout), roles, usuarios, turnos,
  asistencia, inventario, caja, mesas/sesiones/cuentas y pedidos.
- No existe ningún método de actualización o borrado de `ActivityLog` en la API. El antiguo
  `ActivityListener` se eliminó en el endurecimiento de auditoría; los eventos de dominio
  (`EventEmitter2`) quedan solo para tiempo real, notificaciones y facturación futura, y se emiten
  después del commit.
- `InventoryMovement` y `CashMovement` también son inmutables: cada entrada o salida es un
  registro nuevo (`COMPRA`, `VENTA`, `AJUSTE`, `REVERSA`, `MERMA`; `INGRESO`/`EGRESO`) y las
  correcciones se hacen con un movimiento de ajuste o reversa, nunca editando el original ni
  borrándolo. El saldo (`StockLevel.quantity`) y el estado de caja se actualizan en la misma
  transacción que crea el movimiento.
- Cada acción registra metadatos suficientes para reconstruir el hecho (antes/después, motivo,
  montos, producto, cantidades, actor) y las acciones de negocio usan nombres consistentes
  (`attendance.corrected`, `purchase.annulled`, `order.item.delivered`, `check.paid`, etc.).

## Alternatives Considered

### Listener asíncrono de eventos que persiste `ActivityLog`

- Pros: desacopla los servicios del historial.
- Cons: si el listener falla, el cambio queda sin huella; no participa de la transacción ni del
  rollback; en pruebas y concurrencia el orden puede variar.
- Rechazado en el endurecimiento de auditoría: se reemplazó por escritura transaccional directa.

### Triggers de base de datos para auditar todas las tablas

- Pros: cobertura automática incluso fuera de la API.
- Cons: duplicaría la lógica de negocio y el formato de metadatos; difícil de mantener y probar
  en Prisma; no conoce el actor de aplicación ni el motivo.
- Rechazado para el MVP; complementar con permisos de BD o triggers que impidan UPDATE/DELETE en
  `ActivityLog` queda como endurecimiento futuro (Fase 8).

### Soft delete o edición de movimientos para corregir

- Pros: menos filas.
- Cons: rompe la trazabilidad y la inmutabilidad exigida; un cierre de caja o una auditoría de
  stock deja de ser confiable.
- Rechazado.

## Consequences

- Cada operación crítica paga el costo de una inserción extra dentro de su transacción; a cambio,
  no existe un cambio de negocio confirmado sin su registro.
- El historial sobrevive a la baja o renombre de usuarios, productos, mesas o cajas.
- La consulta y exportación del historial llegan con el módulo de Historial (fase posterior); los
  índices por `occurredAt`, `sessionId`, `tableId`, `cashRegisterId`, `actorId`, `action` y
  `branchId` ya están creados.
- Para crecer mucho, el prompt prevé particionar `ActivityLog` por mes en PostgreSQL.
