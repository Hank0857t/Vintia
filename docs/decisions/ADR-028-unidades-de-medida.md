# ADR-028: Catálogo global de unidades de medida

## Status

Accepted

## Date

2026-12-26

## Context

`Product.unit` era texto libre (`UNIDAD`, `BOTELLA`, etc.), sin catálogo ni validación, lo que
generaba abreviaturas inconsistentes en inventario, compras, pedidos y stock. El negocio necesita
un catálogo administrable de unidades con nombre y abreviatura, sin conversiones entre unidades por
ahora.

## Decision

- Se agrega `Unit` (`id`, `name` único, `abbreviation` única, `isActive`, `createdAt`,
  `updatedAt`) y `Product.unitId` obligatorio con FK `ON DELETE RESTRICT` (migración
  `20261226000002_units_catalog`).
- La migración siembra `Unidad (UND)`, `Botella (BOT)`, `Caja (CJA)`, `Vaso (VAS)`, `Porción (POR)`
  y `Kilogramo (KG)`, migra los valores de texto conocidos de `Product.unit` y crea unidades para
  textos desconocidos; luego elimina `Product.unit`.
- **Sin conversiones:** cada producto usa una sola unidad; las cantidades de stock, compras y
  pedidos se expresan en esa unidad. No se modelan factores de conversión.
- La API expone `/api/unidades` (`GET`, `POST`, `PATCH /:id`, `DELETE /:id`) con permisos
  `inventario.unidades.ver` y `inventario.unidades.gestionar`, `@Idempotent()` en escrituras y
  auditoría `unit.created`, `unit.updated`, `unit.deactivated`, `unit.reactivated`. `DELETE`
  desactiva (no borra); `PATCH` permite reactivar.
- Las respuestas de producto conservan `unit` como **abreviatura** (compatibilidad con el frente) y
  agregan `unitId`. `POST/PATCH /api/productos` aceptan `unitId`; si el producto nuevo no lo envía
  se usa la unidad activa `UND` (o la primera activa) y se rechaza una unidad inactiva. No se
  cambia la unidad de un producto existente sin `unitId` explícito.
- En el panel, el catálogo se administra en **Catálogo → Unidades de medida**
  (`/inventario/catalogo/unidades`) y el formulario de Productos usa el selector rápido con botones
  `+` y lápiz (`CatalogQuickSelect`).

## Consequences

- Los reportes, compras, pedidos y stock existentes conservan sus cantidades; solo cambia la
  representación de la unidad a abreviatura.
- Si en el futuro se requiere vender por presentaciones (botella ↔ vaso ↔ caja), hará falta un
  modelo de conversión y ajustar el descuento de stock; hoy no está contemplado.
- Renombrar una abreviatura cambia lo que muestran todos los productos que usan la unidad.
