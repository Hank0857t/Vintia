# ADR-043: Precio para llevar configurable al emitir comprobantes electrónicos

## Status

Accepted

## Date

2026-12-31

## Context

El negocio necesita que, al emitir una boleta o factura desde el módulo de Comprobantes, los
ítems usen el precio para llevar del producto o presentación aunque el pedido se haya consumido
en local. La regla debe poder habilitarse o inhabilitarse desde Configuración y quedar
inhabilitada por defecto. No debe cambiar el precio del pedido, la cuenta, la caja ni el ticket
interno: solo el comprobante electrónico que se envía a SUNAT.

Los `OrderItem` guardan un snapshot inmutable de `unitPrice`, `saleChannel`, descuentos e
impuestos; `BillingService.createForCheckInTx` es el único punto donde se construye el snapshot
del `BillingDocument` y sus `BillingDocumentItem`, tanto desde `/api/comprobantes/emitir` como
desde un cobro que incluye `billing`.

## Decision

- Se agrega `LocalSettings.useTakeawayPriceForBilling Boolean @default(false)` con migración
  aditiva `20261231000000_billing_takeaway_price`. Se expone en `GET/PATCH
  /api/configuracion/local` y se edita en Configuración → Comprobantes con un interruptor
  apagado por defecto.
- Con la opción habilitada, al crear el `BillingDocument` cada ítem activo toma el precio para
  llevar efectivo: `ProductPresentation.takeawayPrice ?? salePrice` para presentaciones o
  `Product.takeawayPrice ?? salePrice` para la unidad base, más los adicionales de
  `selectedOptions` del pedido. Los ítems de precio cero (gratuitos) se mantienen en cero.
- El total de línea se escala en proporción al nuevo precio unitario respecto al `unitPrice`
  original, conservando descuentos, devoluciones parciales y el resto del comportamiento; la
  base imponible, IGV y total se recalculan con `calculateLineTotalsFromNet` según la afectación
  y tasa del snapshot. El resultado queda congelado en `BillingDocument`/`BillingDocumentItem`.
- El `OrderItem`, la `Check`, los pagos, la caja y el ticket interno no se modifican. Los
  comprobantes ya emitidos tampoco cambian; la configuración solo aplica a emisiones nuevas.
- Aplica únicamente a la emisión desde la bandeja `/comprobantes` (`emitFromSales` pasa
  `applyTakeawayPrice: true`). Los cobros con `billing` desde mesa o Mostrador llaman a
  `createForCheckInTx` sin ese indicador y conservan el precio original del pedido; el resto de
  rutas y el ticket interno no cambian.

## Alternatives Considered

- **Cambiar el precio del pedido al crearlo:** altera la cuenta, caja y ticket interno, y el
  requerimiento pide que el precio para llevar viva solo en el comprobante.
- **Ajustar solo la vista de `/comprobantes`:** el total de SUNAT quedaría distinto al snapshot
  del comprobante y a lo cobrado; no sirve para emisión real.
- **Aplicar solo en `/comprobantes/emitir` y no en cobros con `billing`:** es la decisión tomada
  a pedido del negocio; los cobros inmediatos con comprobante conservan el precio del pedido y
  la regla queda acotada a la ruta de Comprobantes.

## Consequences

- Migración aditiva; no toca datos existentes y deja la configuración en `false`.
- El total del comprobante puede diferir del total de la venta/cuenta cobrada cuando la opción
  está activa; es el comportamiento solicitado y queda reflejado en el detalle del comprobante.
- Pruebas de integración en `test/business.test.ts` cubren el valor por defecto, el cambio de
  configuración, el precio de productos/presentaciones con IGV y exonerados, la agrupación de
  líneas idénticas y que la venta original no se altere.
- `GET /api/comprobantes/ventas` calcula una vista previa con el mismo criterio cuando la opción
  está activa y agrupa ítems idénticos (producto, presentación, precio, impuestos, opciones y
  unidad); el frontend muestra el total a emitir y, si difiere, el total cobrado de la venta.
