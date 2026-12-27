# ADR-031: Presentaciones por producto con factor a unidad base

## Status

Accepted

## Date

2026-12-26

## Context

Vintia manejaba una sola unidad por producto (`Product.unitId`). Vender o comprar
presentaciones como un Six Pack o una Docena obligaba a duplicar productos con stock
independiente o a cargar cantidades en unidad base, perdiendo el precio y la lectura de la
presentacion comprada/vendida. Se necesitaba compartir stock en unidad base y conservar el
precio real por presentacion tanto en compras como en pedidos.

## Decision

- Se agrega el modelo `ProductPresentation` (`productId`, `name` unico por producto,
  `factor` = unidades base que contiene, `salePrice` propio, `isActive`). La presentacion base
  sigue siendo implicita (`factor = 1`, precio del producto, `presentationId = null`).
- `OrderItem` y `PurchaseItem` guardan snapshot de la presentacion: `presentationId`,
  `presentationName`, `factor`, `baseQuantity` (presentaciones x factor) y `quantity` como
  cantidad de presentaciones. El stock, las reservas, las reversas, la division/movimiento de
  pedidos y las compras operan siempre sobre `baseQuantity` en unidad base.
- `POST /api/productos/:id/presentaciones`, `PATCH` y `DELETE` (desactivar) requieren
  `inventario.productos.editar`, `@Idempotent()` y auditan
  `product.presentation_created`, `product.presentation_updated`,
  `product.presentation_deactivated` y `product.presentation_reactivated`.
- `POST /api/sesiones/:id/pedidos`, `POST /api/publico/pedidos` y
  `POST /api/publico/mesas/:qrToken/solicitud-apertura` aceptan `presentationId` opcional por
  linea. Pedidos, compras y la carta publica exponen presentaciones; la carta del cliente y el
  panel permiten elegir la presentacion (o la unidad base).
- `POST /api/compras` acepta `presentationId` opcional: `quantity` y `unitCost` son de la
  presentacion; el stock suma `quantity * factor`. Los movimientos de inventario guardan la
  cantidad en unidad base.
- La migracion `20261226000005_product_presentations` migra los historicos con
  `factor = 1` y `baseQuantity = quantity`.

## Consequences

- El stock sigue siendo unico por producto y local; comprar Six Packs y vender botellas
  comparte saldo.
- Los snapshots de pedidos/compras conservan precio, nombre y factor aunque luego se edite o
  desactive la presentacion.
- `Product` sigue teniendo `unitId` como unidad base; las presentaciones no convierten entre
  unidades distintas, solo agrupan N unidades base del mismo producto.
- Los reportes de productos top usan `ORDER BY/SUM(OrderItem.baseQuantity)` para expresar el
  consumo en unidad base.
