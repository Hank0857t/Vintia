# ADR-030: Perfil de usuario con foto, edición de catálogo y turnos múltiples

## Status

Accepted

## Date

2026-12-26

## Context

El personal necesitaba editar su propio perfil sin depender de un administrador y contar con una
foto opcional. Además, el catálogo solo permitía editar áreas/unidades, los formularios de turno
aceptaban un solo empleado y usaban los controles nativos del navegador para la hora; el mismo
problema de consistencia existía en los filtros de rango de fechas de varias pantallas.

## Decision

- **Perfil del usuario:** se agrega `User.avatarUrl` (`20261226000004_user_avatar`). La API expone:
  - `PATCH /api/auth/me` (`{ name?, email? }`) idempotente, con unicidad de correo y auditoría
    `user.updated`.
  - `POST /api/auth/me/avatar` (`{ dataUrl }`) y `DELETE /api/auth/me/avatar`, idempotentes,
    auditoría `user.avatar_updated`/`user.avatar_removed`. Las fotos se guardan en
    `apps/api/storage/avatars/` y se sirven en `GET /api/uploads/avatars/:filename` (público,
    nombres aleatorios). Se aceptan PNG, JPG, WebP y GIF de hasta 2 MB; la validación de formatos
    también se amplía para logos y fotos de producto.
  - `MeResponse` y `UserResponse` exponen `avatarUrl`. El panel agrega `/perfil`, accesible a
    cualquier usuario autenticado desde el bloque de usuario del menú lateral/móvil.
- **Catálogo:** las pantallas de Categorías, Marcas y Proveedores habilitan «Editar» usando los
  `PATCH` ya existentes; al editar se pueden limpiar campos opcionales (`description`, datos del
  proveedor) enviando `null`.
- **Turnos con varios empleados:** el formulario de creación acepta varios empleados mediante un
  selector múltiple con búsqueda; al guardar, se crea un turno (o la serie recurrente) por cada
  empleado usando los endpoints existentes con `Idempotency-Key` propia, informando éxitos,
  superposiciones y errores por empleado. La edición de un turno existente sigue siendo individual.
- **Hora y fechas:** se agrega `TimePicker` con el mismo patrón visual de `DatePicker` (Popover
  Radix, sin dependencias nuevas) para Inicio/Fin de turnos. Los pares Desde/Hasta de caja,
  asistencia propia, compras, ajustes e historial usan `DateRangePicker`.

## Consequences

- Los archivos de `storage/avatars/` deben incluirse en respaldo/persistencia junto a
  `storage/branding/` y `storage/products/`.
- Crear turnos para varios empleados no es una transacción única entre empleados: cada empleado
  tiene su propio turno atómico y el panel muestra qué empleados fallaron para reintentar.
- Los GIF se muestran animados en el navegador; no se redimensionan en el servidor (máximo 2 MB).
