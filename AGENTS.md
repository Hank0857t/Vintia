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
  (a nivel de método o clase). Roles de sistema (`isSystem`) tienen todos los permisos. La cache de permisos en memoria por rol
  (TTL 60 s) se invalida entre instancias por pub/sub Redis cuando `REDIS_URL` esta configurado;
  sin Redis asume una sola instancia de API.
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
- **Fotos de producto (2026-12-26):** migración `20261226000000_product_image_url`
  (`Product.imageUrl` local en `apps/api/storage/products/`, servido en
  `/api/uploads/products/:filename`). `POST /api/productos/:id/imagen` y
  `DELETE /api/productos/:id/imagen` (`inventario.productos.editar`, `@Idempotent`, auditoría
  `product.image_updated`/`product.image_removed`, PNG/JPG/WebP hasta 5 MB). Panel: subir, cambiar
  y quitar foto con vista previa y miniatura en tarjetas; carta pública y app del cliente exponen
  y muestran `imageUrl` con la inicial como respaldo. ADR-026; prueba de integración en
  `test/business.test.ts`.
- **Afectación tributaria del IGV (2026-12-26):** migración `20261226000001_tax_affectation`
  con enum `TaxAffectation` (`GRAVADO`, `EXONERADO`, `INAFECTO`, `EXPORTACION`, `GRATUITO`) en
  `Product`, `OrderItem` (snapshot) y `LocalSettings`. Productos existentes migrados a
  `EXONERADO` con tasa 0; pedidos históricos conservan `GRAVADO`. Solo `GRAVADO` calcula IGV;
  Exonerado/Inafecto/Exportación usan el precio como final con IGV 0; Gratuito fuerza precio 0.
  Configuración elige la afectación por defecto y Productos la afectación por producto (con
  tasa/precio incluye IGV solo en Gravado). Carta pública expone `taxAffectation`. ADR-027;
  prueba de integración en `test/business.test.ts` (50/50 suite).
- **Unidades de medida (2026-12-26):** migración `20261226000002_units_catalog` con `Unit`
  (`name` único, `abbreviation` única, `isActive`) y `Product.unitId` obligatorio; los textos
  históricos se migraron a `UND`, `BOT`, `CJA`, `VAS`, `POR`, `KG` y se eliminó `Product.unit`.
  Sin conversiones. API `/api/unidades` (`inventario.unidades.ver/gestionar`, `@Idempotent`,
  auditoría `unit.*`); Productos acepta `unitId` y responde `unit` como abreviatura. Panel:
  Catálogo → Unidades de medida (`/inventario/catalogo/unidades`) + `CatalogQuickSelect` en
  Productos. ADR-028; suite **51/51 OK**.
- **Cuentas parciales y mesa abierta (2026-12-26):** migración
  `20261226000003_order_item_split` (`OrderItem.splitFromId`). `POST /api/cuentas/:id/dividir`
  acepta `items: [{ orderItemId, quantity }]`; `POST /api/cuentas/mover-items` ahora recibe
  `items` con cantidades (una parcial reduce la línea origen y crea una hija con `splitFromId`
  conservando snapshot fiscal, estado, fechas y `stockDeductedAt`). Panel: «Dividir cuenta» y
  «Mover ítems» eligen productos y cantidades. Al pagar todas las cuentas la mesa sigue `OCUPADA`
  hasta «Cerrar mesa»; los pedidos nuevos van a la cuenta abierta o crean una nueva
  (`createNewCheck` en `POST /api/sesiones/:id/pedidos`, automático si no hay cuentas abiertas, y
  también para invitados en `SHARED`). ADR-029; suite **52/52 OK**.
- **Perfil, fotos, agenda y catálogos editables (2026-12-26):** migración
  `20261226000004_user_avatar` (`User.avatarUrl`). `PATCH /api/auth/me` (nombre/correo) y
  `POST/DELETE /api/auth/me/avatar` (PNG/JPG/WebP/GIF hasta 5 MB en `storage/avatars/`, servido en
  `/api/uploads/avatars/:filename`), con auditoría `user.updated`, `user.avatar_updated` y
  `user.avatar_removed`; la ruta `/perfil` es accesible desde el bloque de usuario y la lista de
  usuarios muestra la foto. Categorías, marcas y proveedores editables con limpieza de campos
  opcionales.
  Turnos: selección múltiple de empleados (crea un turno/serie por empleado con los endpoints
  existentes) y `TimePicker` (Popover Radix) para Inicio/Fin; `DateRangePicker` aplicado a los
  filtros de rango de caja, asistencia propia, compras, ajustes e historial. Suite **55/55 OK**.
  ADR-030.
- **Rediseño del panel y menú cliente (2026-12-26):** sidebar colapsable persistente, tema coral
  oscuro/claro con Inter, Dashboard en dos columnas con gráficos SVG (área/curvas), calendario de
  rango corregido, `TimePicker`, y mejoras de cabecera del Menú del cliente por mesa. Sin cambios
  de backend; verificado en navegador (pendiente prueba en dispositivo físico).
- **Plantillas de despliegue corregidas:** `deploy/Caddyfile` reenvía `/api` y `/socket.io` del
  panel y la carta a la API local (además de `api.ejemplo.com`) y `deploy/vintia.env.example` usa
  `JWT_REFRESH_EXPIRES_IN=3d`.
- **Presentaciones por producto (2026-12-26):** migracion
  `20261226000005_product_presentations`: `ProductPresentation` (`productId`, `name` unico por
  producto, `factor`, `salePrice`, `isActive`) y snapshot `presentationId`, `presentationName`,
  `factor`, `baseQuantity` en `OrderItem`/`PurchaseItem`. La unidad base es implicita
  (`presentationId=null`, `factor=1`). Stock, reservas, reversas, dividir/mover y compras usan
  `baseQuantity`; pedidos/compras/carta exponen presentaciones; `POST/PATCH/DELETE
  /api/productos/:id/presentaciones[/:presentationId]` con `inventario.productos.editar`,
  `@Idempotent()` y auditoria `product.presentation_*`. Panel: presentaciones en Productos,
  selector de presentacion en pedidos y compras; cliente: selector en la carta con stock/precio.
  Suite **55/55 OK**. ADR-031; pendientes del negocio en `docs/pendientes.md`.
- **Precios local/para llevar y mostrador (2026-12-26):** migracion
  `20261226000006_takeaway_prices` (`Product.takeawayPrice`, `ProductPresentation.takeawayPrice`,
  `OrderItem.saleChannel`, `Table.isVirtual`) y permiso `mostrador.vender`. Pedidos (panel, QR
  y solicitud de apertura) aceptan `saleChannel` por linea y cobran el precio correspondiente;
  la app del cliente y el panel permiten alternar En local / Para llevar cuando hay diferencia.
  `POST/GET /api/mostrador/ventas` registran ventas para llevar con cobro inmediato usando una
  mesa virtual excluida de `/api/mesas` y de la bandeja `/api/pedidos` (si cuentan en dashboard,
  caja, historial y stock). Panel: ruta `/mostrador`. Suite **56/56 OK**. ADR-032.
- **Descuentos manuales (2026-12-26):** migracion `20261226000007_discounts` y permiso
  `descuentos.aplicar`: `OrderItem` guarda descuento de producto (`discountType`,
  `discountValue`, `discountQuantity`, `discountAmount`, `discountReason`) y la parte
  proporcional del descuento de cuenta (`accountDiscountAmount`); `Check` guarda
  `discountType/discountValue/discountAmount/discountReason`. `recalculateCheckTotal` reparte
  el descuento de cuenta entre lineas y recalcula IGV/totales. `POST /api/cuentas/:id/descuentos`
  (permiso `descuentos.aplicar`, `@Idempotent()`, auditoria `check.discount_applied`) rechaza
  totales bajo lo pagado y division/movimiento parcial de lineas con descuento de producto.
  Panel: boton Descuento en la cuenta de mesa y descuentos por producto/cuenta en Mostrador. Suite **59/59 OK**. ADR-033.
- **Mejoras opcionales (2026-12-26):** migracion `20261226000008_optional_improvements`
  (descuento automatico por volumen en `Product`, cantidades decimales en `OrderItem`,
  vuelto en `Payment`) y permiso `mostrador.anular`. `POST /api/mostrador/ventas/:id/anular`
  devuelve stock, marca `ANULADA` y registra egreso en caja; Mostrador permite vuelto,
  anulacion y ticket imprimible de 80 mm; panel y app cliente aceptan cantidades fraccionarias.
  Seed: 101 nodos, 66 hojas. Suite **60/60 OK**. ADR-034.
- **Fiados / deudores MVP (2026-12-27):** migraciones `20261227000000_customer_debts` y
  `20261227000001_customer_debt_annulled` (`Customer.creditLimit/isActive`, `CustomerDebt`,
  `CustomerDebtPayment`) y permisos `fiados.ver`, `fiados.autorizar`, `fiados.cobrar`,
  `fiados.clientes.ver`, `fiados.clientes.gestionar` (seed: 109 nodos, 71 hojas). Fiar
  cuenta de mesa (`POST /api/cuentas/:id/fiar`, libera la mesa y permite crear el cliente con `newCustomer`
  si no existe) o venta de Mostrador
  (`fiado` en `/mostrador/ventas`) sin Payment/CashMovement; abonos en caja
  (`POST /api/fiados/:id/pagos`) con vuelto; limite de credito bajo lock de cliente;
  anulacion de venta fiada sin abonos; panel `/fiados` (menu Deudas) + botones Fiar; auditoria completa.
  Suite **62/62 OK**. ADR-035; pendientes posteriores (Reniec, vencimiento automatico) en
  `docs/pendientes.md`.
- **Devoluciones parciales, conciliacion, permisos demo y volumen por presentacion
  (2026-12-27):** migracion `20261227000002_returns_presentation_discounts`
  (`ProductPresentation.volumeDiscountMinQuantity/Percent`, `Check.refundedAmount` y
  `PaymentRefund`). `POST /api/mostrador/ventas/:id/devolver` (`mostrador.anular`,
  `@Idempotent()`) devuelve productos/cantidades de una venta pagada, restaura stock con
  `REVERSA`, escala importes/IGV, crea `EGRESO` + `PaymentRefund`; la anulacion reembolsa
  solo el saldo pendiente. Caja/dashboard netean `byPaymentMethod` por medio; el efectivo
  esperado solo baja por devoluciones en efectivo. Volumen configurable por presentacion
  (umbral en unidades de presentacion; fallback al producto por unidad base). Seed asigna al
  rol demo `Cajero` `mostrador.vender`, `mostrador.anular` y `descuentos.aplicar`. Panel:
  dialogo Devolver en `/mostrador`, campos de volumen en presentaciones y ticket con
  neto/devuelto. Suite **66/66 OK**. ADR-036.
- **Escalabilidad, outbox, indice de caja y pulido (2026-12-27):** migraciones
  `20261227000003_single_open_cash_register` (indice unico parcial
  `CashRegister_branchId_open_key` para una sola caja `ABIERTA` por local; `open` traduce
  `P2002` a `409`) y `20261227000004_outbox_events` (`OutboxEvent` + `OutboxService`: los
  eventos de dominio se encolan y un poller cada 200 ms los despacha con
  `FOR UPDATE SKIP LOCKED` y reintentos con backoff). `REDIS_URL` opcional activa
  `RedisThrottlerStorage` (rate limit compartido con fallback local), invalidacion de cache de
  permisos por pub/sub, adaptador Socket.IO de Redis, contadores compartidos de PIN/QR y locks
  de cron por minuto (dependencias aprobadas `ioredis` y `@socket.io/redis-adapter`). Carta
  publica y app cliente muestran vista previa del descuento por volumen antes de confirmar.
  Guias nuevas para `/mostrador`, `/fiados` y `/perfil` (26 en total). Login con limite de
  10/min por IP + correo normalizado y `api.test.ts` repetible; integracion en `tsc` via
  `tsconfig.test.json` (+ `test/infra.test.ts`). Suite **69/69 OK**. ADR-037.
- **Imagenes: limite de subida, sharp y recorte (2026-12-27; imagenes hasta 5 MB desde
  2026-12-28):** `main.ts` configura `express.json`/`urlencoded` con limite `8mb` (el limite por
  defecto de 100 KB de Express causaba `413` en fotos reales) y Caddy usa `12MB` en
  panel/carta/API; `dataUrl` admite hasta 7,200,000 caracteres. `sharp` normaliza al
  guardar en `common/image-processor.ts`: producto `800x800` cover centrado, logo contenido
  en `512x512` sin ampliar, avatar `512x512` cover centrado; conserva formato
  PNG/JPG/WebP/GIF, JPEG/WebP calidad 84 y rechaza corruptas con `400`. Panel:
  `ImageCropDialog` con `react-easy-crop` (arrastrar/zoom/recorte cuadrado) en Productos,
  Configuracion (logo) y Perfil. Dependencias aprobadas `sharp` (API) y `react-easy-crop`
  (admin). Suite **69/69 OK**. ADR-038.
- **Outbox transaccional, GIF animado y calidad (2026-12-27):** los flujos criticos
  (pedidos, cuentas/cobros, mesas, asistencia, Mostrador y solicitud de apertura QR)
  encolan eventos dentro de su transaccion con `OutboxService.enqueueInTx`; los permisos
  de roles/usuarios siguen post-commit. El recorte de GIF en el panel envia el GIF
  original + `crop` en pixeles y `sharp` conserva todos los fotogramas. Se agrego ESLint
  10 (`pnpm lint`, `eslint.config.mjs`, paso en CI) y `test:coverage` con cobertura de
  `node:test`. Validado en navegador local el dialogo de recorte de producto y la vista
  previa de volumen en carta/carrito. Diseno de fiados posteriores pendiente de aprobacion
  en `docs/superpowers/specs/2026-12-27-fiados-posteriores-design.md` (no implementado).
  Suite **70/70 OK**.
- **Fiados posteriores (2026-12-27):** migración `20261227000005_fiados_posteriores`
  (enum `DebtReminderKind`, `LocalSettings.debtReminderDaysBefore/debtOverdueGraceDays/blockNewDebtsWhenOverdue`,
  `CustomerDebt.refundedAmount/lastReminderAt/lastReminderKind`, `Check.parentCheckId`).
  `POST /api/clientes/consultar-documento` con adaptador Apisperu (`APISPERU_TOKEN`/`APISPERU_BASE_URL`,
  caché 24 h, fallback manual), `GET /api/fiados?due=por_vencer|vencida` con `urgency`/`daysUntilDue`,
  avisos `customer.debt.reminder` por outbox + notificación (`DebtRemindersService`/scheduler),
  bloqueo opcional de nuevos fiados con deuda vencida, `POST /api/fiados/:id/devoluciones`
  (reembolso FIFO inverso en caja por el mismo medio, límite al saldo fiado),
  `POST /api/cuentas/:id/fiar-repartido` (subcuentas con `parentCheckId`, libera la mesa).
  Panel: filtro/chips de vencimiento, Devolver productos, Consultar DNI/RUC, tarjeta de
  configuración de fiados y `SplitFiadoDialog` (Fiar por comensal). Sin permisos nuevos.
  ADR-039; suite **75/75 OK**.
- **Facturación electrónica y tickets internos (2026-12-27):** migración
  `20261227000006_billing_electronica` (`LocalSettings.ticketPaperWidth/autoPrintTicket`,
  `BillingDocument` cliente nullable + `issuerTradeName`, `BillingDocumentItem.quantity`
  decimal y `taxAffectation`). Módulo `billing` con `ApisperuBillingProvider`
  (`APISPERU_BILLING_TOKEN` o usuario/clave, `POST /invoice/send`, `/invoice/status`,
  `/invoice/pdf`), outbox `billing.document.requested`, correlativo atómico, XML/PDF en
  `storage/billing/`. Cobro de mesa (pago final) y Mostrador aceptan `billing`; ruta
  `/comprobantes` con bandeja **Ventas para SUNAT** por día/semana/mes (fecha de cobro,
  filtro por producto) y **Comprobantes** (detalle, XML/PDF, reintentar/descartar). Ticket
  interno HTML 58/80 mm con autoimpresión y reimpresión; anulaciones/devoluciones con
  comprobante vigente responden `409` hasta implementar notas de crédito. Permisos
  `facturacion.ver/emitir` (seed: 112 nodos, 73 hojas; `Cajero` recibe ambos). ADR-040;
  suite **78/78 OK**.
- **Precio para llevar en comprobantes (2026-12-31):** migración aditiva
  `20261231000000_billing_takeaway_price` (`LocalSettings.useTakeawayPriceForBilling`, default
  `false`). En Configuración → Comprobantes se habilita/inhabilita; si está activo, solo al
  emitir desde la bandeja `/comprobantes/emitir`, `BillingService.createForCheckInTx` calcula
  cada ítem del `BillingDocument` (boleta/factura) con el precio para llevar efectivo
  (producto/presentación + adicionales de opciones) y recalcula base/IGV/total, sin tocar el
  pedido, la cuenta, pagos, caja, ticket interno ni los comprobantes de cobro con `billing`.
  Prueba de integración añadida; suite completa **87/87 OK**. ADR-043.
- **Siguiente tarea:** despliegue real en VPS cuando proporcione dominio/accesos; validar en
  dispositivo físico PWA, Web Push e impresión de tarjeta QR.
