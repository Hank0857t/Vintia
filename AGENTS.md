# Vintia — contexto persistente para agentes

Lee este archivo al inicio de cada sesión. Es el contrato persistente del proyecto: si algo
aquí contradice una suposición tuya, manda este archivo y los documentos que referencia.

## Lectura obligatoria antes de escribir código

1. `CONSTRAINTS.md` — reglas duras y cómo se verifican. **Lee `CONSTRAINTS.md` antes de
   escribir código. No lo debilites para hacer pasar un cambio.**
2. `docs/estado-proyecto.md` — fase actual, estado verificado, archivos clave y siguiente tarea.
3. `docs/prompt-vintia.md` — especificación funcional completa (fuente de verdad del producto).
4. `docs/permisos.md` — árbol de permisos, correspondencia con endpoints y convenciones de la API.
5. `docs/decisions/` — ADRs con el porqué de las decisiones de arquitectura.
6. `docs/skills-map.md` — qué Skills cargar y cuándo en cada fase/módulo (backend y frontend).
7. `README.md` — puesta en marcha y resumen de lo incluido en cada fase.

## Proyecto

**Vintia** es una aplicación web para gestión de licorerías y venta de consumos (bares y
licorerías con mesas): inventario y compras, caja con apertura/cierre, mesas con pedidos por el
personal y por clientes vía QR, notificaciones en tiempo real al personal en turno, asistencia y
turnos, historial inmutable, dashboard, roles con árbol de permisos y guías paso a paso.

- País: Perú. Moneda: PEN. IGV: 18 % configurable. Zona horaria: `America/Lima`.
- Un solo local en el MVP, pero el modelo está preparado para multi-local desde la Fase 1
  (`Branch`, `branchId` en tablas del local, `StockLevel` por producto+local, `UserBranch`).
- La facturación electrónica **no** está en el MVP; sus bases (enums, series, comprobantes,
  campos fiscales, `check.paid`) ya existen y el módulo `billing` llega después.
- Comentarios de código, mensajes de error y textos de interfaz en español (Perú), claros y
  orientados a la acción.

## Stack y estructura

- Monorepo **pnpm** con TypeScript estricto (`strict: true`, `noUncheckedIndexedAccess`, etc.).
- `apps/api`: NestJS 11 + Prisma 6 + PostgreSQL 16. Módulos en `src/`: `auth`, `users`, `roles`,
  `attendance`, `shifts`, `inventory`, `cash`, `tables`, `orders`, `activity`, `idempotency`.
- `apps/admin`: panel del personal (React + Vite + Tailwind + Radix + TanStack Query +
  Zustand + React Hook Form/Zod; PWA con service worker propio, socket.io-client y Web Audio).
  Hito 1 (Fase 5 reducida) completo, más dashboard, historial, configuración y marca del local;
  pendientes guías del Módulo 12 y pulido UX/PWA.
- `apps/customer`: app del cliente por QR (React + Vite + Tailwind, mobile-first, PWA; Hito 2
  completo). No requiere login del personal y solo consume endpoints públicos `/api/publico/*`
  con JWT temporal de sesión de mesa.
- `packages/shared`: enums, constantes, permisos (`PERMISSIONS`, `PERMISSION_TREE`) y esquemas
  Zod (`schemas.ts`) compartidos por API y frontends. Se consume compilado (`dist/`):
  ejecuta `pnpm --filter @vintia/shared build` después de cambiarlo.

## Comandos

| Comando | Uso |
|---|---|
| `pnpm --filter @vintia/shared build` | Compila `@vintia/shared` (necesario tras cambiar enums/permisos/esquemas) |
| `pnpm typecheck` | Typecheck de todos los paquetes (`tsc --noEmit` + seed) |
| `pnpm check:constraints` | Verifica el piso de `CONSTRAINTS.md` (sin dependencias nuevas) |
| `pnpm check:fast` | `typecheck` + `check:constraints` + `prisma:validate` |
| `pnpm prisma:validate` | Valida `schema.prisma` |
| `pnpm --filter @vintia/api build` | Compila la API (`nest build`) |
| `pnpm dev:api` | API en `http://localhost:3000/api` (watch) |
| `pnpm dev:admin` / `pnpm dev:customer` | Paneles (esqueletos hasta Fases 5 y 7) |
| `pnpm prisma:generate` | Regenera el cliente Prisma |
| `pnpm db:deploy` | Aplica migraciones pendientes (usar esto, no `prisma migrate dev`) |
| `pnpm db:seed` | Compila shared y corre el seed idempotente (local, permisos, Administrador, admin) |
| `pnpm --filter @vintia/api test` | Suites de integración (auditoría + Fase 4). Requiere API levantada y base con seed |

Notas de entorno y pruebas:

- La API lee `.env` de la raíz (`DATABASE_URL`, `JWT_*`, `ATTENDANCE_QR_SECRET`, `CORS_ORIGINS`,
  `PUBLIC_APP_URL`, `TRUST_PROXY`). Nunca commitees `.env` ni secretos.
- `prisma migrate dev` puede reportar drift por el índice funcional `Role_name_lower_key`
  (vive solo en SQL). Usa `pnpm db:deploy` y `pnpm prisma:generate`.
- La suite `test/api.test.ts` consume el límite de 10 logins/min por IP; con la API en
  configuración normal evita ejecutarla dos veces en menos de un minuto. `test/business.test.ts`
  usa un local propio (`Biz Local Test`) y tokens firmados para no gastar logins.
- Las pruebas de integración se ejecutan en secuencia (`--test-concurrency=1`) porque comparten
  la base local; limpian sus fixtures al terminar.

## Convenciones que no se negocian

- **TypeScript estricto sin `any` en producción** (`apps/*/src`, `packages/*/src`): sin `as any`,
  sin `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck` ni comentarios de supresión. Tipos, `unknown`
  con narrowing o genéricos.
- **Validación**: DTOs/query/params con esquemas Zod de `@vintia/shared` + `ZodValidationPipe` en
  los controladores; errores `400` con `details: [{ path, message }]`.
- **Control de acceso**: `JwtAuthGuard` y `PermissionsGuard` globales; `@Public()` solo para
  `health`, `login` y `refresh`; `@RequirePermissions(PERMISSIONS...)` en toda ruta del personal
  (a nivel de método o clase). Roles de sistema (`isSystem`) tienen todos los permisos. La caché
  de permisos en memoria por rol asume una sola instancia de API (TTL 60 s).
- **Transacciones y concurrencia**: operaciones críticas en `$transaction`, con locks asesores o
  `SELECT ... FOR UPDATE` (`apps/api/src/common/prisma-locks.ts`) donde haya concurrencia. El
  servidor es la fuente de verdad de precios, stock, totales y horas.
- **ActivityLog**: tabla solo de inserción, sin FKs; se escribe con
  `ActivityService.record(entry, tx)` dentro de la misma transacción que el cambio (incluye
  auth, roles, usuarios, turnos, asistencia, inventario, caja, mesas y pedidos). Guarda copia del
  nombre del actor y datos clave en `metadata`. Los movimientos `InventoryMovement` y
  `CashMovement` también son inmutables: se corrigen con ajuste/reversa, nunca editando.
  La inmutabilidad de las tres tablas y de `Payment` está reforzada en PostgreSQL con triggers
  `BEFORE UPDATE OR DELETE` (migraciones `20261221000004_db_immutability` y
  `20261221000005_payment_immutable`); los tests de integración solo pausan esos triggers dentro
  de su limpieza de fixtures (`test/immutable-cleanup.ts`).
- **Idempotencia**: `@Idempotent()` + cabecera obligatoria `Idempotency-Key` (8–128 chars) en
  toda escritura del personal (`POST`/`PATCH`/`PUT`/`DELETE`), excepto `login`, `refresh`
  (públicas) y `logout` (sin clave por diseño). Cualquier otra escritura nueva en
  `AuthController` debe llevar `@Idempotent()`. Un replay con la misma clave y solicitud devuelve
  la respuesta guardada; misma clave con otra solicitud responde `409`; un fallo del handler
  libera la reserva. No romper replay/conflicto.
- **Dinero y cantidades**: `Decimal` en Prisma (`@db.Decimal`), nunca `Float`; cálculos con
  `Prisma.Decimal` y helpers de `common/money.ts`. La API expone dinero como texto con 2
  decimales (`"118.00"`), tasas con 2 (`"18.00"`) y stock con 3 (`"10.000"`). `OrderItem` copia
  snapshot de `unitPrice`, `taxRate`, `priceIncludesIgv`, `taxableBase`, `igvAmount`, `lineTotal`.
- **Fechas**: UTC en base de datos; días de negocio `YYYY-MM-DD` en la zona horaria del local;
  `workDate` es día de negocio (los turnos pueden cruzar medianoche).
- **Eventos de dominio**: constantes en `common/events/domain-events.ts`; se emiten después del
  commit. `ActivityLog` no depende de listeners asíncronos.
- **Modelo de datos**: no cambies `schema.prisma` sin preguntar antes al usuario y sin crear la
  migración correspondiente. Cualquier cambio de modelo o de contrato de API se refleja en
  `docs/permisos.md` y en un ADR si es una decisión de arquitectura.
- **Alcance por fases**: trabaja por fases y espera confirmación entre ellas. No adelantes
  funcionalidades de fases posteriores sin pedirlo (dashboard, historial, configuración y guías
  siguen fuera del alcance hasta que el usuario lo confirme).
- **Dependencias**: no añadas dependencias nuevas sin consultarlo antes; evita duplicar
  utilidades ya existentes (`common/money.ts`, `common/prisma-locks.ts`, `common/check-totals.ts`,
  `attendance/time.utils.ts`, `common/events/domain-events.ts`).
- **Pruebas**: las reglas críticas (caja, stock/última unidad, aceptación atómica, idempotencia,
  permisos, reversas) se cubren con `node:test` + `tsx` en `apps/api/test`. No debilites pruebas
  (skip, borrar asserts) para pasar; arregla el código.

## Uso de Skills

Antes de planificar o escribir código en una fase o módulo, consulta `docs/skills-map.md` y carga
con la herramienta `skill` **solo** las Skills indicadas para esa tarea (no todas de golpe).
Checkpoints obligatorios: `test-driven-development` antes de lógica crítica (caja, stock,
aceptación atómica, idempotencia, Guard de permisos); `security-and-hardening` antes de cerrar
cada módulo sensible; `code-review-and-quality` + `pnpm check:fast` + pruebas de integración al
cerrar cada módulo; `doubt-driven-development` para concurrencia/transacciones/reversas;
`deprecation-and-migration` para migraciones con datos o cambios de modelo (con aprobación del
usuario). Las Skills no reemplazan `CONSTRAINTS.md`, los ADRs ni `docs/permisos.md`.

## Estado actual (2026-12-21)

- **Fases 1 a 4 completas** (base/modelo, permisos y seed, backend núcleo, backend de negocio) y
  **endurecimiento de auditoría Ponytail** aplicado (migración `20261220000001_audit_hardening`).
- **Hito 1 (Fase 5 reducida) completado:** panel mínimo usable en `apps/admin` con login, layout,
  menú filtrado por permisos, roles, usuarios, asistencia/turnos, inventario, caja y
  mesas/sesiones/cuentas/pedidos/cobro; sesión persistente en el dispositivo con cierre por
  inactividad a los 3 días (ADR-023) + refresh single-flight e `Idempotency-Key` por escritura.
  Pospuestos: dashboard, historial, configuración, guías avanzadas.
- **Hito 2 (Fases 6 y 7) completado:** gateway WebSocket autenticado con salas,
  `NotificationService` con canales intercambiables (WebSocket + Web Push VAPID), destinatarios
  por turno/permiso/área/mesero, escalamiento (`OrderItem.escalatedAt`), `/avisos` con PWA propia,
  sonido y Wake Lock; app del cliente `apps/customer` con QR + PIN, JWT de invitado, carta,
  carrito, pedidos QR con confirmación `POR_CONFIRMAR`, cancelación con ventana y estados en vivo.
  Decisiones C-04 (opción A) y C-10 (`guestId` en `IdempotencyKey`) aplicadas con migraciones
  `20261221000000_hito2_qr_notificaciones` y `20261221000001_order_escalation`.
- Detalle verificado, archivos clave y pendientes en `docs/estado-proyecto.md`.
- **Fase 8 backend y pantallas completados (2026-12-21):** dashboard agregado en SQL
  (`/api/dashboard/resumen|ventas|productos-top|compras|caja|stock-bajo|tiempos`), historial
  general/propio y exportación CSV segura (`/api/historial*`, con `scope=mine`), pruebas de
  métricas/CSV y aceptación concurrente por última unidad; en el panel, `/dashboard`,
  `/historial` y `/historial/mio` con gráficos CSS, filtros, paginación y descarga CSV. Sin
  cambios de esquema (ADR-012).
- **Configuración local (C-12) completada (2026-12-21):** `GET/PATCH /api/configuracion/local`
  con auditoría, `settings` en `/auth/me`, `LocalSettings.taxRate` como IGV por defecto de
  productos nuevos y pantalla `/configuracion`; `/asistencia/mi` respeta `activeClockMethods`
  (App/QR). ADR-013; sin migraciones.
- **Marca local y carta directa por QR (2026-12-21):** migración `20261221000002_branding_local`
  (`LocalSettings.logoUrl`, `primaryColor`), subida de logo PNG/JPG/WebP, `GET/PATCH
  /api/configuracion/local` y `POST /api/configuracion/local/logo`; `GET /api/auth/me` expone
  `settings.brandName/logoUrl/primaryColor`; `GET /api/publico/mesas/:qrToken/carta` abre la
  carta con la marca del local y el cliente confirma el primer pedido solo con alias + mayoría
  de edad (sin PIN; `pin` opcional en `POST /publico/mesas/:qrToken/unirse`, ADR-015);
  `GET /api/mesas/:id/qr/imagen` devuelve el SVG del QR y el panel imprime una tarjeta A6 con la
  marca del local. Rediseño de `apps/customer` con sistema visual y animaciones propias.
  ADR-014; dependencia aprobada `qrcode` en la API. Logos locales en `apps/api/storage/branding/`
  (ignorado por git).
- **Solicitud de apertura de mesa desde QR + cliente claro (2026-12-21):** migración
  `20261221000003_table_open_requests` (`TableOpenRequest`); en mesa libre el cliente arma el
  carrito y envía una solicitud (`POST /publico/mesas/:qrToken/solicitud-apertura`), el personal
  recibe «Mesa N solicita abrir» (WebSocket/Web Push) y acepta/rechaza en `/mesas`
  (`POST /mesas/:id/solicitudes/:requestId/aceptar|rechazar`, permiso `mesas.sesiones.abrir`);
  al aceptar se abre sesión compartida y el cliente se une y envía su pedido automáticamente.
  `apps/customer` usa paleta clara/cálida con el color del local como acento. ADR-016.
- **Hito 3 — Endurecimiento y despliegue completado (2026-12-21):** migración
  `20261221000004_db_immutability` con triggers de inmutabilidad en `ActivityLog`,
  `InventoryMovement`, `CashMovement` y `Payment` (ADR-017); asistencia MVP sin PIN/geo, cierre de respaldo
  sin turno y permiso `asistencia.qr_pantalla` (ADR-018); reserva blanda de stock
  (`POR_CONFIRMAR`/`PENDIENTE`) y vencimiento automático por local con
  `LocalSettings.pendingOrderTtlMinutes` (ADR-019);
  pagos parciales permiten agregar/anular/mover mientras el total cubra lo pagado (ADR-020);
  prueba e2e API del flujo completo; CI en `.github/workflows/ci.yml`; runbook y plantillas de
  despliegue VPS en `deploy/` (systemd, Caddy, respaldo/restauración y rollback). Suite: 48/48.
  Dashboard rediseñado con gráficos SVG propios y exportación a Excel `.xlsx` (dependencia aprobada
  `exceljs` en la API) + PDF por impresión del navegador.
  Se añadieron: cierre de caja bloqueado con mesas abiertas (ADR-021) y guías paso a paso por ruta
  con `driver.js` y progreso `UserGuideProgress` solo con JWT del personal (ADR-022, EX-02).
  También se rediseñó el panel (`/pedidos`, `/avisos`) y se agregó el toggle sol/luna claro/oscuro
  en el panel y en la app del cliente.
- El repositorio está en la rama `vintia-demo`; los cambios de las Fases 4, endurecimiento,
  Hito 1, Hito 2, Fase 8 y Hito 3 están sin commitear salvo que el usuario indique lo contrario.
- **Ayuda mínima del cliente (2026-12-21):** botón «?» en la carta del cliente con hoja «¿Cómo
  funciona?» (pasos, estados, cancelación, cuentas compartidas/separadas y avisos).
- **Áreas de preparación y áreas de trabajo separadas (2026-12-22):** migraciones
  `20261222000000_dynamic_areas` y `20261222000001_work_areas`. `Area` es el catálogo global de
  **áreas de preparación** (`name` único, `color`, `isActive`; productos, carta, pedidos y avisos)
  y `WorkArea` el de **áreas de trabajo** del personal (`Salón`, `Barra`, `Cocina`, `Caja`; campos
  `workAreaId` en `User`/`WorkShift` migrados por coincidencia de nombre). API `/api/areas` y
  `/api/areas-trabajo` (permisos `inventario.areas.*` y `usuarios.areas_trabajo.*`,
  `@Idempotent`, auditoría `area.*`/`work_area.*`); usuarios, turnos, asistencia y `/auth/me`
  exponen `workArea`; productos y carta exponen `area`. Los avisos coinciden por nombre entre el
  área de preparación del producto y el área de trabajo efectiva (`shift.workArea ?? user.workArea`).
  Panel: Catálogo → Áreas de preparación (`/inventario/catalogo/areas`) y Personal → Áreas de
  trabajo (`/personal/areas-trabajo`), con filtros/selectores actualizados. ADR-024 y ADR-025;
  pruebas de integración de ambos catálogos y de coincidencia de avisos.
- **Siguiente tarea:** fotos de producto (`Product.imageUrl`) si se aprueba, o despliegue real en
  VPS cuando proporcione dominio/accesos; afinar guías del panel con feedback del usuario.
