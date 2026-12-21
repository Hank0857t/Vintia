# ADR-012: Dashboard e historial con agregaciones SQL y definiciones operativas

## Status

Accepted

## Date

2026-12-21

## Context

Faltaba el backend de los Módulos 10 (Historial) y 11 (Dashboard). La revisión Goldfish (C-21)
advirtió que las métricas no tenían definición operativa y que cargar datos en memoria para
agregarlos no escala; C-05/C-07 señalaron la ausencia de `/api/historial*` y de un contrato claro
para los frontends. `ActivityLog.id` es `BigInt` (no serializable directo a JSON) y los reportes
deben filtrar siempre por el local del actor y por días de negocio en su zona horaria.

## Decision

- **Rango de fechas común (`common/date-range.ts`):** `from`/`to` son días de negocio
  `YYYY-MM-DD` en la zona horaria del local; se convierten a `[startUtc, endUtc)` y se rechaza
  un rango mayor a 366 días. Por defecto: dashboard últimos 7 días (hoy incluido), historial
  últimos 30 días.
- **Definiciones operativas del dashboard:**
  - **Venta:** `OrderItem.lineTotal` de ítems `ENTREGADO` asignados por `deliveredAt`.
  - **Ticket promedio:** ventas / cuentas (`checkId`) distintas con ítems entregados en el rango.
  - **Compra:** `Purchase.total` de compras `RECIBIDA` por `receivedAt` (excluye anuladas).
  - **Caja:** `CashMovement` por `createdAt` (ingresos vs egresos) y `Payment` por `method` y
    `createdAt`.
  - **Stock bajo:** `StockLevel.quantity <= minStock` de productos activos del local.
  - **Tiempos:** promedio de `acceptedAt - createdAt`, `deliveredAt - createdAt` y
    `deliveredAt - acceptedAt` (en segundos, redondeados).
- **Endpoints (`dashboard.estadisticas.ver`):** `GET /api/dashboard/resumen`, `/ventas`
  (`groupBy=day|week|month|hour|table`), `/productos-top`, `/compras`
  (`groupBy=day|week|month`), `/caja`, `/stock-bajo`, `/tiempos`.
- **Agregaciones en SQL:** se usan `$queryRaw` con `Prisma.sql` y parámetros enlazados; el único
  fragmento dinámico (`unit` de `date_trunc` y formato de `to_char`) se elige de una lista blanca.
  Las fechas se comparan como `timestamp` UTC (Prisma guarda `timestamp without time zone` en UTC)
  y los buckets se calculan con `(col AT TIME ZONE 'UTC') AT TIME ZONE <zona local>`.
- **Historial (`history`):** `GET /api/historial` (`historial.ver`), `GET /api/historial/mio`
  (`historial.ver_propio`) y `GET /api/historial/exportar` (`historial.exportar`). Filtros: rango,
  `userId`, `actorType`, `action`, `entityType`, `tableId`, `sessionId`, `cashRegisterId`,
  búsqueda y paginación (`totalPages` incluido). Los IDs `BigInt` se exponen como string y las
  fechas como ISO. La exportación restringe a lo propio si el actor tiene `historial.exportar`
  pero no `historial.ver`.
- **CSV:** utilidades comunes en `common/csv.ts` (reutilizadas por asistencia): BOM UTF-8,
  neutralización de fórmulas (`=`, `+`, `-`, `@`), fin de línea `\r\n`, máximo 5000 filas y
  cabecera `X-Export-Truncated: true` cuando se corta.
- **Seguridad y multi-local:** todos los endpoints tienen permiso explícito y filtran por
  `actor.branchId`; los parámetros son validados con Zod; no se cargan relaciones N+1; la
  búsqueda del historial usa `contains` con `mode: 'insensitive'` sobre columnas de texto de
  `ActivityLog`.
- **Sin cambios de esquema en esta fase:** los índices existentes cubren parte de las consultas;
  para volúmenes grandes conviene evaluar en una migración aprobada índices sobre
  `OrderItem(deliveredAt)`, `OrderItem(cancelledAt)`, `OrderItem(createdAt)` y
  `Payment(createdAt)`.

## Alternatives Considered

### Agregar en JavaScript cargando pedidos/movimientos

- Pros: sin SQL crudo.
- Cons: memoria y latencia crecientes, contradice el prompt y C-21. Rechazado.

### Crear vistas materializadas o tabla de métricas diarias

- Pros: lecturas muy rápidas con muchos datos.
- Cons: complejidad de refresco/backfill fuera del alcance del MVP; primero se mide con SQL
  agregado. Se dejará para cuando el volumen lo justifique.

### Devolver el `BigInt` de `ActivityLog.id` directo

- Pros: menos mapeo.
- Cons: `JSON.stringify` falla con `BigInt` y rompe la respuesta HTTP. Se serializa como string.

## Consequences

- `docs/permisos.md` documenta el contrato de dashboard, historial y exportación.
- `apps/api/test/reports.test.ts` cubre métricas, filtros, aislamiento por local, permisos, CSV
  seguro/truncado y la aceptación concurrente por la última unidad de stock.
- El frontend de dashboard/historial (Fase 8 visual y pantallas de Fase 5) queda pendiente; los
  endpoints ya están listos para consumirse.
- Sin migración de índices en este cambio: con muchos pedidos históricos las consultas por
  `deliveredAt`/`cancelledAt` podrían beneficiarse de índices dedicados.
