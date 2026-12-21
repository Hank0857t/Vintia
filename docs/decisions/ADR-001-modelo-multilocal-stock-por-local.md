# ADR-001: Modelo multi-local con stock por local desde la Fase 1

## Status

Accepted

## Date

2026-12-20

## Context

El MVP de Vintia opera un solo local, pero el producto se vende como gestión de licorerías y
bares con posibilidad de abrir más locales. El modelo de datos se diseñó completo en la Fase 1
para no tener que reescribir tablas ni endpoints cuando aparezca el segundo local. Las decisiones
clave eran:

- El catálogo (productos, categorías, marcas, proveedores) es compartido entre locales.
- El stock físico, el stock mínimo, las cajas, las mesas, las compras, la asistencia y los
  movimientos pertenecen a un local.
- Un usuario puede trabajar en uno o varios locales.
- El MVP no debe construir selector de local, reportes consolidados ni traslados entre locales.

## Decision

- `Branch` existe desde la Fase 1 con `id`, `name`, `timezone` (`America/Lima`), `currency`
  (`PEN`) e `isActive`. El seed crea un único «Local principal».
- Las tablas propias del local llevan `branchId` obligatorio: `Table`, `TableSession`,
  `CashRegister`, `CashMovement`, `Payment`, `Purchase`, `WorkShift`, `Attendance`,
  `InventoryMovement`, `LocalSettings`, `DocumentSeries`, `BillingDocument`, `ActivityLog`,
  `StockLevel` y `UserBranch`.
- El catálogo (`Product`, `Category`, `Brand`, `Supplier`) es global.
- El stock no vive en `Product`: vive en `StockLevel(productId, branchId, quantity, minStock)`,
  que reemplaza al saldo y al stock mínimo por local. `LocalSettings` es por `branchId`.
- `UserBranch` vincula usuario y local (con `isDefault`); los permisos siguen siendo globales por
  rol en el MVP. `JwtAuthGuard` resuelve `AuthUser.branchId` con la cabecera opcional
  `X-Branch-Id` (si pertenece al usuario) o con el local por defecto.
- Todo servicio y consulta de datos del local usa `actor.branchId` y filtra por `branchId`; ningún
  endpoint asume que existe un único local. Las operaciones de stock toman locks por
  `(branchId, productId)`.

## Alternatives Considered

### Stock y stock mínimo dentro de `Product`

- Pros: consultas más simples para un solo local.
- Cons: el stock es físico por local; con dos locales el mismo producto tendría un saldo único
  incorrecto y habría que introducir `StockLevel`, migrar columnas y reescribir cada consulta y
  transacción de inventario y pedidos.
- Rechazado: el costo de reescribir inventario, compras y pedidos después es mayor que asumir
  `StockLevel` desde el inicio.

### Una base de datos o un esquema por local

- Pros: aislamiento operativo entre locales.
- Cons: el catálogo, proveedores, usuarios y roles son compartidos; multiplica migraciones, seed
  y despliegues, y complica reportes futuros.
- Rechazado: el prompt pide catálogo compartido y un solo sistema multi-local.

## Consequences

- Las consultas de stock, alertas, compras, caja y pedidos hacen join o filtro por `branchId`.
- Los locks de concurrencia de stock combinan local y producto; las ventas de un pedido
  descuentan el `StockLevel` del local de la sesión.
- El seed crea un local y el MVP no muestra selector de local, pero el backend queda listo para
  añadirlo sin cambiar el contrato de datos.
- Las series de comprobantes y los datos fiscales del emisor se crean por local (`DocumentSeries`,
  `LocalSettings.tradeName/taxId/fiscalAddress`).
