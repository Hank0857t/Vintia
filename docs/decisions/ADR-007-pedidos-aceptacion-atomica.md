# ADR-007: Pedidos con aceptación atómica, entrega única y reversas inmutables

## Status

Accepted

## Date

2026-12-20

## Context

En Vintia, el personal y (en la Fase 7) los clientes por QR crean pedidos que pertenecen a una
cuenta (`Check`) de una sesión de mesa (`TableSession`). Varios empleados pueden ver el mismo
pedido pendiente y tocar «Aceptar» a la vez; el stock se descuenta al aceptar, no al pedir; dos
personas podrían intentar entregar el mismo producto; y una anulación, liberación o rechazo debe
devolver el stock sin editar movimientos históricos. El prompt pide: «un pedido, un responsable»,
aceptación atómica, entrega única, anulaciones con motivo y reversa, y el servidor como fuente de
verdad de precios, stock y totales.

## Decision

- **Modelo:** cada `OrderItem` pertenece a una sesión (`sessionId`) y a una cuenta (`checkId`); la
  sesión pertenece a una mesa del local. `OrderItem` guarda `unitPrice`, `taxRate`,
  `priceIncludesIgv`, `taxableBase`, `igvAmount`, `lineTotal`, `notes`, estado y marcas de tiempo
  y usuario para creación, aceptación, preparación, entrega y anulación.
- **Estados:** `PENDIENTE → ACEPTADO → EN_PREPARACION → LISTO (opcional) → ENTREGADO`; `ANULADO`
  desde cualquier estado previo a `ENTREGADO`. `preparar` pasa `ACEPTADO → EN_PREPARACION`,
  `listo` pasa `EN_PREPARACION → LISTO` y `entregar` acepta `ACEPTADO`, `EN_PREPARACION` o
  `LISTO`.
- **Aceptación atómica:** dentro de una transacción se bloquea primero la fila de la cuenta
  (`Check ... FOR UPDATE`), se relee el ítem y se actualiza con la condición
  `WHERE id = ? AND status = 'PENDIENTE'`. Si ninguna fila se actualiza, responde `409` con
  «Este pedido ya fue tomado por <empleado>» (o el motivo de estado correspondiente). Gana el
  primer aceptante y el `ActivityLog` registra un único `order.item.accepted`. La aceptación
  exige además caja abierta del local (bloqueo de la caja en la misma transacción; ver ADR-008),
  porque descontar stock y crear `VENTA` es una venta.
- **Stock:** al aceptar se toma el lock asesor por `(branchId, productId)`, se valida
  `StockLevel.quantity >= cantidad`, se descuenta el saldo y se crea un `InventoryMovement` tipo
  `VENTA` con `orderItemId` y cantidad negativa, todo en la misma transacción. Si en ese momento
  no hay stock suficiente responde `409` y el ítem sigue `PENDIENTE` (la creación ya valida stock
  disponible, pero puede agotarse antes de aceptar). `stockDeductedAt` marca si corresponde
  reversa.
- **Entrega única:** `entregar` actualiza condicionalmente solo desde estados entregables a
  `ENTREGADO`, guarda `deliveredById`/`deliveredAt` y un segundo intento responde `409` con
  «Este pedido ya fue entregado por <empleado>». Revertir una entrega requiere motivo, permiso
  `mesas.pedidos.revertir_entrega`, y devuelve el pedido a su estado previo según `readyAt` y
  `preparedAt` (`LISTO`, `EN_PREPARACION` o `ACEPTADO`) limpiando `deliveredBy/At`.
- **Liberar:** solo desde `ACEPTADO`; vuelve a `PENDIENTE` limpiando aceptación/preparación y
  revierte el stock con un movimiento `REVERSA` por la cantidad del pedido.
- **Reasignar:** cambia el responsable (`acceptedById`) de un pedido aceptado y no entregado a otro
  empleado activo del local; requiere `mesas.pedidos.reasignar` y queda auditado.
- **Anular:** exige motivo, permiso `mesas.pedidos.anular` y no aplica a ítems `ENTREGADO` (primero
  se revierte la entrega) ni a cuentas con pagos registrados. Actualiza condicionalmente el estado
  a `ANULADO`, crea un `InventoryMovement` `REVERSA` si ya se había descontado stock y recalcula
  el total de la cuenta. Un rechazo de pedido pendiente usa esta misma acción con motivo.
- **Cuentas y cobro:** la creación de pedidos exige sesión abierta, caja abierta en el local y
  productos activos; si hay varias cuentas abiertas en la sesión, exige `checkId`. El cobro
  (`POST /api/cuentas/:id/cobrar`) solo se permite cuando todos los ítems están entregados o
  anulados; crea `Payment` y `CashMovement` `INGRESO` en la caja abierta dentro de la misma
  transacción. Al pagarse el total, la cuenta pasa a `PAGADA` y, si no quedan cuentas abiertas, la
  mesa pasa a `POR_COBRAR`.
- **Idempotencia y auditoría:** todas las acciones del personal llevan `@Idempotent()`; el
  `ActivityLog` se escribe en la transacción con metadatos de producto, cantidad, estados, actor
  y stock antes/después. Los eventos de dominio `order.item.*`, `table.session.*` y `check.paid` se
  emiten después del commit.
- **Confirmación de pedidos QR:** `POST /api/pedidos/:id/confirmar` se difiere a la Fase 7,
  cuando existan pedidos creados por invitados y se defina cómo persistir la confirmación previa
  del personal; en la Fase 4 no hay pedidos de invitados.

## Alternatives Considered

### Descontar stock al crear el pedido

- Pros: reserva inmediata de stock y validación más temprana.
- Cons: los pedidos pendientes de aceptación o cancelados por el cliente bloquearían stock; la
  regla del prompt dice descontar al aceptar.
- Rechazado: se valida stock al crear y se descuenta atómicamente al aceptar.

### Leer el estado y luego actualizar sin condición

- Pros: mensajes de error más simples.
- Cons: dos empleados leyendo `PENDIENTE` a la vez podrían aceptar el mismo ítem y descontar stock
  dos veces.
- Rechazado: actualización condicional `WHERE status = 'PENDIENTE'` más lock de la cuenta.

### Editar o borrar el movimiento `VENTA` al liberar o anular

- Pros: menos filas en `InventoryMovement`.
- Cons: rompe la inmutabilidad y la trazabilidad del historial.
- Rechazado: se corrige con un movimiento `REVERSA` nuevo.

### Anular un pedido entregado directamente

- Pros: atajo operativo.
- Cons: un producto ya entregado al cliente no se puede «des-anular» sin revertir explícitamente
  la entrega; se perdería el control de responsabilidad.
- Rechazado: primero se revierte la entrega con motivo y luego se anula.

## Consequences

- La concurrencia de aceptación queda resuelta por locks y actualizaciones condicionales; los tests
  de integración lanzan dos aceptaciones simultáneas del mismo pedido. La última unidad se prueba
  de forma secuencial (dos pedidos compiten por la última unidad): el código usa el lock asesor y
  la comprobación de stock, pero falta una prueba realmente concurrente de dos aceptaciones sobre
  la última unidad (detectado en la revisión Goldfish 2026-12-20).
- Los movimientos de stock permiten reconstruir por qué el saldo actual es el que es (ventas,
  reversas, compras, ajustes, mermas).
- Los pagos parciales y múltiples métodos por cuenta funcionan; si una cuenta tiene pagos
  registrados no se pueden mover sus ítems ni anularlos, evitando totales menores a lo ya cobrado.
- La confirmación de pedidos QR y la cancelación por el cliente dentro de la ventana configurable
  quedan para la Fase 7.
