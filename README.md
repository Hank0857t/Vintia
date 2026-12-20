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
│  └─ permisos.md   # Árbol de permisos y correspondencia con rutas y endpoints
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

# 4. Cliente Prisma y migraciones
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
- Permisos de **Marcas** (`inventario.marcas.ver`, `inventario.marcas.gestionar`) sumados al árbol.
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
  corta duración (15 min por defecto) y refresh token de 7 días con **rotación y revocación**
  (se guarda su hash SHA-256 en `RefreshToken`). Reutilizar un refresh ya rotado revoca todas
  las sesiones del usuario. `POST /logout`, `GET /me` (perfil, local, rol y permisos),
  bloqueo temporal de 15 min tras 5 intentos fallidos y límites de peticiones
  (login 10/min, refresh 30/min, general 120/min por IP).
- **Control de acceso en el backend**: `JwtAuthGuard` y `PermissionsGuard` globales,
  `@Public()`, `@RequirePermissions(...)` y `@CurrentUser()`. Recarga usuario y rol en cada
  petición y cachea los permisos por rol invalidando la caché al crear, editar o eliminar
  roles o cambiar el rol de un usuario. Cabecera opcional `X-Branch-Id` (403 si el local no
  está asignado). `helmet` y CORS restringido a `CORS_ORIGINS`.
- **Roles, permisos y usuarios**: CRUD de roles con árbol de permisos validado, árbol de
  permisos (`GET /api/permisos`), CRUD de usuarios con locales, rol, área y contraseña,
  desactivación (sin poder autodesactivarse ni cambiarse el rol o dejar el sistema sin
  administradores activos).
- **Evento `permissions.updated`** emitido por socket.io en el mismo servidor HTTP al editar
  o eliminar un rol o cambiar el rol de un usuario.
- **Idempotencia**: interceptor global y `@Idempotent()` con cabecera obligatoria
  `Idempotency-Key` en las escrituras del personal. Guarda estado y cuerpo de la respuesta
  24 h: el reintento devuelve la misma respuesta, la misma clave con otro cuerpo responde
  `409` y un fallo libera la reserva.
- **Validación**: `ZodValidationPipe` con los esquemas de `@vintia/shared/src/schemas.ts`;
  los errores responden `400` con `details: [{ path, message }]`.
- **ActivityLog**: `ActivityService` y listener de eventos de dominio (login, fallos, logout,
  usuarios, roles, turnos). En asistencia se escribe en la misma transacción que el cambio.
- **Turnos (`/api/turnos`)**: CRUD con validación de empleado activo del local, turnos que
  cruzan medianoche sin solaparse, bloqueo de cambios/eliminación si hay asistencias ligadas.
- **Asistencia (`/api/asistencia`)**: entrada, salida, descanso y vuelta idempotentes;
  `workDate` como día de negocio en la zona horaria del local. Métodos: `APP`, `QR` (código
  rotativo de 6 dígitos derivado con HMAC de `ATTENDANCE_QR_SECRET`, pantalla en
  `GET /api/asistencia/qr`) y `MANUAL` de supervisor con motivo. Cierre automático cada
  minuto de las asistencias abiertas al terminar el turno más la tolerancia, dejándolas en
  `PENDING_REVIEW` con `outMethod = AUTO`. Correcciones con motivo y auditoría, vista
  «quién está de turno», reporte (horas, tardanzas, faltas, pendientes) y exportación CSV.
- **Eventos de dominio** nuevos: `attendance.duty.changed` (al iniciar turno, descanso,
  vuelta y salida) y `permissions.updated` (WebSocket). El contrato de endpoints y permisos
  está en `docs/permisos.md`.
- **Fuera de alcance en esta fase:** PIN personal y geolocalización (el esquema aprobado no
  tiene columnas para ellos); no hubo cambios en `schema.prisma`.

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
  facturación, pantalla de comprobantes y envío al cliente. El evento `check.paid` se
  emitirá en la Fase 4 al cobrar una cuenta, dentro de la misma transacción.

## Siguiente fase

**Fase 4 — Backend de negocio:** inventario, caja, mesas/sesiones/cuentas y pedidos, cada
módulo escribiendo en `ActivityLog` desde su nacimiento.
