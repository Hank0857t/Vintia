# ADR-041: Opciones/adicionales por producto y ruleta promocional por sesión

## Status

Accepted

## Date

2026-12-28

## Context

La carta solo permitía presentaciones con un precio fijo y los productos preparados necesitaban
opciones o adicionales (por ejemplo salsas para alitas) que modificaran el precio final. Además,
se pidió una ruleta promocional configurable que se juega una vez por mesa/sesión, agrega un
premio gratuito a la cuenta y avisa al personal solo cuando hay premio.

## Decision

- Las opciones se modelan con `ProductOptionGroup` y `ProductOption` por producto. Cada grupo
  define `required` y `multiple`; cada opción tiene `priceDelta` (`Decimal`). Al crear el pedido
  el servidor valida la selección, suma los adicionales al precio unitario base y guarda un
  snapshot JSON en `OrderItem.selectedOptions`; el precio final usa la misma afectación
  tributaria y descuento por volumen que el producto.
- La ruleta se configura en `LocalSettings.rouletteEnabled` y `RoulettePrize` (producto,
  presentación opcional, probabilidad con suma máxima 100; el remanente es «Sin premio»). El
  giro se decide en el servidor y se registra en `RouletteSpin` con `sessionId` único, por lo
  que solo existe un giro por sesión.
- Si hay premio se crea un `OrderItem` gratuito (`ACEPTADO`, `GRATUITO`, `stockDeductedAt`,
  movimiento de inventario `VENTA`) en la cuenta abierta del invitado y se encola
  `roulette.spun` en outbox. El listener difunde el resultado a la sala de la sesión y solo
  notifica al personal (WebSocket + Web Push) cuando hay premio. Un giro perdedor no crea línea,
  no afecta stock ni notifica al personal.
- Los endpoints de invitado `GET /api/publico/ruleta` y `POST /api/publico/ruleta/girar` usan
  `GuestAuthGuard`; el POST es idempotente.

## Alternatives Considered

- **Opciones como productos separados:** requiere que el cliente o personal agregue cada salsa
  por separado y no garantiza el precio del combo.
- **Opciones en un campo JSON libre del producto:** sin validación relacional, difícil de
  mantener y sin integridad de catálogo.
- **Ruleta decidida en el navegador:** manipulable por el cliente; imposible de auditar o
  proteger contra giros repetidos sin control de servidor.

## Consequences

- Migración aditiva `20261228000000_product_options_roulette`; los pedidos históricos quedan con
  `selectedOptions` nulo.
- Los grupos/opciones se reemplazan al editar el producto; los pedidos pasados conservan su
  snapshot y no cambian.
- El premio descuenta stock real y aparece como pedido aceptado para que el personal lo prepare
  y entregue; si se anula, la reversa de stock existente lo devuelve.
- La ruleta no muestra premios sin producto activo o sin stock disponible; si no hay premios
  elegibles, no aparece en la carta.
