# ADR-032: Precios local/para llevar y venta de mostrador

## Status

Accepted

## Date

2026-12-26

## Context

El negocio pidio precio distinto cuando el producto se consume en el local y cuando se
vende para llevar, ademas de un flujo de venta de mostrador sin mesa. El stock, la caja y
el dashboard ya giraban alrededor de `TableSession`, `Check`, `OrderItem` y `Payment`; hacia
falta reutilizar ese flujo sin duplicar logica de stock ni de cobro.

## Decision

- `Product.takeawayPrice` y `ProductPresentation.takeawayPrice` (opcionales; `null` usa el
  precio de consumo en local). Las respuestas exponen siempre `takeawayPrice` efectivo.
- `SaleChannel` (`LOCAL`, `PARA_LLEVAR`) en `OrderItem` con snapshot `saleChannel`; al crear
  pedidos (panel, QR o solicitud de apertura) cada linea acepta `saleChannel` opcional y el
  servidor elige el precio correspondiente. La app del cliente permite alternar En local /
  Para llevar cuando hay diferencia de precio y separa las lineas del carrito por canal.
- `Table.isVirtual` oculta una mesa interna `Mostrador` de `GET /api/mesas`. Las ventas de
  mostrador usan esa mesa y crean una sesion/check `PAGADA` con pedidos `ENTREGADO` en una
  sola transaccion: valida caja abierta, stock disponible (descontando reservas), crea
  movimientos `VENTA`, registra `Payment` + `CashMovement` y audita
  `takeaway.sale.created`.
- `POST /api/mostrador/ventas` (`mostrador.vender`, `@Idempotent()`) recibe items y
  `payment: { method, amount?, reference? }` (monto igual al total si se envia).
  `GET /api/mostrador/ventas` pagina las ventas de mostrador del local.
- Los pedidos con mesa virtual no aparecen en `GET /api/pedidos` (bandeja de mesa), pero si
  en dashboard, historial, caja y stock. El dashboard agrupa las ventas de esa mesa como
  `Mostrador`.
- Migracion `20261226000006_takeaway_prices` y nueva hoja de permiso `mostrador.vender`
  (el seed la asigna al rol de sistema).

## Consequences

- El stock sigue siendo unico por local; mostrador y mesas comparten reservas y descuentos.
- Las ventas de mostrador son inmediatas: no tienen flujo de aceptar/preparar/listo; cualquier
  devolucion o anulacion posterior debera modelarse en una fase siguiente (hoy no existe
  endpoint de anulacion de venta de mostrador).
- El precio para llevar de una presentacion es independiente del de su unidad base; los
  snapshots historicos (`unitPrice`, `saleChannel`) no cambian si luego se editan precios.
