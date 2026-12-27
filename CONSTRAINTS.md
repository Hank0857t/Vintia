# Constraints

Last reviewed: 2026-12-21 (Vintia — Hito 3: endurecimiento y despliegue)

Estas son las reglas duras del proyecto. Se aplican a todo cambio, humano o hecho por un agente.
Antes de escribir código lee este archivo y ejecuta la verificación indicada. Si un check falla,
arregla el código; no debilites la regla, no agregues supresiones y no saltés pruebas para pasar.
Una regla o umbral solo cambia en un commit explícito que actualice este archivo y explique el
motivo. Las excepciones van en la tabla `Exceptions` con dueño y fecha de expiración.

## Floor (always enforced, no setup required)

- **Sin `any` en producción** (`apps/*/src`, `packages/*/src`): usa tipos, `unknown` con narrowing
  o genéricos. Prohibido también `as any`. Las suites de integración (`apps/api/test`) no están
  incluidas en `tsc --noEmit` y usan un tipo laxo solo para leer el JSON de respuestas; es deuda
  conocida, no una invitación a introducir `any` en código de producción.
- **Sin comentarios de supresión**: `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`,
  `eslint-disable`, `biome-ignore`, `istanbul ignore`, `nosemgrep`, `gitleaks:allow`,
  `Stryker disable`.
- **Sin trabajo sin terminar en producción**: stubs `throw new Error("Not implemented")`,
  `catch {}` vacíos, `TODO`/`FIXME` donde debería ir la implementación.
- **Sin pruebas saltadas, borradas o con aserciones quitadas** sin motivo en el commit. No usar
  `.skip`/`.todo` para tapar fallos.
- **Sin secretos en el código**: `DATABASE_URL`, `JWT_*`, `ATTENDANCE_QR_SECRET`, claves VAPID y
  similares solo vía `.env` (ignorado por git) o variables de entorno.
- **Ningún endpoint del personal sin `@RequirePermissions`**: toda ruta en
  `apps/api/src/**/*.controller.ts` debe tener `@RequirePermissions(PERMISSIONS...)` a nivel de
  método o clase (o `@RequireAnyPermissions` para bandejas compartidas). Excepciones
  documentadas: `GET /api/health`, `POST /api/auth/login` y `POST /api/auth/refresh`
  (`@Public()`), `POST /api/auth/logout`, `GET /api/auth/me` y el perfil propio
  `PATCH /api/auth/me` + `POST/DELETE /api/auth/me/avatar` (solo requieren JWT del personal, sin permiso específico; EX-03). Los endpoints públicos de la app del cliente (`/api/publico/*`, Fase 7)
  son `@Public()` y usan `GuestAuthGuard` con JWT temporal de sesión de mesa cuando corresponde
  (ver tabla de excepciones). Los controladores usan `PERMISSIONS` de `@vintia/shared`, no claves
  sueltas.
- **Toda escritura del personal es idempotente**: `POST`/`PATCH`/`PUT`/`DELETE` en controladores
  del personal llevan `@Idempotent()` y exigen cabecera `Idempotency-Key`; las únicas excepciones
  son `login`, `refresh` (rutas públicas de `AuthController`) y `logout` (sin clave por diseño;
  cualquier otra escritura en `AuthController` debe llevar `@Idempotent()`). No romper replay ni
  conflicto (`409`) de la misma clave con otra solicitud.
- **Montos y stock siempre `Decimal`**: prohibido `Float` en `schema.prisma`; nada de aritmética
  monetaria con `number` en servicios (usar `Prisma.Decimal` y helpers de
  `apps/api/src/common/money.ts`). En las respuestas el dinero viaja como texto con 2 decimales,
  las tasas con 2 y el stock con 3. El servidor es la fuente de verdad de precios, totales y stock;
  `OrderItem` copia el snapshot fiscal.
- **Auditoría transaccional e inmutabilidad**: las operaciones críticas (auth, roles, usuarios,
  turnos, asistencia, inventario, caja, mesas y pedidos) escriben `ActivityLog` con
  `ActivityService.record(entry, tx)` dentro de la misma transacción que el cambio. `ActivityLog`,
  `InventoryMovement` y `CashMovement` son solo de inserción; se corrigen con movimiento de
  ajuste/reversa, nunca editando. Desde Hito 3 la base de datos lo garantiza con triggers
  `BEFORE UPDATE OR DELETE` (`20261221000004_db_immutability` y `20261221000005_payment_immutable`
  también sobre `Payment`).
- **`CONSTRAINTS.md` no se debilita para hacer pasar un cambio**: no bajar umbrales, no quitar
  reglas del floor, no agregar excepciones sin dueño y fecha, no silenciar checkers. Subir el
  estándar es silencioso; bajarlo debe ser visible en revisión.

## Enforced with numbers

| Dimension | Rule | Checked by | Runs at |
|---|---|---|---|
| Types | Zero TypeScript errors in all workspace packages | `pnpm typecheck` | Every edit / task end |
| Floor & architecture | Zero findings: no suppressions, no `any` in production, no stubs, every staff route with `@RequirePermissions`, every staff write with `@Idempotent`, no `Float` in schema, no skipped tests | `pnpm check:constraints` (`node scripts/check-constraints.mjs`) | Every edit / task end |
| Prisma schema | `prisma validate` passes with zero errors | `pnpm prisma:validate` | Every edit / schema change |
| Build | API compiles with zero errors | `pnpm --filter @vintia/api build` | Task end |
| Integration tests | All tests pass; current baseline is 45 tests (5 unit request-meta/trust-proxy + 11 audit + 8 business + 8 Hito 2/solicitud de apertura/C-15 + 7 Fase 8/configuración/marca/Excel + 5 Hito 3/C-11/C-13/C-16/guías + 1 e2e) and the count must not fall | `pnpm --filter @vintia/api test` | Task end (API running + seeded DB) |

`pnpm check:fast` agrupa `pnpm typecheck`, `pnpm check:constraints` y `pnpm prisma:validate`.
Todos los checks anteriores corren hoy sobre este repositorio. `tsc`, Prisma y las pruebas de
integración contra PostgreSQL son verificaciones externas al criterio del propio agente.

Decisiones de umbral (por qué estos números):

- **Tipos y piso en cada edición**: `tsc` y el script de constraints tardan segundos; el
  estándar del prompt exige `strict: true` y `ActivityLog`/idempotencia/permisos sin excepciones.
- **Pruebas de integración en tarea**: cubren las reglas críticas del negocio real (caja, stock,
  aceptación atómica, reversas, idempotencia, permisos). Requieren API y base local; por eso no
  corren en el loop de edición, sino al cerrar una tarea y antes de commitear.
- **Sin umbral de cobertura todavía**: no hay herramienta de cobertura instalada; fijar un número
  inventado sin medir sería una aspiración. La línea base se mide al instalar cobertura (ver
  «Measured, not yet enforced»).

## Measured, not yet enforced

| Metric | Today | Direction |
|---|---|---|
| Test suite | 45 tests passing (5 unit request-meta/trust-proxy + 11 audit + 8 business + 8 Hito 2/solicitud de apertura/C-15 + 7 Fase 8/configuración/marca/Excel + 5 Hito 3/C-11/C-13/C-16/guías + 1 e2e); tests not in `tsc --noEmit` | Count must not fall; include tests in typecheck |
| Coverage | No coverage tool installed; critical rules covered by integration suite | Measure before setting a threshold (default ≥ 80 % changed lines) |
| Lint | No ESLint/Biome config; `tsc` strict + `check:constraints` are the current gate | Add only with user approval; no new suppression comments |
| CI | Workflow `.github/workflows/ci.yml` (PostgreSQL 16, migraciones, seed, `check:fast`, builds y suite de integración) | Debe quedar verde en cada push/PR |
| Dependency/secret scanners | Not installed in this offline environment | Evaluate `osv-scanner` / `gitleaks` (redacted) when CI exists |
| Frontend accessibility & performance | Panel (Hito 1) y app del cliente (Hito 2) funcionando; sin presupuestos medidos aún | Medir y fijar presupuestos (p. ej. axe serious/critical = 0, LCP ≤ 2.5 s, CLS ≤ 0.1) antes de Fase 8 |

## Exceptions

| ID | Rule | Path | Reason | Owner | Expires |
|----|------|------|--------|-------|---------|
| EX-01 | Sin `@RequirePermissions` (público) | `apps/api/src/public/public.controller.ts` (`/api/publico/*`) | App del cliente por QR sin login del personal; usa `@Public()` + `GuestAuthGuard` y rate limiting | Arquitectura Vintia | 2027-06-30 (revisar en Fase 8) |
| EX-02 | Sin `@RequirePermissions` (solo JWT del personal) | `apps/api/src/guides/guides.controller.ts` (`GET/PUT /api/guias/progreso`) | Cada empleado guarda su propio progreso de guías; el servicio filtra por `actor.id` y la escritura es `@Idempotent()` | Arquitectura Vintia | 2027-06-30 |
| EX-03 | Sin `@RequirePermissions` (solo JWT del personal) | `apps/api/src/auth/auth.controller.ts` (`PATCH /api/auth/me`, `POST/DELETE /api/auth/me/avatar`) | Cualquier usuario autenticado edita su propio nombre/correo y foto; los endpoints operan solo sobre `actor.id`, son `@Idempotent()` y auditan el cambio | Arquitectura Vintia | 2027-06-30 |

## Reglas de negocio que complementan el piso

- **Multi-local**: ninguna consulta ni endpoint asume un local único; usa `actor.branchId`
  (resuelto por `JwtAuthGuard` desde `X-Branch-Id` o el local por defecto del usuario) y filtra
  por `branchId` en tablas propias del local (`StockLevel`, `CashRegister`, `Table`, etc.).
- **Caja**: solo una caja `ABIERTA` por local (lock asesor por local al abrir); abrir exige
  `Attendance` `OPEN` del actor; **el cierre se bloquea con `409` si hay mesas/sesiones abiertas**
  (ADR-021); con caja cerrada no se aceptan movimientos, pedidos, aceptaciones ni cobros; el efectivo esperado del cierre es
  `inicial + ingresos manuales + cobros EFECTIVO − egresos` (los cobros no efectivo se reportan
  por medio en `byPaymentMethod`); el cierre guarda `esperado`, `contado` y
  `diferencia = contado − esperado`.
- **Pedidos**: precio y totales se calculan en el servidor; creación y aceptación exigen caja
  abierta (con lock de la caja); la creación valida stock disponible = físico − reserva blanda de
  pedidos `POR_CONFIRMAR`/`PENDIENTE` bajo lock de stock; los activos vencen según
  `LocalSettings.pendingOrderTtlMinutes` (0 desactiva) y se anulan liberando la reserva; el stock físico se descuenta al
  aceptar (atómico); entrega única; liberar/anular revierten stock con `REVERSA`; un pedido
  entregado no se anula directamente ni se entrega dos veces.
- **Pagos parciales**: en cuentas con pagos se puede agregar, anular o mover ítems mientras el
  nuevo total (de la cuenta de origen al mover) no quede por debajo de lo ya pagado; validado bajo
  lock de cuenta.
- **Asistencia (MVP)**: métodos APP/QR/MANUAL; sin PIN personal ni geolocalización. El cierre
  automático cubre también asistencias sin turno al final del día de negocio + tolerancia; el QR
  del local exige `asistencia.qr_pantalla`.
- **Auditoría de IP**: la IP de `RequestMeta` se toma de `request.ip` (Express aplica
  `TRUST_PROXY`); nunca se lee `X-Forwarded-For` en crudo. `deviceInfo` es el `User-Agent`
  informado por el cliente.
- **Modelo de datos**: no cambiar `schema.prisma` sin preguntar al usuario; migraciones vía SQL y
  `pnpm db:deploy` (`prisma migrate dev` detecta drift por el índice funcional
  `Role_name_lower_key`). El índice funcional no se declara en `schema.prisma`.
- **Alcance de fase**: no adelantar módulos de fases posteriores sin confirmación del usuario.
