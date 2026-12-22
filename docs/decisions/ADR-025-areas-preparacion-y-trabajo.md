# ADR-025: Separación entre área de preparación y área de trabajo

## Status

Accepted

## Date

2026-12-22

## Context

La primera versión de áreas dinámicas (ADR-024) reutilizó la tabla `Area` para dos conceptos
distintos: el **área de preparación** de un producto (dónde se prepara un pedido: Barra, Cocina,
Parrilla, Postres) y el **área de trabajo** del personal (dónde se desempeña un empleado o turno:
Salón, Barra, Cocina, Caja). Mezclarlos obliga a que un mozo de Salón exista como área de
preparación o a que un producto de Parrilla dependa de un turno de personal en Parrilla.

## Decision

- Se mantiene `Area` exclusivamente como **área de preparación** de productos.
- Se crea `WorkArea` como **área de trabajo** del personal (`name` único, `isActive`, sin color) y
  se asignan `User.workAreaId` y `WorkShift.workAreaId` (opcionales). Los campos de API pasan a
  `workArea` / `workAreaId` en usuarios, turnos, asistencia y `/auth/me`.
- La migración `20261222000001_work_areas` crea `WorkArea`, siembra `Salón`, `Barra`, `Cocina` y
  `Caja`, migra las coincidencias por nombre de `User.areaId`/`WorkShift.areaId` (Barra/Cocina) y
  elimina esas columnas de `Area`.
- Los permisos nuevos son `usuarios.areas_trabajo.ver` y `usuarios.areas_trabajo.gestionar`; el
  catálogo se administra en `/personal/areas-trabajo` (Personal → Áreas de trabajo). Las áreas de
  preparación siguen en `/inventario/catalogo/areas` (Catálogo → Áreas de preparación).
- Las notificaciones de pedidos siguen enrutándose por el área de preparación del producto, pero
  se dirigen al personal en turno cuya área de trabajo efectiva (`shift.workArea ?? user.workArea`)
  coincide **por nombre** (sin distinguir mayúsculas/minúsculas) con el área de preparación. Las
  salas WebSocket usan el área de preparación correspondiente por nombre.
- La carta pública y la app del cliente no cambian: siguen usando el área de preparación.

## Consequences

- Un local puede tener áreas de trabajo (Salón, Caja) sin crear áreas de preparación para ellas,
  y áreas de preparación (Parrilla, Postres) sin personal asignado a ese nombre.
- Los usuarios y turnos existentes con Barra/Cocina se migran automáticamente a las áreas de
  trabajo homónimas; el resto queda sin área de trabajo hasta que se asigne.
- La coincidencia de avisos por nombre es una regla explícita: si se renombra un área de trabajo o
  de preparación, el enrutamiento usa el nombre vigente. Si más adelante se requiere una relación
  configurable entre áreas, se agrega una tabla de equivalencias sin romper este contrato.
