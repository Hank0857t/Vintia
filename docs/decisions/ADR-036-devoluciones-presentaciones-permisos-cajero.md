# ADR-036: Devolucion parcial de Mostrador, conciliacion por medio de pago, permisos demo y descuentos por presentacion

## Status

Accepted

## Date

2026-12-27

## Context

Las ventas de Mostrador solo podian anularse completas y la caja no distinguia que parte de
un cobro habia sido reembolsada ni por que medio de pago. El rol demo `Cajero` no tenia los
permisos nuevos de Mostrador y descuentos, y el descuento automatico por volumen solo se
configuraba por producto (unidades base), sin umbral propio para presentaciones como Six
Pack o Docena.

## Decision

- **Migracion `20261227000002_returns_presentation_discounts`:**
  - `ProductPresentation.volumeDiscountMinQuantity` (`DECIMAL(14,3)` nullable) y
    `volumeDiscountPercent` (`DECIMAL(5,2)` nullable).
  - `Check.refundedAmount` (`DECIMAL(14,2)`, default 0).
  - Nuevo `PaymentRefund` (`branchId`, `checkId`, `paymentId`, `cashRegisterId`,
    `cashMovementId` unico, `amount`, `reason`, `createdById`, `createdAt`) que enlaza cada
    reembolso con el `Payment` original y con el `CashMovement` `EGRESO`.
- **Devolucion parcial de Mostrador:** `POST /api/mostrador/ventas/:id/devolver`
  (`mostrador.anular`, `@Idempotent()`, motivo 3-300 caracteres, items unicos con cantidad
  positiva). Bloquea la cuenta (`lockCheckRow`), exige venta `PAGADA` sin deuda fiada y caja
  abierta. Por cada linea resta cantidad/baseQuantity y escala proporcionalmente
  `lineTotal`, `taxableBase` e `igvAmount`; si queda en cero marca el `OrderItem` `ANULADO`.
  Devuelve stock con `StockLevel` + `InventoryMovement` `REVERSA`, crea `CashMovement`
  `EGRESO` y `PaymentRefund` por el importe devuelto, suma `Check.refundedAmount`, pasa la
  venta a `ANULADA` si ya no queda importe y audita `takeaway.sale.returned`. Rechaza
  cantidades mayores al saldo de la linea y ventas fiadas (esas solo se anulan completas).
- **Anulacion con devolucion neta:** `POST /api/mostrador/ventas/:id/anular` reembolsa solo
  `total - refundedAmount`; genera `PaymentRefund` si la venta tuvo `Payment` y `EGRESO` en
  caja. Si la venta fue fiada sin abonos no crea `PaymentRefund` ni movimiento de caja, marca
  la deuda `ANULADA` y devuelve el stock restante.
- **Respuestas y ticket:** las ventas de Mostrador exponen `total`, `netTotal`
  (`total - refundedAmount`), `refundedAmount` y `status` por item. El panel muestra el
  importe neto, el acumulado devuelto y un dialogo **Devolver** con seleccion de productos y
  cantidades; el ticket 80 mm imprime el neto y omite lineas anuladas.
- **Conciliacion por medio de pago:** `byPaymentMethod` en caja y en el dashboard resta los
  `PaymentRefund` del metodo del `Payment` original (neto por medio). El efectivo esperado
  sigue siendo `inicial + ingresos manuales + cobros EFECTIVO - egresos de efectivo`: los
  reembolsos de pagos con medio distinto a `EFECTIVO` no descuentan del cajon fisico; los
  egresos manuales y las devoluciones de pagos en efectivo si. `Payment` y `CashMovement`
  siguen siendo inmutables.
- **Descuentos por volumen en presentaciones:** la presentacion puede definir su propio par
  `volumeDiscountMinQuantity` + `volumeDiscountPercent` (ambos o ninguno; cantidad > 0,
  porcentaje 0.01-100). Si la presentacion tiene descuento propio, el umbral se evalua en
  unidades de presentacion; si no, se heredan los campos del producto evaluados sobre
  unidades base. Un descuento manual en la linea suprime el automatico. Panel: campos en el
  administrador de presentaciones; API y carta publica exponen los campos; se aplica en
  pedidos, Mostrador y pedidos por QR.
- **Permisos demo del rol `Cajero`:** el seed (`seedCajeroDemoPermissions`) crea el rol no
  sistema `Cajero` en bases nuevas con `mostrador.vender`, `mostrador.anular`,
  `descuentos.aplicar`, `facturacion.ver` y `facturacion.emitir`; si ya existe, solo agrega
  los que falten sin tocar sus demas permisos ni crear usuarios nuevos. En la base local se
  ejecuto `pnpm db:seed` (3 permisos nuevos asignados).
- **Pruebas:** `test/business.test.ts` cubre descuento por volumen propio de presentacion
  vs fallback, devolucion parcial/anulacion/conciliacion por efectivo, devolucion parcial
  por Yape sin mover el efectivo y permisos del rol demo `Cajero`. Suite completa **66/66
  OK**.

## Consequences

- Las ventas de Mostrador pagadas pueden devolverse por linea o anularse por el saldo
  pendiente; el stock y la caja quedan conciliados por medio de pago.
- Los reportes de caja/dashboard usan montos netos por medio de pago; los totales de
  ingresos/egresos historicos siguen reflejando los movimientos brutos.
- Las ventas fiadas con abonos siguen sin admitir devolucion parcial ni anulacion (pendiente
  de una regla de negocio para esos casos).
- El descuento por presentacion no se muestra aun como vista previa en la carta publica;
  el precio final se calcula en el servidor al confirmar el pedido.
