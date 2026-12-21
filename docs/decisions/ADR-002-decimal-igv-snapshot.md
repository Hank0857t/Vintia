# ADR-002: Dinero y cantidades con Decimal, IGV configurable y snapshot fiscal por ítem

## Status

Accepted

## Date

2026-12-20

## Context

Vintia vende en Perú (PEN, IGV 18 % configurable) y necesita que caja, inventario, cuentas y
futuros comprobantes cuadren al céntimo. Los precios pueden incluir o no IGV, la tasa puede variar
por producto (exonerados, tasas distintas) y un cambio posterior de precio o de tasa no debe
alterar pedidos ya realizados. Además, el módulo de facturación electrónica no está en el MVP,
pero sus tablas y campos ya se dejaron preparados.

## Decision

- Todos los montos, tasas y cantidades de stock usan `Decimal` en Prisma (`@db.Decimal`) y nunca
  `Float`. Los cálculos de negocio se hacen con `Prisma.Decimal` y helpers centralizados en
  `apps/api/src/common/money.ts` (`calculateLineTotals`, `roundMoney`, `sumMoney`, etc.).
- La API transporta importes como texto: dinero y precios con 2 decimales (`"118.00"`), tasas con
  2 (`"18.00"`) y cantidades de stock con 3 (`"10.000"`). Las entradas validan hasta 2 decimales
  para dinero y 3 para stock.
- `LocalSettings.taxRate` guarda el IGV por defecto del local (18 %). Cada `Product` tiene
  `priceIncludesIgv` (por defecto `true`), `taxRate` (por defecto 18 %) y `cost`.
- Al crear un `OrderItem`, el servidor copia desde el producto el precio y el snapshot fiscal:
  `unitPrice`, `taxRate`, `priceIncludesIgv`, `taxableBase`, `igvAmount` y `lineTotal`. El
  cliente nunca envía precios ni totales.
- Fórmula de línea: si el precio incluye IGV, `lineTotal = precio × cantidad`,
  `taxableBase = lineTotal / (1 + tasa)` y `igvAmount = lineTotal − taxableBase`; si no incluye
  IGV, `taxableBase = precio × cantidad`, `igvAmount = taxableBase × tasa` y
  `lineTotal = taxableBase + igvAmount`. Todo se redondea a 2 decimales por línea.
- `ProductPriceHistory` registra `previousPrice`, `newPrice`, `previousCost`, `newCost`, motivo y
  usuario ante cambios de precio o costo.
- Los documentos futuros (`BillingDocument`, `BillingDocumentItem`) guardan su propio snapshot
  de cliente, emisor y líneas; `DocumentSeries` maneja correlativos por local y tipo de
  comprobante.

## Alternatives Considered

### `Float` o `number` para dinero

- Pros: aritmética directa en JavaScript.
- Cons: errores de redondeo acumulados en pagos parciales, cierres de caja y comprobantes;
  comparaciones de igualdad poco fiables.
- Rechazado: el prompt exige `Decimal` y nunca `Float`.

### Recalcular precios y totales al cobrar en lugar de copiarlos al pedir

- Pros: un solo lugar de cálculo.
- Cons: un cambio de precio o de tasa altera cuentas abiertas y pedidos ya aceptados, y rompe la
  coherencia con el comprobante.
- Rechazado: cada `OrderItem` guarda el snapshot del momento del pedido.

### Precio de venta siempre sin IGV y sumar impuesto al final

- Pros: representación fiscal simple.
- Cons: en Perú el precio de carta suele incluir IGV y el usuario espera pagar el precio
  mostrado.
- Rechazado: se soportan ambos modos con `priceIncludesIgv` por producto.

## Consequences

- Las respuestas de la API y los tests usan cadenas decimales; los frontends convierten solo para
  mostrar, no para calcular totales.
- Cambiar `taxRate` o `salePrice` en un producto no modifica pedidos existentes; los nuevos
  pedidos usan el valor vigente.
- La base está lista para emitir comprobantes electrónicos sin reescribir `OrderItem`; el módulo
  `billing` queda pendiente para después del MVP.
- Cualquier cálculo monetario nuevo debe reutilizar `common/money.ts`; sumar `number` en un
  servicio es una regresión de este ADR.
