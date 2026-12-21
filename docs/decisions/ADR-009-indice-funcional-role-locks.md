# ADR-009: Índice único funcional de nombre de rol y locks asesores de transacción

## Status

Accepted

## Date

2026-12-20

## Context

El endurecimiento de auditoría encontró condiciones de carrera en el backend núcleo:

- El nombre de rol era único solo con la colación por defecto de PostgreSQL (sensible a
  mayúsculas): se podían crear «Cajero» y «cajero» como roles distintos.
- La comprobación de unicidad en la API (`findFirst` y luego `create`) no impedía que dos
  solicitudes simultáneas pasaran ambas.
- Varias operaciones que leían estado y luego escribían (último administrador, turnos y
  asistencias, aceptación de pedidos, cierre de caja, stock, nombres de catálogo) podían
  intercalarse y dejar invariantes rotas.
- Prisma no permite declarar índices funcionales (`lower("name")`) en `schema.prisma`.

## Decision

- Se añadió el índice único funcional `Role_name_lower_key` sobre `lower("name")` en `Role`
  mediante la migración SQL `20261220000001_audit_hardening`:
  `CREATE UNIQUE INDEX "Role_name_lower_key" ON "Role" (lower("name"));`.
  El índice **no** está declarado en `schema.prisma`; está documentado con un comentario en el
  modelo `Role`. Por eso el flujo de migraciones es `pnpm db:deploy` y no `prisma migrate dev`
  (que detectaría drift por el índice funcional). La API también serializa la comprobación de
  nombre con `lockRoleName` por `hashtext(lower(name))` para dar un `409` limpio antes de que la
  base lance la violación de unicidad.
- Se centralizaron los locks de transacción de las Fases 3–4 en
  `apps/api/src/common/prisma-locks.ts`:
  - Locks asesores (`pg_advisory_xact_lock`) con namespaces: turnos por usuario `4102`, turno
    `4103`, nombre de rol `4104`, invariante de administrador `4105`, stock por
    `(branchId, productId)` `4201`, apertura de caja por local `4202`, nombre de catálogo
    `4203`. El lock de asistencia por usuario (`4101`, `lockAttendanceUser`) sigue definido
    localmente en `attendance.service.ts` (pendiente de centralizar; revisión Goldfish 2026-12-20).
  - Bloqueos de fila con `SELECT ... FOR UPDATE`: rol, producto, mesa, sesión, cuenta (`Check`),
    compra y caja abierta del local.
  - Orden estable para evitar interbloqueos: varios usuarios/roles/cuentas/productos se bloquean
    en orden ascendente; en pedidos se bloquea primero la cuenta y luego el stock; en caja la
    cuenta y después la caja abierta.
- Las comprobaciones de duplicados de catálogo (categorías, marcas, proveedores, SKU de producto,
  número de mesa por local) usan lock por nombre/clave y devuelven `409` con mensaje en español.
  Productos traduce además `P2002` (`isPrismaUniqueError`) a `409`; en catálogo y mesas el mapeo de
  `P2002` a `409` está pendiente (una violación fuera del lock subiría como `500`; revisión
  Goldfish 2026-12-20).
- El login (bloqueo por 5 intentos), el último administrador activo y la aceptación de pedidos
  usan el lock/fila correspondiente dentro de una transacción para que la comprobación y la
  escritura sean atómicas.

## Alternatives Considered

### Índice único normal sobre `name` y normalizar el nombre en la aplicación

- Pros: compatible con `schema.prisma` y `prisma migrate dev`.
- Cons: los datos existentes o escrituras fuera de la API podrían quedar con mayúsculas
  distintas; la base no protege la regla.
- Rechazado: el índice funcional protege la invariante en la base y la API normaliza con lock.

### Solo comprobar duplicados en la API sin índice funcional

- Pros: cero cambios SQL.
- Cons: dos solicitudes concurrentes con «Cajero» y «cajero» podrían pasar ambas.
- Rechazado: la base debe ser la red de seguridad.

### Bloquear tablas completas (`LOCK TABLE`) o usar nivel `SERIALIZABLE` global

- Pros: corrección simple.
- Cons: serializa toda la operación del local, reduce concurrencia y complica reintentos por
  errores de serialización.
- Rechazado: locks asesores por recurso y filas específicas son suficientes para los invariantes
  del MVP.

## Consequences

- El índice funcional aparece como diferencia si alguien ejecuta `prisma migrate dev`; la regla
  del proyecto es usar `db:deploy` y no tocar el índice desde `schema.prisma`.
- Los locks asesores requieren que todas las transacciones respeten el mismo orden; cualquier
  operación nueva de stock, caja o pedidos debe reutilizar los helpers existentes y lockear la
  cuenta antes del stock.
- La caché de permisos en memoria y el throttle de QR siguen asumiendo una sola instancia; los
  locks de base de datos sí funcionan con múltiples instancias.
- Las pruebas de integración de concurrencia (aceptación simultánea, última unidad, login
  concurrente) validan estos mecanismos.
