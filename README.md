# Vintia

Aplicación web para la gestión de licorerías y venta de consumos: inventario, caja, mesas con
pedidos por QR, notificaciones en tiempo real, asistencia, historial y dashboard.

Este repositorio es un **monorepo pnpm** con TypeScript estricto en todo el proyecto.

## Estructura

```
vintia/
├─ apps/
│  ├─ api/          # NestJS + Prisma + PostgreSQL (API y WebSockets)
│  ├─ admin/        # Panel del personal (React + Vite, PWA)
│  └─ customer/     # App del cliente por QR (React + Vite, mobile-first, PWA)
├─ packages/
│  └─ shared/       # Enums, constantes, permisos, tipos y esquemas Zod compartidos
├─ docs/
│  ├─ prompt-vintia.md      # Especificación funcional completa (fuente de verdad del producto)
│  ├─ estado-proyecto.md    # Fase actual, verificación registrada y riesgos abiertos
│  ├─ skills-map.md         # Skills a cargar por fase/módulo (backend y frontend)
│  ├─ permisos.md           # Árbol de permisos, contrato de endpoints y convenciones
│  ├─ decisions/            # ADRs (decisiones de arquitectura con contexto y alternativas)
│  └─ reviews/              # Revisiones de diseño (Goldfish / egm-review)
├─ AGENTS.md                # Contexto persistente para agentes (OpenCode lo carga siempre)
├─ CONSTRAINTS.md           # Reglas duras del proyecto y cómo se verifican
├─ scripts/                 # Verificadores sin dependencias (check-constraints.mjs)
├─ docker-compose.yml
├─ tsconfig.base.json
└─ .env.example
```

## Requisitos

- Node.js 20 o superior
- pnpm 9 o superior (`corepack enable`)
- PostgreSQL 16 o superior instalado y activo (Docker es opcional). Ajusta el puerto en
  `.env` según tu instalación: si conviven varias versiones, cada instancia usa un puerto distinto.

## Puesta en marcha

```bash
# 1. Dependencias
pnpm install

# 2. Variables de entorno
#    Copia .env.example a .env y ajusta los secretos (JWT_ACCESS_SECRET, JWT_REFRESH_SECRET,
#    JWT_GUEST_SECRET y ATTENDANCE_QR_SECRET: mínimo 16 caracteres, largos y aleatorios).
cp .env.example .env

# 3. Crear la base de datos (si no existe) en tu PostgreSQL local.
#    Ajusta usuario/clave en .env (por defecto postgres/postgres).
#    En Windows, psql está en C:\Program Files\PostgreSQL\<versión>\bin
$env:PGPASSWORD="postgres"
psql -h localhost -U postgres -c "CREATE DATABASE vintia ENCODING 'UTF8';"
# Alternativa opcional con Docker: docker compose up -d

# 4. Paquete compartido (tipos y esquemas Zod), cliente Prisma y migraciones
pnpm --filter @vintia/shared build
pnpm prisma:generate
pnpm prisma:validate
pnpm db:deploy

# 5. Datos iniciales (local principal, permisos, rol Administrador y usuario inicial)
#    El correo y la contraseña del administrador salen de SEED_ADMIN_* en .env
pnpm db:seed

# 6. API
pnpm dev:api          # http://localhost:3000/api/health
```

Paneles (Fase 5 y 7):

```bash
pnpm dev:admin        # http://localhost:5173
pnpm dev:customer     # http://localhost:5174
```

## Fase 1 — Base y modelo de datos

Incluido:

- Estructura del monorepo y TypeScript estricto (`strict: true`, sin `any`).
- Esquema Prisma **completo** en `apps/api/prisma/schema.prisma` con todas las entidades del MVP.
- Preparación multi-local desde el inicio: `Branch`, `branchId` en las tablas propias del local,
  catálogo global (`Category`, `Brand`, `Supplier`, `Product`) y stock por local (`StockLevel`).
- `docker-compose.yml` con PostgreSQL 16.
- `.env.example` con base de datos, JWT, VAPID y URLs de las apps.
- Esqueleto ejecutable de la API (`/api/health`) y de los dos frontends.
- Paquete `@vintia/shared` con enums y constantes alineados con Prisma.

### Decisiones del modelo

- **Movimientos inmutables:** `InventoryMovement`, `CashMovement` y `ActivityLog` solo se insertan.
  Las correcciones se hacen con ajustes o reversas.
- **Un pedido, un responsable:** `OrderItem` guarda `acceptedById`, `preparedById`, `deliveredById`,
  `cancelledById` y sus fechas. `stockDeductedAt` permite saber si al anular corresponde reversa.
- **Cuentas separadas de la mesa:** `Check` pertenece a `TableSession` y puede tener `guestId`
  (modo `SPLIT`). Los ítems siempre pertenecen a una cuenta.
- **Stock por local:** `StockLevel(productId, branchId)` reemplaza el saldo dentro de `Product`.
- **Marcas:** `Brand` es un catálogo global reutilizable; `Product.brandId` es opcional para permitir
  productos sin marca.
- **Historial desacoplado:** `ActivityLog` no tiene FKs a propósito, para sobrevivir a cambios o
  bajas de las entidades referenciadas.
- **Extras de soporte:** `RefreshToken` (rotación/revocación de sesiones), `ProductPriceHistory`
  (precio anterior y nuevo) e `IdempotencyKey` (acciones del personal).
- **Fechas:** se guardan en UTC; la visualización y los turnos usan `America/Lima`.
- **Montos:** siempre `Decimal`, nunca `Float`.

## Fase 2 — Árbol de permisos

Incluido:

- Catálogo de permisos en `packages/shared/src/permissions.ts`:
  - `PERMISSIONS`: claves hoja tipadas (`PermissionKey`) agrupadas por módulo.
  - `PERMISSION_TREE`: árbol completo con módulos, submódulos y acciones.
  - Helpers `flattenPermissionTree()`, `PERMISSION_LEAF_KEYS` e `isPermissionKey()`.
- Permisos de **Marcas** (`inventario.marcas.ver`, `inventario.marcas.gestionar`) y **Áreas**
  (`inventario.areas.ver`, `inventario.areas.gestionar`) sumados al árbol.
- Correspondencia permiso ↔ ruta del frontend ↔ endpoint del backend en `docs/permisos.md`.
- Seed idempotente en `apps/api/prisma/seed.ts` (`pnpm db:seed`):
  - Local principal (`Branch`) y `LocalSettings` por defecto (IGV 18%, PEN, `America/Lima`).
  - Todos los nodos de permisos en `Permission` (padres e hijos).
  - Rol de sistema **Administrador** (`isSystem = true`) con todas las hojas en `RolePermission`.
  - Usuario inicial desde `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` y `SEED_ADMIN_NAME`,
    con contraseña hasheada con argon2id y vínculo `UserBranch` al local principal.
- El seed es seguro de re-ejecutar: actualiza permisos y el rol de sistema, y no cambia la
  contraseña de un usuario inicial que ya exista.

## Fase 3 — Backend núcleo

Incluido:

- **Autenticación (`/api/auth`)**: login con correo/contraseña (argon2id), JWT de acceso de
  corta duración (15 min por defecto) y refresh token de 3 días con **rotación y revocación**
  (se guarda su hash SHA-256 en `RefreshToken`). Reutilizar un refresh ya rotado revoca solo su
  cadena descendiente (no las sesiones nuevas e independientes del usuario). `POST /logout`
  revoca el refresh indicado (o todos si no se envía), actualiza `User.tokensValidAfter` e
  invalida de inmediato los access tokens ya emitidos; `GET /me` (perfil, local, rol y
  permisos), bloqueo temporal de 15 min tras 5 intentos fallidos registrado de forma atómica
  y límites de peticiones (login 10/min, refresh 30/min, general 120/min por IP).
- **Control de acceso en el backend**: `JwtAuthGuard` y `PermissionsGuard` globales,
  `@Public()`, `@RequirePermissions(...)` y `@CurrentUser()`. Recarga usuario y rol en cada
  petición y cachea los permisos por rol (caché en memoria por proceso: el diseño asume una
  sola instancia de la API) invalidándola al crear, editar o eliminar roles o cambiar el rol
  de un usuario. Cabecera opcional `X-Branch-Id` (403 si el local no está asignado). `helmet`
  y CORS restringido a `CORS_ORIGINS`; si hay un proxy inverso, `TRUST_PROXY` indica cuántos
  saltos confiar (p. ej. `1`; `true` no se acepta) para que el rate limit y la auditoría usen la
  IP real.
- **Roles, permisos y usuarios**: CRUD de roles con árbol de permisos validado y nombre único
  sin distinguir mayúsculas/minúsculas (índice funcional `Role_name_lower_key`), árbol de
  permisos (`GET /api/permisos`), CRUD de usuarios con locales, rol, área y contraseña,
  desactivación (sin poder autodesactivarse ni cambiarse el rol o dejar el sistema sin
  administradores activos). Anti escalada: un actor no puede asignar el rol de sistema ni un
  rol con permisos que no posee, ni editar/desactivar usuarios con un rol de mayor alcance.
  Cambiar la contraseña o desactivar un usuario invalida sus sesiones (`tokensValidAfter` y
  revocación de refresh tokens).
- **Evento `permissions.updated`** emitido por socket.io en el mismo servidor HTTP al editar
  o eliminar un rol o cambiar el rol de un usuario.
- **Idempotencia**: interceptor global y `@Idempotent()` con cabecera obligatoria
  `Idempotency-Key` en las escrituras del personal. Guarda estado y cuerpo de la respuesta
  24 h: el reintento devuelve la misma respuesta, la misma clave con otro cuerpo responde
  `409` y un fallo libera la reserva.
- **Validación**: `ZodValidationPipe` con los esquemas de `@vintia/shared/src/schemas.ts`;
  los errores responden `400` con `details: [{ path, message }]`.
- **ActivityLog**: se escribe en la misma transacción que el cambio en asistencia,
  autenticación (login, fallos, logout), roles, usuarios y turnos. `ActivityLog` es solo de
  inserción; su consulta y exportación llegan con el módulo de Historial.
- **Turnos (`/api/turnos`)**: CRUD y creación recurrente (`POST /api/turnos/recurrentes`, hasta 180 turnos por vez, omite fechas superpuestas) con validación de empleado activo del local, turnos que
  cruzan medianoche sin solaparse, bloqueo de cambios/eliminación si hay asistencias ligadas.
- **Asistencia (`/api/asistencia`)**: entrada, salida, descanso y vuelta idempotentes;
  `workDate` como día de negocio en la zona horaria del local. Métodos: `APP`, `QR` (código
  rotativo de 6 dígitos derivado con HMAC de `ATTENDANCE_QR_SECRET`, pantalla en
  `GET /api/asistencia/qr`) y `MANUAL` de supervisor con motivo. Cierre automático cada
  minuto de las asistencias abiertas al terminar el turno más la tolerancia, dejándolas en
  `PENDING_REVIEW` con `outMethod = AUTO`. Correcciones con motivo y auditoría, vista
  «quién está de turno», reporte (horas, tardanzas, faltas, pendientes) y exportación CSV.
- **Eventos de dominio** nuevos: `attendance.duty.changed` (al iniciar turno, descanso,
  vuelta, salida y corrección que abre/cierra el turno) y `permissions.updated` (WebSocket).
  El contrato de endpoints y permisos está en `docs/permisos.md`.
- **Fuera de alcance en esta fase:** PIN personal y geolocalización (el esquema aprobado no
  tiene columnas para ellos); no hubo cambios en `schema.prisma`.

### Endurecimiento (auditoría)

La migración `20261220000001_audit_hardening` añade `User.tokensValidAfter` y el índice único
funcional `Role_name_lower_key` sobre `lower("name")` en `Role` (este índice vive solo en el SQL
de la migración porque Prisma no puede declarar índices funcionales en `schema.prisma`).
Además: bloqueo de login atómico, correcciones y cierre de descansos en transacción, reporte
sin faltas futuras ni usuarios inactivos, exportación CSV con neutralización de fórmulas y
cabecera `X-Export-Truncated`, límite de 5 intentos fallidos de QR por usuario cada 10 minutos
(bloqueo de 5 minutos) y pruebas de integración con `node:test`:

```bash
pnpm --filter @vintia/api test   # requiere la API levantada y la base con el seed
```

## Fase 4 — Backend de negocio

Cada módulo nació escribiendo `ActivityLog` dentro de la misma transacción que el cambio y con
idempotencia (`Idempotency-Key`) en todas las escrituras del personal. No hubo cambios en
`schema.prisma` ni migraciones nuevas: las tablas ya existían desde la Fase 1.

- **Inventario (`/api/categorias`, `/api/marcas`, `/api/proveedores`, `/api/areas`, `/api/productos`,
  `/api/compras`, `/api/stock`, `/api/stock/alertas`, `/api/ajustes-stock`)**: catálogo global con
  desactivación lógica y nombres únicos sin distinguir mayúsculas/minúsculas; productos con IGV,
  área de preparación (catálogo dinámico de áreas), stock y stock mínimo por local; compras que suman stock con movimientos
  `COMPRA` y se anulan con `REVERSA` (solo si el stock alcanza); ajustes y mermas con motivo;
  `ProductPriceHistory` ante cambios de precio/costo; alertas `quantity <= minStock`.
- **Caja (`/api/caja/apertura`, `/cierre`, `/actual`, `/movimientos`)**: abrir exige asistencia
  abierta y una sola caja abierta por local (lock asesor); ingresos/egresos inmutables con
  concepto y motivo; el cierre calcula el **efectivo esperado** como
  `inicial + ingresos manuales + cobros EFECTIVO − egresos` (tarjeta/Yape/Plin/otro se reportan
  por separado en `byPaymentMethod`) y registra `esperado`, `contado` y `diferencia`; con la caja
  cerrada no se registran movimientos, pedidos, aceptaciones ni cobros.
- **Mesas, sesiones y cuentas (`/api/mesas`, `/api/sesiones`, `/api/cuentas`)**: mesas con
  `qrToken` aleatorio regenerable (`/m/{qrToken}`), sesión con PIN de 4 dígitos y modo
  `SHARED`/`SPLIT`, cambio de modo mientras no haya cuentas pagadas, división de cuenta,
  movimiento de ítems entre cuentas de la misma sesión y cobro parcial o total con
  `Payment` + `CashMovement` (`INGRESO`) en la caja abierta. La mesa pasa a `OCUPADA` al abrir,
  a `POR_COBRAR` cuando ya no quedan cuentas abiertas y vuelve a `LIBRE` al cerrarse (las
  cuentas abiertas sin consumos se anulan automáticamente).
- **Pedidos (`/api/sesiones/:id/pedidos`, `/api/pedidos/...`)**: registro por el personal con
  snapshot de precio, tasa de IGV y desglose `taxableBase`/`igvAmount`/`lineTotal`; creación y
  aceptación exigen caja abierta (con lock de la caja para serializarse con el cierre); aceptación
  atómica (`UPDATE ... WHERE status = 'PENDIENTE'`) con descuento de stock bajo lock y
  movimiento `VENTA`; liberación con `REVERSA`; preparación (`EN_PREPARACION`), `LISTO`,
  entrega única, reversión de entrega con motivo, reasignación y anulación con motivo y
  `REVERSA` si ya se descontó stock. La última unidad se protege por concurrencia (el segundo
  intento recibe `409` y el ítem sigue pendiente).
- **Eventos de dominio (después del commit)**: `order.item.created`, `order.item.accepted`,
  `order.item.released`, `order.item.reassigned`, `order.item.preparing`, `order.item.ready`,
  `order.item.delivered`, `order.item.delivery_reverted`, `order.item.cancelled`,
  `table.session.opened`, `table.session.closed` y `check.paid`; los consumirán las
  notificaciones/tiempo real (Fase 6) y el módulo de facturación futuro.
- **Pruebas**: `apps/api/test/business.test.ts` cubre inventario, caja, mesas/sesiones, pedidos,
  cuentas y auditoría usando un local propio (`Biz Local Test`) y tokens firmados directamente
  (sin consumir el límite de logins); `test/request-meta.test.ts` cubre la IP de auditoría;
  `test/api.test.ts` cubre el endurecimiento; `test/guest.test.ts` cubre Hito 2, solicitud de
  apertura y C-15; `test/reports.test.ts` cubre dashboard/historial/configuración/marca;
  `test/hito3.test.ts` cubre C-11/C-13/C-16 y `test/e2e.test.ts` el flujo completo.
  `pnpm --filter @vintia/api test` ejecuta las suites (43 pruebas) en secuencia con
  `--test-concurrency=1`; requiere la API levantada y la base con el seed.
- **Pendiente para fases posteriores**: `POST /api/pedidos/:id/confirmar` (confirmación de
  pedidos QR) y los pedidos de invitados llegan con la app del cliente (Fase 7), donde se
  persistirá la confirmación; dashboard, historial, configuración local y notificaciones siguen
  su fase. El contrato actualizado está en `docs/permisos.md`.

## Bases para facturación electrónica y consulta DNI

Se dejaron preparadas antes de la Fase 4 (migración aditiva
`20261220000000_bases_facturacion_electronica`; el MVP sigue sin facturación electrónica):

- **Enums** `DocumentType` (`DNI`, `RUC`, `CE`, `PASAPORTE`), `BillingDocumentType`
  (`BOLETA`, `FACTURA`, `NOTA_CREDITO`, `NOTA_DEBITO`) y `BillingDocumentStatus`
  (`PENDIENTE`, `EN_PROCESO`, `ACEPTADO`, `RECHAZADO`, `ANULADO`), también en `@vintia/shared`.
- **IGV por producto e ítem:** `Product.priceIncludesIgv` (por defecto `true`) y
  `Product.taxRate` (18 % por defecto). `OrderItem` copia al vender `taxRate`,
  `priceIncludesIgv`, `taxableBase`, `igvAmount` y `lineTotal`, de modo que el comprobante
  se calcule con el precio y la tasa de ese momento.
- **Personal con documento:** `User.documentType` y `User.documentNumber` (opcionales, únicos
  por tipo+número). La consulta DNI se conectará con una interfaz `IdentityLookupProvider`
  y reutilizará los datos guardados; nunca bloqueará una venta.
- **Clientes:** `Customer` (documento único, nombre, dirección, correo y teléfono) y
  `Check.customerId?`. Los comensales del QR siguen siendo `Guest` anónimos; el documento
  solo se pide cuando se requiere comprobante.
- **Datos fiscales del emisor:** `LocalSettings.tradeName`, `taxId` (RUC) y `fiscalAddress`.
- **Series por local:** `DocumentSeries` (`branchId`, `documentType`, `serie`, `nextNumber`).
  El seed crea `B001` (boletas) y `F001` (facturas) para el local principal sin reiniciar
  correlativos existentes.
- **Comprobantes:** `BillingDocument` guarda tipo, serie, número, estado, `checkId?`,
  `customerId?`, copia del cliente y del emisor, totales desglosados (`taxableBase`,
  `exemptAmount`, `igvAmount`, `total`), respuesta del proveedor (`provider`, `externalId`,
  `providerResponse`, `pdfUrl`, `xmlUrl`, `cdrCode`, `errorMessage`, `retryCount`) y
  referencia al comprobante original para notas de crédito/débito. Sus líneas viven en
  `BillingDocumentItem` como snapshot inmutable.
- **Pendiente para cuando se implemente `billing`:** interfaces `InvoiceProvider` e
  `IdentityLookupProvider`, módulo `billing`, cola de reintentos (BullMQ/Redis), permisos de
  facturación, pantalla de comprobantes y envío al cliente. El evento `check.paid` ya se emite
  en la Fase 4 al cobrar por completo una cuenta (después de confirmar la transacción) y será
  el punto de entrada del módulo `billing`.

## Siguiente fase

**Hito 1 del panel (Fase 5 reducida) completado:** `apps/admin` ya incluye login, layout responsive,
`ProtectedRoute`, menú filtrado por permisos, roles con árbol, usuarios, asistencia/turnos,
inventario (catálogo, productos, stock/ajustes, compras), caja y mesas/sesiones/cuentas/pedidos/cobro.

**Hito 2 (Fases 6 y 7) completado:** notificaciones en tiempo real por WebSocket autenticado y Web
Push VAPID (destinatarios por turno/permiso/área/mesero, escalamiento, sonido, contador, Wake Lock
y `/avisos` con PWA propia) y app del cliente `apps/customer` con QR + PIN de sesión, JWT temporal
de invitado, carta, carrito, pedidos QR con confirmación `POR_CONFIRMAR`, cancelación con ventana y
estados en vivo. Endpoints públicos bajo `/api/publico/*`; ver `docs/permisos.md` y ADR-010/ADR-011.

**Fase 8 backend completada (2026-12-21):** endpoints de dashboard agregado en SQL
(`/api/dashboard/*`), historial general/propio y exportación CSV segura (`/api/historial*`), con
pruebas de métricas, filtros por local, CSV y aceptación concurrente por la última unidad. Ver
`docs/estado-proyecto.md` y ADR-012.

**Dashboard e historial en el panel (2026-12-21):** `/dashboard`, `/historial` y `/historial/mio`
ya consumen esos endpoints con filtros, gráficos CSS, paginación y exportación CSV.

**Configuración local (C-12, 2026-12-21):** pantalla `/configuracion` y
`GET/PATCH /api/configuracion/local` (negocio, IGV por defecto, pedidos QR, cancelación,
escalamiento, asistencia/QR, guías); `/auth/me` expone `settings` y `/asistencia/mi` respeta los
métodos de marcación activos (App/QR). Ver ADR-013.

**Marca local y carta directa por QR (2026-12-21):** cada local configura nombre comercial, logo
(PNG/JPG/WebP, máx. 2 MB, guardado en `apps/api/storage/branding/`) y color de marca en
`/configuracion`; la app del cliente es white-label y muestra la carta al escanear el QR de la
mesa; al confirmar el primer pedido solo pide alias + mayoría de edad (sin PIN, ADR-015). Cada
mesa tiene su QR SVG en `/mesas/:id` con tarjeta A6 imprimible. Ver ADR-014.

**Solicitud de apertura de mesa (2026-12-21):** en una mesa libre el cliente arma su carrito y
solicita que la abran; el personal recibe «Mesa N solicita abrir» (WebSocket/Web Push) y la
acepta o rechaza con un clic desde `/mesas`; al aceptar se abre una sesión compartida y el
cliente se une y envía el pedido automáticamente. La app del cliente usa tema claro/cálido y el
color del local como acento. Ver ADR-016.

**Hito 3 — Endurecimiento y despliegue (2026-12-21):** triggers de inmutabilidad en BD para
`ActivityLog`, `InventoryMovement`, `CashMovement` y `Payment`
(`20261221000004_db_immutability` y `20261221000005_payment_immutable`), asistencia MVP sin
PIN/geo con cierre de respaldo sin turno y permiso `asistencia.qr_pantalla`, reserva blanda de
stock y vencimiento automático de pedidos activos por local
(`LocalSettings.pendingOrderTtlMinutes`, migración `20261221000006_local_pending_order_ttl`),
pagos parciales que permiten operar mientras el total cubra lo pagado, prueba e2e API del flujo
completo, CI en GitHub Actions y runbook/plantillas de despliegue VPS en `deploy/`. Ver ADR-017
a ADR-020.

**Guías del Módulo 12 y cierre de caja (2026-12-21):** guías paso a paso por ruta con `driver.js`
(auto en la primera visita según permisos/rutas, botón «?» con Centro de ayuda y progreso
`/api/guias/progreso` solo con JWT del personal; ADR-022) y cierre de caja bloqueado mientras haya
mesas abiertas (ADR-021). Ver también `docs/estado-proyecto.md`.

**Áreas de preparación y áreas de trabajo (2026-12-22):** la migración
`20261222000000_dynamic_areas` crea el catálogo global `Area` de **áreas de preparación**
(`name` único, `color`, `isActive`), siembra `Barra` y `Cocina` y migra `Product.areaId` del enum
`PreparationArea`. La migración `20261222000001_work_areas` crea el catálogo separado `WorkArea`
de **áreas de trabajo** del personal (`Salón`, `Barra`, `Cocina`, `Caja`), agrega
`User.workAreaId` y `WorkShift.workAreaId` migrando las coincidencias por nombre y elimina
`User.areaId`/`WorkShift.areaId`. La API expone `/api/areas` y `/api/areas-trabajo` con sus CRUD
protegidos (`inventario.areas.*` y `usuarios.areas_trabajo.*`, `@Idempotent()`, auditoría `area.*`
y `work_area.*`). Productos, pedidos, notificaciones y carta pública usan el área de preparación;
usuarios, turnos, asistencia y `/auth/me` usan `workArea`; los avisos coinciden por nombre entre
área de preparación y área de trabajo efectiva (`shift.workArea ?? user.workArea`). En el panel,
Catálogo → Áreas de preparación (`/inventario/catalogo/areas`) y Personal → Áreas de trabajo
(`/personal/areas-trabajo`). Ver ADR-024, ADR-025 y `docs/permisos.md`.

**Ayuda en la app del cliente (2026-12-21):** botón «?» en la carta con hoja «¿Cómo funciona?»
(pasos para pedir, estados del pedido, cancelación, cuentas compartidas/separadas y avisos).

**Pendiente:** fotos de producto si se confirma y despliegue real en VPS con dominio/accesos.
Configura `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY` en `.env` para Web Push real
(HTTPS + PWA instalada; iOS 16.4+ requiere añadir a pantalla de inicio).
