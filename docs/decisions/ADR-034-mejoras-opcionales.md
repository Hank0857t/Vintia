# ADR-034: Mejoras opcionales (volumen, vuelto, anulacion de mostrador y cantidades fraccionarias)

## Status

Accepted

## Date

2026-12-26

## Context

El negocio solicito cerrar cinco mejoras pendientes del MVP: descuentos automaticos por
volumen configurados en Productos, anulacion/devolucion de ventas de Mostrador, manejo de
vuelto en efectivo, impresion del ticket de Mostrador y cantidades fraccionarias en pedidos.
Se busca reutilizar los snapshots y recalculos existentes sin duplicar reglas de dinero.

## Decision

- **Volumen:** `Product.volumeDiscountMinQuantity` (unidades base, 3 decimales) y
  `Product.volumeDiscountPercent` (2 decimales, 0-100) opcionales. Se aplican si no hay
  descuento manual en la linea y la cantidad base (`quantity x factor`) alcanza el minimo;
  se guardan como snapshot de descuento de la linea (`PERCENT`, motivo
  `Descuento automatico por volumen`) al crear pedidos (panel, QR y mostrador). Cambiar la
  configuracion no altera pedidos ya creados. Afectacion `GRATUITO` no admite volumen.
- **Fraccionarios:** `OrderItem.quantity` y `OrderItem.discountQuantity` pasan a
  `DECIMAL(14,3)`; `positiveQuantitySchema` acepta hasta 3 decimales. Stock, reservas y
  `baseQuantity` siguen en unidad base con `roundQuantity`. El panel, Mostrador y la app
  cliente permiten editar cantidades decimales; dividir/mover y descuentos aceptan decimales.
- **Vuelto:** `Payment.cashReceived` y `Payment.changeAmount` opcionales. Solo para
  `EFECTIVO`: el cobro en mesa (`POST /api/cuentas/:id/cobrar`) y
  `POST /api/mostrador/ventas` aceptan `cashReceived` >= monto cobrado y calculan el vuelto
  en el servidor. El efectivo esperado de caja se sigue calculando por movimientos; el
  vuelto es informativo y no genera un movimiento adicional.
- **Anulacion de venta de Mostrador:** `POST /api/mostrador/ventas/:id/anular` con motivo
  (`mostrador.anular`, nuevo permiso hoja, `@Idempotent()`) devuelve stock con movimientos
  `REVERSA`, marca items `ANULADO`, la cuenta `ANULADA`, registra `CashMovement` `EGRESO`
  por el total y audita `takeaway.sale.annulled`. La venta original conserva su `Payment`
  inmutable. No se puede anular dos veces ni con caja cerrada.
- **Ticket:** el panel imprime desde Mostrador un comprobante en formato 80 mm con marca
  del local, items, descuentos, total, metodo de pago, referencia, efectivo recibido y
  vuelto; tambien permite reimprimir desde las ultimas ventas (con sello si fue anulada).
- Migracion `20261226000008_optional_improvements`; pruebas de integracion en
  `apps/api/test/business.test.ts` (suite 60/60).

## Consequences

- Los reportes y el dashboard siguen usando `OrderItem.lineTotal`; las ventas anuladas
  quedan fuera de las ventas activas por estado `ANULADO`, y la caja refleja el egreso.
- Queda como mejora futura registrar el motivo/estado de devolución de mercaderia y
  conciliacion por metodo de pago tras anulaciones; no se implementa devolucion parcial.
- El ticket es un comprobante interno de Mostrador; la boleta/factura electronica sigue en
  `docs/pendientes.md`.
