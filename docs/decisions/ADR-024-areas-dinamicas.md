# ADR-024: Áreas de preparación dinámicas

## Status

Accepted

## Date

2026-12-22

## Context

Las áreas de preparación estaban fijas en el enum `PreparationArea` (`BARRA`, `COCINA`) en
`Product`, `User` y `WorkShift`. Un local necesita crear sus propias áreas (por ejemplo Parrilla
o Postres), editarlas y desactivarlas sin tocar el código. El catálogo global existente
(`Category`, `Brand`, `Supplier`) ya resuelve nombres únicos, desactivación lógica y auditoría, y
`Product`/`User` son globales aunque el stock sea por local.

## Decision

- Se crea la tabla `Area` (`id`, `name` único, `color` `#RRGGBB`, `isActive`, timestamps) como
  catálogo global, con permisos `inventario.areas.ver` y `inventario.areas.gestionar`.
- La migración `20261222000000_dynamic_areas` crea `Area`, siembra `Barra` (`#0ea5e9`) y `Cocina`
  (`#f97316`), rellena `areaId` desde las columnas enum y luego elimina las columnas y el enum.
- `Product.areaId` es obligatorio; `User.areaId` y `WorkShift.areaId` son opcionales. Un área
  inactiva no se puede asignar en altas/cambios nuevos por API, pero los registros existentes la
  conservan y siguen operando.
- La API expone `area: { id, name, color }` en productos, carta pública, turnos, asistencia,
  usuario propio y pedidos; usuarios y turnos admiten `area: null`. Las salas WebSocket pasan a
  `branch:{branchId}:area:{areaId}` y los eventos de pedido llevan `area` en lugar de
  `preparationArea`.
- `GET /api/areas` queda disponible para `inventario.areas.ver`, `inventario.productos.ver`,
  `usuarios.ver`, `turnos.gestionar` o `asistencia.verTodos` para alimentar selectores y filtros.
  Las escrituras exigen `inventario.areas.gestionar`, `@Idempotent()` y auditoría `area.*`.
- En el panel se administran en `/inventario/catalogo/areas` (Catálogo → Áreas); en la app del
  cliente los filtros de área se construyen con las áreas presentes en la carta.

## Consequences

- Se pueden crear áreas propias y usarlas en productos, usuarios, turnos, notificaciones, pedidos
  y filtros sin migraciones adicionales.
- El contrato de productos, usuarios, turnos, asistencia, pedidos y carta cambia de
  `preparationArea` a `area`/`areaId`; todo el código y las pruebas se actualizaron juntos.
- Los registros históricos de `ActivityLog` con `preparationArea` siguen siendo legibles; los
  nuevos usan `areaId`/`areaName`.
- Borrar nunca elimina físicamente un área: solo se desactiva para preservar el historial y las
  referencias.
- La separación posterior entre área de preparación (productos) y área de trabajo (personal) se
  registra en ADR-025.
