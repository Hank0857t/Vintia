# ADR-033: Descuentos manuales por linea y por cuenta

## Status

Accepted

## Date

2026-12-26

## Context

El negocio pidio aplicar descuentos manuales al cobrar una mesa: por producto, por una
cantidad concreta de unidades y por toda la cuenta, sin reglas automaticas preconfiguradas.
Los descuentos deben reflejarse en IGV, totales, pagos, dashboard y auditoria sin dejar
diferencias entre lo mostrado y lo cobrado.

## Decision

- `DiscountType` (`PERCENT`, `FIXED`) y campos de snapshot en `OrderItem`:
  `discountType`, `discountValue`, `discountQuantity`, `discountAmount`,
  `accountDiscountAmount`, `discountReason`. `discountAmount` es el descuento de producto;
  `accountDiscountAmount` es la parte proporcional del descuento de cuenta asignada a la linea.
- `Check` guarda `discountType`, `discountValue`, `discountAmount` y `discountReason`. El
  descuento de cuenta se calcula sobre el subtotal ya descontado por producto y se reparte
  proporcionalmente entre las lineas activas; la ultima linea absorbe el redondeo.
- `recalculateCheckTotal` (usado por pedidos, anulaciones, divisiones, movimientos, pagos y
  descuentos) recalcula el descuento de cada linea, reparte el de cuenta y actualiza
  `taxableBase`, `igvAmount`, `lineTotal` y `Check.total`. El IGV se calcula sobre el neto
  con `calculateLineTotalsFromNet` (misma afectacion tributaria).
- Nuevo endpoint `POST /api/cuentas/:id/descuentos` (`descuentos.aplicar`, `@Idempotent()`)
  que recibe `checkDiscount` y/o `items: [{ orderItemId, discount: { type, value, quantity? } | null }]`
  mas `reason` opcional. Valida porcentaje <= 100, cantidad <= unidades de la linea y monto
  fijo <= importe de las unidades afectadas; rechaza dejar el total debajo de lo ya pagado;
  audita `check.discount_applied`.
- No se permite dividir/mover parcialmente una linea que tenga descuento de producto (se
  debe quitar primero); mover la linea completa conserva su snapshot. Los descuentos de
  cuenta se recalcularan al mover/dividir/anular.
- Migracion `20261226000007_discounts`; nueva hoja de permiso `descuentos.aplicar`.
- Panel: boton «Descuento» en cada cuenta abierta de `/mesas/:id`, dialogo con descuento por
  producto (% o fijo, cantidad opcional), descuento por cuenta y motivo; los pedidos y la
  cuenta muestran los descuentos aplicados.

## Consequences

- Como los descuentos se reflejan en `OrderItem.lineTotal`, dashboard, historial y reportes
  de ventas usan importes netos sin consultas adicionales.
- Los snapshots de descuento no cambian si luego se edita el producto; el descuento de
  cuenta porcentual se recalcula al agregar/quitar lineas.
- Tambien aplica en la venta de mostrador (`POST /api/mostrador/ventas` acepta
  `discount` por item y `checkDiscount` + `reason`), con la misma validacion, rec?lculo de
  IGV y auditoria.
- Pendiente para una fase posterior: descuentos automaticos por volumen/cantidad
  configurados en el producto.
