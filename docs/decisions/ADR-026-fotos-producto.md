# ADR-026: Fotos de producto en almacenamiento local

## Status

Accepted

## Date

2026-12-26

## Context

Los productos de la carta no tenían imagen. El local necesita mostrar una foto del producto en el
panel y en la app del cliente, pero el MVP corre en un solo servidor sin servicio de archivos
externo. El logo del local ya usa un patrón local (`storage/branding/` + URL relativa).

## Decision

- Se agrega `Product.imageUrl String?` (migración `20261226000000_product_image_url`).
- Las fotos se guardan en `apps/api/storage/products/` con nombre
  `<productId>-<hex>.<ext>`; se sirven públicamente en `GET /api/uploads/products/:filename`
  con caché inmutable y validación estricta del nombre.
- `POST /api/productos/:id/imagen` recibe `dataUrl` (PNG/JPG/WebP, máximo 2 MB), valida la
  firma real del archivo y reemplaza la foto anterior eliminando el archivo viejo.
  `DELETE /api/productos/:id/imagen` la quita. Ambos exigen `inventario.productos.editar`,
  `@Idempotent()` y auditoría `product.image_updated` / `product.image_removed`.
- La carta pública expone `imageUrl` y la app del cliente y el panel la muestran con la inicial
  del producto como respaldo si no hay foto o falla la carga.

## Consequences

- El despliegue debe respaldar/persistir `apps/api/storage/products/` junto con
  `storage/branding/`.
- Si en el futuro se usa un CDN/almacenamiento externo, `imageUrl` admite cambiarse a una URL
  absoluta sin cambiar el contrato del frente.
