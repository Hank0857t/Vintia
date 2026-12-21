# ADR-019 — Reserva blanda de stock y vencimiento de pedidos activos

- **Status:** Accepted
- **Date:** 2026-12-21
- **Relacionado:** C-15, ADR-002, ADR-007

## Context
El stock se validaba con `StockLevel.quantity` al crear el pedido y se descontaba recién al
aceptar. Varios pedidos `POR_CONFIRMAR`/`PENDIENTE` podían reservarse la última unidad; los
siguientes fallaban al aceptar y quedaban pendientes bloqueando el cobro de su cuenta.

## Decision
- **Reserva blanda derivada** sin `InventoryMovement`: disponible = `StockLevel.quantity` − suma
  de `OrderItem.quantity` en estados `POR_CONFIRMAR` y `PENDIENTE` del mismo local.
- La validación de creación (pedidos del personal, pedidos QR y solicitudes de apertura) toma
  locks de stock por producto en orden ascendente y descuenta la reserva. La aceptación sigue
  descontando el stock físico y creando el movimiento `VENTA`.
- `GET /api/publico/mesas/:qrToken/carta` expone `availableStock` como stock físico − reserva y
  oculta productos con disponible ≤ 0.
- **Vencimiento automático:** `OrdersScheduler` ejecuta cada minuto
  `OrdersService.expireStaleOrders()`. Los pedidos activos con más de
  `PENDING_ORDER_TTL_MINUTES` (env, 30 por defecto; `0` desactiva) se anulan con motivo
  `Pedido vencido automáticamente por tiempo de espera`, liberan la reserva y auditan
  `order.item.cancelled` con `automatic: true`. No se anula un pedido si dejaría el total de la
  cuenta por debajo de lo ya pagado.

## Alternatives Considered
- Reserva con movimientos `RESERVA`/`LIBERACION`: más compleja y ruidosa para el historial.
- Auto-anular solo si falla la aceptación: no evita que varios clientes vean y pidan la última
  unidad.
- Caducidad configurable por local en base de datos: se usa variable de entorno para evitar una
  migración no pedida; puede migrarse a `LocalSettings` cuando se necesite por local.

## Consequences
- Un pedido activo deja de ofrecer stock aunque todavía no se haya aceptado; la carta y la
  validación usan el disponible real.
- El TTL por env es global para la API; documentar en `.env` y ajustar según operación.
