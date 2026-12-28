# Estado del proyecto Vintia

Última actualización: 2026-12-27.
Rama de trabajo: `vintia-demo`.

## Fases

| Fase | Estado | Resumen |
|---|---|---|
| Fase 1 — Base y modelo de datos | Completada | Monorepo pnpm + TypeScript estricto, `schema.prisma` completo, multi-local desde el inicio (`Branch`, `StockLevel` por local, `UserBranch`), `docker-compose.yml`, `.env.example`, esqueletos de API y frontends. |
| Fase 2 — Árbol de permisos | Completada | `PERMISSIONS` y `PERMISSION_TREE` en `packages/shared`, correspondencia en `docs/permisos.md`, seed idempotente con rol de sistema `Administrador`, usuario inicial y series `B001`/`F001`. |
| Fase 3 — Backend núcleo | Completada | Auth (JWT corto + refresh rotativo), usuarios, roles/permisos (guard + caché + `permissions.updated`), idempotencia, turnos y asistencia (QR rotativo, cierre automático, reporte y CSV). |
| Endurecimiento de auditoría (Ponytail) | Completada | 15 hallazgos corregidos + migración `20261220000001_audit_hardening` (`User.tokensValidAfter`, índice único funcional `Role_name_lower_key`). Ver README, sección «Endurecimiento (auditoría)». |
| Fase 4 — Backend de negocio | Completada | Inventario (catálogo, productos, compras, stock, ajustes, precio histórico), caja (apertura, movimientos, cierre, cobros), mesas/sesiones/cuentas (QR, PIN, `SHARED`/`SPLIT`, dividir, mover ítems, cobrar) y pedidos (registro, aceptación atómica, preparación, listo, entrega única, reversión, liberar, reasignar, anular y reversas). Todo con `ActivityLog` transaccional e idempotencia. |
| Fase 5 — Frontend del panel | Hito 1 + dashboard/historial/configuración (2026-12-21) | Panel mínimo usable en `apps/admin`: login, layout responsive, `ProtectedRoute`, menú filtrado por permisos, roles con árbol, usuarios, asistencia/turnos, inventario (catálogo, productos, stock/ajustes, compras), caja, mesas/sesiones/cuentas/pedidos/cobro/cierre, dashboard (`/dashboard`), historial general/propio (`/historial`, `/historial/mio`) con exportación CSV y configuración del local (`/configuracion`). Sesión persistente en el dispositivo con cierre por inactividad a los 3 días (ADR-023) + refresh single-flight, `Idempotency-Key` por escritura. Pendientes: guías del Módulo 12 y pulido UX/PWA. |
| Fase 6 — Tiempo real y notificaciones | Completada (Hito 2, 2026-12-21) | `RealtimeGateway` autenticado (personal e invitados) con salas por usuario/local/área/sesión, `NotificationService` con canales intercambiables (WebSocket + Web Push VAPID), reglas de destinatarios por asistencia/permiso/área/mesero, fallback a responsables, escalamiento con `OrderItem.escalatedAt`, bandeja con sonido/contador, `/avisos` con PWA/service worker propio, ayuda iOS y Wake Lock. |
| Fase 7 — App del cliente por QR | Completada + tema claro cálido (2026-12-21) | `apps/customer` mobile-first PWA white-label en paleta clara/cálida: carta directa por QR con logo/nombre/color del local, alias + confirmación 18+ al enviar el primer pedido (sin PIN; ADR-015), solicitud de apertura de mesa libre con aprobación del personal (ADR-016), JWT temporal de invitado invalidado al cerrar la mesa, carta con stock/precio vigente, carrito Zustand, pedidos con confirmación `POR_CONFIRMAR`/`PENDIENTE`, cancelación con ventana, estados en vivo por WebSocket con línea de tiempo, rate limiting público e idempotencia por `guestId`. |
| Fase 8 — Dashboard y cierre | Backend + pantallas completados (2026-12-21) | Backend de dashboard (resumen, ventas por día/semana/mes/hora/mesa, productos top, compras, caja vs pagos, stock bajo, tiempos), historial general/propio y exportación CSV segura con permisos y filtro por local; pruebas de métricas, CSV y aceptación concurrente por última unidad. Pantallas `/dashboard`, `/historial` y `/historial/mio` con filtros, gráficos CSS, paginación y exportación CSV. |
| Hito 3 — Endurecimiento y despliegue | Completado (2026-12-21) | C-11 triggers de inmutabilidad en BD (`20261221000004_db_immutability` + `20261221000005_payment_immutable`); C-13 asistencia MVP sin PIN/geo, cierre de respaldo sin turno y permiso `asistencia.qr_pantalla`; C-15 reserva blanda de stock y vencimiento de pedidos activos por local (`LocalSettings.pendingOrderTtlMinutes`, migración `20261221000006_local_pending_order_ttl`); C-16 pagos parciales (operar si el total cubre lo pagado); cierre de caja bloqueado con mesas abiertas (ADR-021); guías del Módulo 12 con `driver.js` y progreso JWT-only (ADR-022); prueba e2e API del flujo completo; CI en GitHub Actions; runbook y plantillas de despliegue VPS en `deploy/` (systemd, Caddy, respaldo/restauración y rollback). |

## Verificación registrada

- **Áreas de preparación y de trabajo (2026-12-22):** migraciones `20261222000000_dynamic_areas`
  y `20261222000001_work_areas` aplicadas; `pnpm db:seed` con permisos nuevos (`92` nodos, `61`
  hojas); `pnpm check:fast` OK (179 archivos de producción, 128 rutas); builds de API/admin/customer
  OK. API local verificada: `/auth/me`, `/usuarios` y `/turnos` exponen `workArea` (Cajero y turno
  migrados a `Barra`), `/areas` expone `area` con solo `productCount` y `/areas-trabajo` devuelve
  `Salón`, `Barra`, `Cocina`, `Caja` con conteos. Suite de integración **48/48 OK** (incluye CRUD
  de áreas de preparación y de trabajo y avisos por coincidencia de nombre con prioridad del turno).
  Ver ADR-024 y ADR-025.
- **Fotos de producto (2026-12-26):** migración `20261226000000_product_image_url` aplicada;
  `pnpm check:fast` OK (180 archivos de producción, 131 rutas); builds de API/admin/customer OK;
  prueba de integración de subida/reemplazo/eliminación/servido público agregada en
  `test/business.test.ts`. Suite de integración **49/49 OK**. Ver ADR-026.
- **Afectación tributaria del IGV (2026-12-26):** migración `20261226000001_tax_affectation`
  aplicada (productos existentes en `EXONERADO`, tasa 0; pedidos históricos en `GRAVADO`);
  `pnpm check:fast` OK (180 archivos, 131 rutas); builds de API/admin/customer OK; suite de
  integración **50/50 OK** con prueba de cálculo/precio final y gratuitos. Ver ADR-027.
- **Unidades de medida (2026-12-26):** migración `20261226000002_units_catalog` aplicada;
  `pnpm check:fast` OK (182 archivos de producción, 135 rutas); builds de API/admin/customer OK;
  suite de integración **51/51 OK** con prueba CRUD de `/unidades`, validaciones, auditoría y
  asignación/bloqueo de unidad inactiva en producto. Ver ADR-028.
- **Cuentas parciales y mesa abierta (2026-12-26):** migración `20261226000003_order_item_split`
  aplicada; `pnpm check:fast` OK; builds OK; prueba de división parcial (`items` + `splitFromId`),
  movimiento parcial por cantidad, rechazo de excesos y pedidos nuevos tras pagar todas las
  cuentas (cuenta actual o nueva) manteniendo la mesa `OCUPADA`. Ver ADR-029.
- **Perfil, fotos, agenda y catálogos editables (2026-12-26):** migración
  `20261226000004_user_avatar` aplicada; `PATCH /api/auth/me`, `POST/DELETE
  /api/auth/me/avatar` y `/api/uploads/avatars/:filename` con PNG/JPG/WebP/GIF; `/perfil` en el
  panel; Categorías/Marcas/Proveedores editables; Turnos con múltiples empleados y `TimePicker`;
  `DateRangePicker` en filtros de caja/asistencia/compras/ajustes/historial. Suite de integración
  **54/54 OK** con pruebas de perfil (nombre/correo, foto GIF, eliminación y auditoría) y edición
  de catálogos. Ver ADR-030 y ADR-029.
- **Actualización posterior de diseño (2026-12-26):** rediseño del panel con sidebar colapsable,
  tema oscuro/claro coral, Dashboard en dos columnas, calendario de rango y ajustes visuales en
  Menú del cliente por mesa; sin cambios de backend. Ver `docs/estado-proyecto.md`.
- **Presentaciones por producto (2026-12-26):** migracion
  `20261226000005_product_presentations` aplicada; `ProductPresentation` y snapshot en
  `OrderItem`/`PurchaseItem` (`presentationId`, `presentationName`, `factor`, `baseQuantity`).
  Compras suman stock y pedidos descuentan stock por `baseQuantity`; dividir/mover conservan
  factor y presentacion; carta publica y panel exponen presentaciones; presentaciones inactivas
  se rechazan. Suite **55/55 OK** (prueba de compra 4 Six Pack = 24 botellas, pedido 2 Six Pack =
  12 botellas, division parcial, bloqueo de inactiva y auditoria). Ver ADR-031 y
  `docs/permisos.md`; pendientes del negocio en `docs/pendientes.md`.
- **Pendientes del negocio (evaluados, sin implementar):** fiados/deudores + DNI/RUC/contacto,
  comprobantes electronicos impresos en caja y pagos con tarjeta/Yape/Plin. Ver `docs/pendientes.md`.
- **Precios local/para llevar y venta de mostrador (2026-12-26):** migracion
  `20261226000006_takeaway_prices` aplicada; nueva hoja `mostrador.vender` (seed: 98 nodos,
  64 hojas). `Product`/`ProductPresentation.takeawayPrice`, `OrderItem.saleChannel` y
  `Table.isVirtual`; carta publica con ambos precios; app cliente y panel eligen canal por
  linea; `/mostrador` vende para llevar con cobro inmediato (stock, pago, caja, auditoria).
  Suite **56/56 OK** con prueba de compra/venta con precio para llevar, venta de mostrador,
  descuento de stock, pago, auditoria y pedido local/para llevar en mesa. Ver ADR-032.
- **Descuentos manuales (2026-12-26):** migracion `20261226000007_discounts` aplicada;
  nueva hoja `descuentos.aplicar` (seed: 100 nodos, 65 hojas). Descuento por producto y
  cantidad, descuento por cuenta repartido proporcionalmente, recalculo de IGV/totales,
  validacion contra pagos existentes y auditoria `check.discount_applied`. Suite **58/58 OK**
  con prueba de porcentaje/fijo por linea y por cuenta, IGV resultante, cobro con descuento,
  permisos y rechazo tras pago; tambien descuentos en venta de mostrador. Suite **59/59 OK**.
  Ver ADR-033.
- **Mejoras opcionales (2026-12-26):** migracion `20261226000008_optional_improvements`
  (`Product.volumeDiscountMinQuantity/Percent`, `OrderItem.quantity` y `discountQuantity` a
  `DECIMAL(14,3)`, `Payment.cashReceived/changeAmount`) y nueva hoja `mostrador.anular`
  (seed: 101 nodos, 66 hojas). Descuento automatico por volumen en pedidos/panel/QR/Mostrador,
  cantidades fraccionarias en pedidos/division/descuentos, vuelto en efectivo en mesa y
  Mostrador, anulacion de venta de Mostrador con reverso de stock y egreso de caja, e
  impresion de ticket 80 mm desde `/mostrador`. Suite **60/60 OK**. Ver ADR-034.
- **Fiados / deudores MVP (2026-12-27):** migraciones `20261227000000_customer_debts` y
  `20261227000001_customer_debt_annulled`. `Customer.creditLimit/isActive`,
  `CustomerDebt`, `CustomerDebtPayment` y hojas `fiados.ver`, `fiados.autorizar`,
  `fiados.cobrar`, `fiados.clientes.ver`, `fiados.clientes.gestionar` (seed: 109 nodos, 71
  hojas). Clientes con DNI/RUC/contacto/limite; fiar cuenta de mesa o venta de Mostrador sin
  Payment/CashMovement; abonos parciales/totales en caja con vuelto; limite de credito bajo
  lock de cliente; anulacion de venta fiada sin abonos; `POST /api/cuentas/:id/fiar` acepta
  `newCustomer` para crear/reutilizar cliente en linea; ruta `/fiados` (menu **Deudas**) y botones Fiar en
  `/mostrador` y `/mesas/:id`. Suite **62/62 OK**. Ver ADR-035.
- **Devoluciones parciales, conciliacion, permisos demo y volumen por presentacion
  (2026-12-27):** migracion `20261227000002_returns_presentation_discounts`
  (`ProductPresentation.volumeDiscountMinQuantity/Percent`, `Check.refundedAmount`,
  `PaymentRefund`). `POST /api/mostrador/ventas/:id/devolver` devuelve productos/cantidades
  de una venta pagada, restaura stock con `REVERSA`, escala importes/IGV de las lineas
  restantes y crea `CashMovement` `EGRESO` + `PaymentRefund`. La anulacion reembolsa solo
  el saldo pendiente. Caja y dashboard netean `byPaymentMethod` por metodo; el efectivo
  esperado solo baja por devoluciones de pagos en efectivo. El volumen propio de una
  presentacion se evalua en unidades de presentacion y, si no esta configurado, cae al
  descuento del producto por unidades base. Seed asigna al rol demo `Cajero`
  `mostrador.vender`, `mostrador.anular` y `descuentos.aplicar`. Panel: dialogo
  **Devolver** en `/mostrador`, campos de volumen en presentaciones y ticket con neto
  devuelto. Suite **66/66 OK**. Ver ADR-036.
- **Escalabilidad multi-instancia, outbox, indice de caja y pulido (2026-12-27):**
  migraciones `20261227000003_single_open_cash_register` (indice unico parcial
  `CashRegister_branchId_open_key` para una sola caja `ABIERTA` por local) y
  `20261227000004_outbox_events` (`OutboxEvent` + `OutboxService` con poller cada 200 ms y
  reintentos con backoff). `REDIS_URL` opcional activa rate limit compartido
  (`RedisThrottlerStorage` con fallback local), invalidacion de cache de permisos por pub/sub,
  adaptador Socket.IO de Redis, contadores compartidos de PIN/QR y locks de cron por minuto.
  Dependencias aprobadas `ioredis` y `@socket.io/redis-adapter`. Carta publica y app cliente
  muestran vista previa del descuento por volumen (aviso, precio con descuento y total del
  carrito). Guias nuevas para `/mostrador`, `/fiados` y `/perfil` (26 guias). Login limita por
  10/min por IP manteniendo el limite general de 1200/min por IP y
  `api.test.ts` se puede repetir sin esperar; los tests de integracion entran en
  `tsc` via `tsconfig.test.json` (+ `test/infra.test.ts`). Suite **69/69 OK**. Ver ADR-037.
- **Imagenes: limite de subida, sharp y recorte en el panel (2026-12-27):** `main.ts` usa
  `express.json`/`urlencoded` con limite `8mb` (antes 100 KB de Express causaba `413`) y
  `deploy/Caddyfile` permite `12MB` en los tres dominios; el limite por imagen se amplio a
  5 MB el 2026-12-28 (`dataUrl` hasta 7,200,000 caracteres). `sharp` normaliza y recorta al guardar
  (producto `800x800`, logo contenido en `512x512`, avatar `512x512`, misma extension y calidad
  JPEG/WebP 84, sin ampliar imagenes pequenas; corrupta -> `400`). Panel: `ImageCropDialog` con
  `react-easy-crop` (arrastrar/zoom/recorte cuadrado) en producto, logo y perfil. Suite
  **69/69 OK**. Ver ADR-038.
- **Outbox transaccional, GIF animado, lint/cobertura y validacion (2026-12-27):** los
  flujos criticos (pedidos, cuentas, mesas, asistencia, Mostrador y apertura QR) encolan
  eventos con `OutboxService.enqueueInTx` dentro de su transaccion; roles/usuarios siguen
  post-commit. El recorte de GIF en el panel envia el GIF original + coordenadas de recorte
  y `sharp` conserva todos los fotogramas. Se agrego ESLint 10 (flat config en
  `eslint.config.mjs`, script `pnpm lint` y paso en CI) y
  `pnpm --filter @vintia/api test:coverage` con cobertura integrada de `node:test`.
  Validacion en navegador local: dialogo de recorte de producto (zoom, preview 800x800) y
  vista previa de volumen en carta/carrito del cliente (aviso Desde 3 UND: -10%, precio
  con descuento y total S/ 27.00 por 3 unidades). Suite **70/70 OK**; cobertura global
  inicial 63.89% lineas / 72.01% ramas (el backend se prueba por API, no en proceso).
- **Fiados posteriores (2026-12-27, ADR-039):** migracion
  `20261227000005_fiados_posteriores` (enum `DebtReminderKind`,
  `LocalSettings.debtReminderDaysBefore/debtOverdueGraceDays/blockNewDebtsWhenOverdue`,
  `CustomerDebt.refundedAmount/lastReminderAt/lastReminderKind`, `Check.parentCheckId`).
  `POST /api/clientes/consultar-documento` con adaptador Apisperu (`APISPERU_TOKEN`,
  `APISPERU_BASE_URL`, timeout 8 s, cache 24 h por local, fallback manual),
  `GET /api/fiados?due=por_vencer|vencida` con `urgency`/`daysUntilDue`, avisos
  `customer.debt.reminder` unicos por fase via outbox + notificacion a `fiados.ver`
  (`DebtRemindersService`/scheduler horario), bloqueo opcional `409` de nuevos fiados con
  deuda vencida, `POST /api/fiados/:id/devoluciones` (devolucion parcial con limite al
  saldo fiado, reembolso del excedente en caja por el mismo medio FIFO inverso), y
  `POST /api/cuentas/:id/fiar-repartido` (subcuentas fiadas por comensal con
  `parentCheckId`, reparto exacto, cierre y liberacion de mesa). Panel: filtro/chips de
  vencimiento, **Devolver productos**, **Consultar DNI/RUC**, tarjeta de configuracion de
  fiados y `SplitFiadoDialog` (**Fiar por comensal**). Sin permisos nuevos. Suite
  **75/75 OK**.
- **Facturación electrónica y tickets internos (2026-12-27, ADR-040):** migración
  `20261227000006_billing_electronica`; módulo `billing` con adaptador Apisperu
  (`POST /invoice/send`, `/invoice/status`, `/invoice/pdf`), boleta consumidor final,
  factura con RUC, correlativo atómico, outbox `billing.document.requested`, XML/PDF en
  `storage/billing/`; `billing` opcional en cobro de mesa (pago final) y Mostrador; ruta
  `/comprobantes` (bandeja **Ventas para SUNAT** por día/semana/mes filtrada por fecha de
  cobro y producto; **Comprobantes** con XML/PDF, reintentar y descartar); ticket interno
  HTML 58/80 mm con autoimpresión y reimpresión; bloqueo `409` de anulaciones/devoluciones
  con comprobante vigente; permisos `facturacion.ver/emitir`. Suite **78/78 OK**.
- **Auditoria Ponytail aplicada (2026-12-27):** login 10/min solo por IP; throttle global
  1200/min por IP (solicitud de apertura y union QR 120/min); locks `Check` al emitir
  comprobantes y recuperacion de `EN_PROCESO` vencido, `GRATUITO` mapeado a `tipAfeIgv=21` y
  `listSales` pagina tras consultar solo columnas necesarias; devolucion de fiado compatible
  con `netTotal`/anulacion de Mostrador; `rejectOpenRequest` bloquea la mesa y cancelacion de
  invitado valida cambio de cuenta; outbox de escalamiento y errores de notificacion
  propagados; limpieza horaria de `IdempotencyKey`/`RefreshToken`; `unit` retirado de los
  esquemas de producto; poda de fallos de PIN; `topProducts` sin `float8`; 4 dependencias
  admin sin uso eliminadas. `pnpm check:fast`, `pnpm lint` y suite **78/78 OK**.
- **Carta: opciones/adicionales y ruleta por sesión (2026-12-28, ADR-041):** migración
  `20261228000000_product_options_roulette` (`ProductOptionGroup`, `ProductOption`,
  `OrderItem.selectedOptions`, `LocalSettings.rouletteEnabled`, `RoulettePrize`,
  `RouletteSpin`). Productos permite opciones/adicionales con precio delta y la carta del cliente
  las elige en una hoja; el servidor valida obligatorios/múltiples y suma al precio final en
  pedidos QR, panel, solicitud de apertura y Mostrador. Configuración incluye pestaña **Ruleta**
  con probabilidades y premios; el giro es único por sesión, el premio se crea como línea
  gratuita con stock descontado y notifica al personal solo si gana. Etiquetas de la carta:
  «Precio local» y «Precio para llevar». Suite de integración ampliada con opciones y ruleta.
- **Marca del local en el login e imagen de portada (2026-12-28, ADR-042):** migración
  `20261228000001_login_branding` (`LocalSettings.loginImageUrl`). `GET /api/publico/marca`
  expone la marca pública (nombre, logo, color e imagen del login) sin sesión;
  `POST /api/configuracion/local/login-image` (idempotente, `configuracion.local.editar`) sube
  la imagen del panel izquierdo del login. El login usa el logo y nombre configurados en el
  panel derecho, la ilustración izquierda y el título/favicon de la pestaña; Configuración →
  Marca permite subir, cambiar y quitar la imagen del login, con recorte cuadrado y zoom
  (`ImageCropDialog`, archivo original + `crop` al servidor para conservar la calidad). La carta del cliente ya refleja el
  logo y nombre configurados (encabezado, título e ícono de pestaña). Prueba de integración en
  `test/reports.test.ts`.
- `pnpm typecheck` (todos los paquetes): OK.
- `pnpm check:fast`: OK (typecheck + constraints + prisma validate).
- `pnpm --filter @vintia/api build`, `pnpm --filter @vintia/admin build` y
  `pnpm --filter @vintia/customer build`: OK (2026-12-21).
- `pnpm --filter @vintia/api test`: **70/70 pruebas OK** (5 unitarias de `request-meta`/`trust-proxy`
  + 4 de infraestructura (outbox, indice de caja, Redis apagado y recorte de GIF animado) en `test/infra.test.ts`
  + 11 de auditoria en `test/api.test.ts` + 28 de Fase 4/areas/fotos/IGV/unidades/cuentas
  parciales/perfil/catalogos/presentaciones/mostrador/descuentos/mejoras opcionales/fiados/
  devoluciones/volumen por presentacion/rol Cajero en
  `test/business.test.ts` + 9 del Hito 2, solicitud de apertura, C-15 y avisos por area en
  `test/guest.test.ts` + 7 de Fase 8/configuracion/marca/exportacion Excel en `test/reports.test.ts`
  + 5 del Hito 3 y guias en `test/hito3.test.ts` + 1 e2e del flujo completo en
  `test/e2e.test.ts`), ejecutadas con `--test-concurrency=1` contra la API levantada y
  base con seed (2026-12-27).
- Solicitud de apertura y cliente claro verificados en navegador (2026-12-21): mesa libre → armar
  carrito → solicitud con alias/18+ → tarjeta «Esperando que abran tu mesa»; en `/mesas` la mesa
  aparece como `Solicita abrir` y el diálogo permite **Aceptar y abrir** / **Rechazar**; al aceptar,
  el cliente se une automáticamente. Si `blockQrOrdersWithoutStaff=true` y no hay personal en
  turno, el pedido automático se conserva en el carrito con el aviso correspondiente.
- Marca local y carta directa verificadas en navegador (2026-12-21): `/configuracion` muestra
  la tarjeta de marca (logo, color y botón de ejemplo); `/m/:qrToken` abre la carta sin pedir
  PIN con la identidad del local; al agregar y enviar el primer pedido pide solo alias y
  confirmación de mayoría de edad (sin PIN), crea el pedido `POR_CONFIRMAR` y muestra
  "Mis pedidos" con línea de tiempo; `/mesas/:id`
  muestra el QR SVG por mesa y el botón «Imprimir tarjeta». La subida de logo y la tarjeta
  imprimible se cubren por integración y código; falta probar el diálogo de impresión en un
  dispositivo físico.
- Hito 2 verificado en navegador (2026-12-21): admin abre mesa y queda en `/pedidos`; cliente en
  `apps/customer` ingresa con QR + PIN + edad, ve la carta, agrega producto, envía pedido
  `POR_CONFIRMAR`; admin recibe el contador y confirma (llega toast «Nuevo pedido» por WebSocket);
  al aceptar, el cliente ve «Aceptado» en vivo y desaparece la opción de cancelar. También se
  verificó `/avisos` con estado de Web Push configurado (claves VAPID locales), sonido y Wake Lock.
- Configuración local verificada (2026-12-21): `GET/PATCH /api/configuracion/local` con permisos,
  validación Zod, auditoría `config.local.updated`, `settings` en `/auth/me` y creación de
  producto sin `taxRate` usando el IGV del local (test de integración); `/configuracion` probada en
  navegador guardando cambios y `/asistencia/mi` usa `activeClockMethods` para mostrar App/QR.
- Dashboard e historial verificados en navegador (2026-12-21): `/dashboard` muestra KPIs,
  ventas por periodo, productos top, compras, caja, stock bajo y tiempos con los datos demo;
  `/historial` filtra por acción y `/historial/mio` muestra solo las acciones propias; el cambio
  entre ambas pantallas reinicia los filtros. La exportación CSV se cubre por integración
  (permisos, `scope=mine`, neutralización de fórmulas y truncado a 5000 filas).
- Hito 1 verificado en navegador (2026-12-21): login, marcación de asistencia, apertura de caja,
  movimiento manual, catálogo, producto con stock inicial, mesa + sesión + pedido + aceptación +
  preparación + listo + entrega, división de cuenta, movimiento de ítems, cobro en efectivo,
  cierre de mesa, compra a proveedor, ajuste de stock, rol, usuario, turno, QR de asistencia,
  cierre de caja con diferencia 0 y logout. La base local conserva los datos de demo generados
  (producto Pilsen 355ml, mesa 1, compra F001-0001, rol Cajero, usuario Cajero Uno y turno).
- Correcciones críticas del informe Goldfish aplicadas el 2026-12-20: C-01 (IP de auditoría desde
  `request.ip`, no `X-Forwarded-For`; `TRUST_PROXY` solo acepta entero de saltos o vacío/false/0,
  rechaza `true`/valores arbitrarios), C-02 (creación y aceptación de pedidos exigen caja abierta
  con lock de la caja; prueba concurrente aceptar vs cerrar caja) y C-03 (efectivo esperado de
  caja = inicial + ingresos manuales + cobros `EFECTIVO` − egresos; cobros no efectivo por método
  en `byPaymentMethod`).
- Revisión adversaria (`doubt-driven-development`) posterior a las correcciones: se corrigió la
  carrera entre `moveItems` y las transiciones de pedidos (si el pedido cambió de cuenta se
  responde `409` en lugar de operar con el lock equivocado), la lectura consistente de
  `GET /api/caja/actual` (`RepeatableRead`), la carrera `split` vs creación sin `checkId` (lock de
  sesión en `split`), y la limpieza de tests de negocio quedó acotada a su local/usuarios de
  prueba.
- Base local: los tests de integración limpian sus propios locales/usuarios de prueba; el local
  principal conserva datos demo generados por las verificaciones manuales en navegador (producto
  Pilsen 355ml, mesa 1 con sesión de cliente, compra F001-0001, rol Cajero, usuario Cajero Uno,
  turno y registros de `ActivityLog`). El seed no inserta `ActivityLog`.
- API de desarrollo: `http://localhost:3000/api` (si el entorno se reinicia, arrancarla con
  `pnpm dev:api`).

## Archivos clave de solicitud de apertura (ADR-016)

- `apps/api/prisma/migrations/20261221000003_table_open_requests/` y modelo
  `TableOpenRequest` en `schema.prisma`.
- `apps/api/src/public/`: `requestTableOpen`, campos `requestOpenEnabled`/`openRequest` en
  `GET /publico/mesas/:qrToken/carta` y evento `table.open_requested`.
- `apps/api/src/tables/`: `acceptOpenRequest`/`rejectOpenRequest`, resumen `openRequest` en
  `TableResponse` y cancelación de solicitudes al abrir sesión manualmente.
- `apps/api/src/notifications/`: notificación «Mesa N solicita abrir» (WebSocket + Web Push) al
  personal de turno con `mesas.sesiones.abrir`.
- `apps/admin/src/pages/TablesPage.tsx` y `TableDetailPage.tsx`: estado `Solicita abrir` y
  acciones Aceptar y abrir / Rechazar.
- `apps/customer/src/`: paleta clara/cálida en `styles.css`, `ui.tsx`, `MenuScreen.tsx`
  (solicitud y espera con polling), `JoinSheet.tsx` (modo solicitud), `CartSheet.tsx`,
  `OrdersTab.tsx`, `LandingPage.tsx`.
- `docs/decisions/ADR-016-solicitud-apertura-mesa-qr.md`.

## Archivos clave de marca local y QR directo (ADR-014)

- `apps/api/prisma/migrations/20261221000002_branding_local/`: `LocalSettings.logoUrl` y
  `primaryColor`.
- `apps/api/src/configuration/`: subida de logo (`POST /api/configuracion/local/logo`),
  `BrandingController` (`GET /api/uploads/branding/:filename`) y campos de marca en settings.
- `apps/api/src/public/`: `GET /api/publico/mesas/:qrToken/carta` (carta pública con marca),
  `getBrand` y respuesta de marca en `/publico/mesas/:qrToken` y `/unirse`.
- `apps/api/src/tables/`: `GET /api/mesas/:id/qr/imagen` (SVG con `qrcode`).
- `apps/admin/src/pages/ConfigPage.tsx` (logo/color), `TableDetailPage.tsx` (QR e impresión de
  tarjeta A6), `Layout.tsx` (marca del local en la navegación).
- `apps/customer/src/`: `styles.css` (sistema visual y animaciones), `lib/brand.ts`,
  `components/MenuScreen.tsx` (carta directa y flujo de pedido), `JoinSheet.tsx`,
  `CartSheet.tsx`, `OrdersTab.tsx`, `pages/LandingPage.tsx`, `components/ui.tsx`.
- `docs/decisions/ADR-014-marca-local-qr-directo.md`.

## Archivos clave de configuración local (C-12)

- `apps/api/src/configuration/`: `configuration.service.ts`, `configuration.controller.ts`,
  `configuration.module.ts` (`GET/PATCH /api/configuracion/local` con auditoría).
- `apps/api/src/auth/auth.service.ts`: `MeResponse.settings` (`taxRate`, `activeClockMethods`,
  `autoGuidesEnabled`).
- `apps/api/src/inventory/products.service.ts`: `taxRate` por defecto desde `LocalSettings`.
- `apps/admin/src/pages/ConfigPage.tsx`, `MyAttendancePage.tsx` (método App/QR) y
  `ProductsPage.tsx` (IGV por defecto precargado).
- `docs/decisions/ADR-013-configuracion-local-igv.md`.

## Archivos clave de la Fase 8 (backend)

- `apps/api/src/dashboard/`: `dashboard.service.ts` (consultas `$queryRaw` parametrizadas y
  definiciones operativas), `dashboard.controller.ts`, `dashboard.module.ts`.
- `apps/api/src/history/`: `history.service.ts` (filtros, paginación, CSV por local y permisos),
  `history.controller.ts`, `history.module.ts`.
- `apps/api/src/common/date-range.ts`: rango de días de negocio del local → límites UTC y máximo
  de 366 días.
- `apps/api/src/common/csv.ts`: BOM, neutralización de fórmulas y límite de 5000 filas
  (reutilizado por asistencia e historial).
- `apps/api/test/reports.test.ts`: dashboard, historial, CSV seguro/truncado y concurrencia de
  aceptación por la última unidad.
- `docs/decisions/ADR-012-dashboard-historial-agregaciones.md`.

## Archivos clave del Hito 2

- `apps/api/prisma/migrations/20261221000000_hito2_qr_notificaciones/` y
  `20261221000001_order_escalation/`: `POR_CONFIRMAR`, `confirmedById/At`, `IdempotencyKey.guestId`,
  `OrderItem.escalatedAt`.
- `apps/api/src/notifications/`: `realtime.gateway.ts`, `notifications.service.ts`,
  `order-recipients.service.ts`, `web-push.service.ts`, `notifications.scheduler.ts`,
  `notifications.controller.ts`.
- `apps/api/src/public/`: `public.controller.ts`, `public.service.ts` (QR/PIN, carta, pedidos,
  cancelación); `common/guards/guest-auth.guard.ts`, `common/decorators/current-guest.decorator.ts`.
- `apps/api/src/orders/orders.service.ts` y `orders.controller.ts`: `confirm`, `createGuestOrder`,
  `listGuestOrders`, `cancelGuestOrder`; `GET /pedidos` con `@RequireAnyPermissions`.
- `apps/api/src/idempotency/idempotency.service.ts` e interceptor: dueño usuario o invitado,
  `branchId` en hash, claves en proceso sin borrar/reejecutar.
- `apps/admin/src/pages/DashboardPage.tsx` y `HistoryPage.tsx`: pantallas de dashboard e historial
  (gráficos CSS sin dependencias extra, filtros, paginación y descarga CSV).
- `apps/admin/src/pages/NotificationsPage.tsx`, `lib/notifications.ts`, `components/Layout.tsx`
  (socket, contador, toast/sonido), `components/OrderActions.tsx` (Confirmar), `public/sw.js`,
  `public/manifest.webmanifest`.
- `apps/customer/`: app completa (`pages/LandingPage.tsx`, `pages/TablePage.tsx`,
  `components/MenuScreen.tsx`, `JoinSheet.tsx`, `CartSheet.tsx`, `OrdersTab.tsx`,
  `lib/store.ts`, `lib/api.ts`, `lib/brand.ts`, `public/sw.js`, `public/manifest.webmanifest`).

## Archivos clave del Hito 1 (panel)

- `apps/admin/src/routes.config.tsx`, `App.tsx`: rutas del Hito 1 con permisos por `anyOf`, layout y
  redirección a la primera pantalla permitida.
- `apps/admin/src/lib/api.ts`, `auth-store.ts`, `permissions.ts`: fetch tipado, sesión persistente
  con cierre por inactividad a los 3 días (ADR-023), refresh single-flight, `Idempotency-Key` y
  helper `can`.
- `apps/admin/src/components/`: `Layout`, `ProtectedRoute`, `OrderActions`, `ui.tsx` (componentes
  base Tailwind v4 + Radix).
- `apps/admin/src/pages/`: `LoginPage`, `ForbiddenPage`, `RolesPage`, `UsersPage`,
  `MyAttendancePage`, `AttendancePage`, `ShiftsPage`, `CatalogPage`, `ProductsPage`, `StockPage`,
  `PurchasesPage`, `AdjustmentsPage`, `CashPage`, `TablesPage`, `TableDetailPage`, `OrdersPage`.

## Archivos clave de la Fase 4

- `packages/shared/src/schemas.ts`: esquemas Zod de inventario, caja, mesas/sesiones/cuentas y
  pedidos.
- `apps/api/src/inventory/`: catálogo (`catalog.service/controller`), productos, compras,
  stock y ajustes.
- `apps/api/src/cash/`: caja (`cash.service/controller`).
- `apps/api/src/tables/`: mesas, QR, sesiones (`tables.service`), cuentas (`checks.service`) y
  mapeos (`table.types.ts`).
- `apps/api/src/orders/`: pedidos (`orders.service`, `orders.controller`, `order.types.ts`).
- `apps/api/src/common/`: `money.ts` (Decimal, totales de línea, formato), `check-totals.ts`,
  `prisma-locks.ts` (locks asesores y `FOR UPDATE`), `events/domain-events.ts`.
- `apps/api/test/business.test.ts`: suite de integración de la Fase 4.
- `docs/permisos.md`: contrato de endpoints y convenciones actualizadas.
- `docs/decisions/`: ADRs (001–009).
- `docs/skills-map.md`: plan de Skills por fase/módulo (backend y frontend) y protocolo de uso.
- `docs/reviews/2026-12-20-egm/`: revisión de diseño con 8 revisores Goldfish; el informe
  consolidado y la matriz de trazabilidad están en `consolidated_review_report.md`.

## Migraciones aplicadas

1. `20261219000000_init`
2. `20261219000001_add_brand`
3. `20261220000000_bases_facturacion_electronica`
4. `20261220000001_audit_hardening` — `User.tokensValidAfter` y
   `CREATE UNIQUE INDEX "Role_name_lower_key" ON "Role" (lower("name"))`. El índice funcional no
   está declarado en `schema.prisma`; por eso se usa `pnpm db:deploy` en lugar de
   `prisma migrate dev`.
5. `20261221000000_hito2_qr_notificaciones` — `POR_CONFIRMAR`,
   `OrderItem.confirmedById/confirmedAt` y `IdempotencyKey.guestId`/`userId` nullable.
6. `20261221000001_order_escalation` — `OrderItem.escalatedAt`.
7. `20261221000002_branding_local` — `LocalSettings.logoUrl` y `LocalSettings.primaryColor`
   (identidad visual por local; ADR-014).
8. `20261221000003_table_open_requests` — modelo `TableOpenRequest` y enum
   `TableOpenRequestStatus` para solicitudes de apertura desde el QR (ADR-016).
9. `20261221000004_db_immutability` — función `vintia_immutable_row()` y triggers
   `BEFORE UPDATE OR DELETE` en `ActivityLog`, `InventoryMovement` y `CashMovement` (ADR-017).
10. `20261221000005_payment_immutable` — trigger `BEFORE UPDATE OR DELETE` en `Payment` (ADR-017).
11. `20261221000006_local_pending_order_ttl` — `LocalSettings.pendingOrderTtlMinutes` (TTL de
    vencimiento de pedidos activos por local, 30 por defecto; ADR-019).
12. `20261222000000_dynamic_areas` — catálogo `Area` (área de preparación; ADR-024).
13. `20261222000001_work_areas` — catálogo `WorkArea` y `User.workAreaId`/`WorkShift.workAreaId`
    (ADR-025).
14. `20261226000000_product_image_url` — `Product.imageUrl` para la foto local del producto
    (ADR-026).
15. `20261226000001_tax_affectation` — `TaxAffectation` en `Product`, `OrderItem` y
    `LocalSettings`; productos existentes migrados a `EXONERADO` (ADR-027).
16. `20261226000002_units_catalog` — catálogo `Unit` y `Product.unitId` obligatorio; migración de
    `Product.unit` (texto) a unidades y eliminación de la columna (ADR-028).
17. `20261226000003_order_item_split` — `OrderItem.splitFromId` autorreferencia para líneas
    parciales (ADR-029).
18. `20261226000004_user_avatar` — `User.avatarUrl` para foto opcional de perfil (ADR-030).

20. `20261226000006_takeaway_prices` - precios para llevar en producto/presentacion, `OrderItem.saleChannel` y `Table.isVirtual` para mostrador (ADR-032).

21. `20261226000007_discounts` - `DiscountType`, descuentos manuales en `OrderItem` y `Check` (ADR-033).

22. `20261226000008_optional_improvements` - volumen en `Product`, cantidades decimales en `OrderItem` y vuelto (`cashReceived`/`changeAmount`) en `Payment` (ADR-034).

23. `20261227000000_customer_debts` - `Customer.creditLimit/isActive`, `CustomerDebt` y `CustomerDebtPayment` (ADR-035).

24. `20261227000001_customer_debt_annulled` - estado `ANULADA` para deudas fiadas (ADR-035).

## Revisión de diseño Goldfish (2026-12-20)

Se ejecutó `egm-review` sobre `docs/prompt-vintia.md` contrastado con el código de Fases 1–4
(revisores: zoom-out, inventive-catalyst, comprehension, design, structural, style,
codebase-details e implementation-readiness). Informe consolidado:
`docs/reviews/2026-12-20-egm/consolidated_review_report.md`.

Hallazgos y estado (detalle y evidencia en el informe; lo resuelto se marca abajo):

- **B-01 / C-01 (seguridad, resuelto):** la auditoría leía `X-Forwarded-For` directo aunque
  `TRUST_PROXY` estuviera desactivado; ahora `extractRequestMeta` usa `request.ip` (Express aplica
  `trust proxy`) y hay 3 pruebas unitarias en `test/request-meta.test.ts`.
- **Caja↔pedidos (C-02/C-03, resuelto):** creación y aceptación exigen caja abierta con lock de
  la caja (la aceptación no descuenta stock ni crea `VENTA` con caja cerrada), y el cierre calcula
  el efectivo esperado solo con ingresos manuales + cobros `EFECTIVO`; los cobros con
  tarjeta/Yape/Plin/otro se reportan en `byPaymentMethod`. Queda pendiente decidir si el cierre
  debe bloquearse con mesas abiertas (hoy se permite; aceptar/cobrar se rechazan hasta reabrir).
- **Modelo Fase 7:** confirmación de pedidos QR sin estado/campos persistidos; ingreso por QR vs
  PIN de sesión; idempotencia de invitados y claves stale; `ageConfirmedAt` duplicado.
- **Asistencia:** auto-cierre no cubre asistencias sin turno programado; PIN personal y
  geolocalización prometidos en el prompt pero fuera del esquema (decidir alcance);
  `GET /asistencia/qr` depende de `asistencia.ver_todos`.
- **Permisos:** semántica de ruta `/caja`, `/pedidos`, `/configuracion`; marcación manual exige
  `asistencia.marcar` + `asistencia.corregir`; destinatarios por permiso/área vs nombres de rol;
  posibles hojas faltantes (`mesas.pedidos.ver`, `asistencia.qr.pantalla`).
- **Fase 5:** dependencias del panel sin aprobar; pantallas sin backend (historial, configuración,
  progreso de guías, dashboard); falta contrato de respuestas/DTOs; política de refresh e
  idempotencia en cliente; alcance de WebSocket/PWA por fase.
- **Auditoría/BD:** inmutabilidad de `ActivityLog`/movimientos solo por convención (falta trigger
  o permisos SQL); `LocalSettings.taxRate` no gobierna productos nuevos.
- **Pruebas/documentación:** la prueba de última unidad es secuencial (no concurrente como afirma
  ADR-007); el verificador de constraints y varias notas se ajustaron tras la revisión.

## Decisiones y riesgos abiertos

- **Marca local y carta directa (2026-12-21):** cada local define nombre, logo y color de marca
  (ADR-014); la app del cliente es white-label y muestra la carta al escanear el QR; al confirmar
  el primer pedido solo pide alias y mayoría de edad, sin PIN (ADR-015; `guestJoinSchema.pin`
  sigue aceptándose opcionalmente y el PIN de sesión queda como referencia del personal). Los
  logos se guardan en `apps/api/storage/branding/` (ignorado por git); en despliegue usar volumen
  persistente o almacenamiento de objetos.
- **C-12 resuelto (2026-12-21):** `GET/PATCH /api/configuracion/local` con validación y auditoría,
  `settings` en `/auth/me`, `LocalSettings.taxRate` gobierna productos nuevos cuando el cuerpo no
  envía tasa (ADR-013). `geofenceRadiusMeters` se mantiene sin exponer (geolocalización fuera del
  MVP, C-13).
- **C-11/C-13/C-15/C-16 resueltos (Hito 3, 2026-12-21):** triggers de inmutabilidad en BD para
  `ActivityLog`, `InventoryMovement`, `CashMovement` y `Payment` con prueba de rechazo (ADR-017);
  asistencia MVP sin PIN/geo con cierre de respaldo sin turno y permiso `asistencia.qr_pantalla`
  (ADR-018); reserva blanda de stock + vencimiento automático de pedidos activos por
  `LocalSettings.pendingOrderTtlMinutes` (ADR-019); pagos parciales permiten agregar/anular/mover
  mientras el total no quede bajo lo pagado (ADR-020). CI (`.github/workflows/ci.yml`) y runbook
  VPS (`deploy/`) listos.
- **C-04/C-10 resueltos (Hito 2):** pedidos QR con `POR_CONFIRMAR` → `PENDIENTE` vía
  `POST /api/pedidos/:id/confirmar` (ADR-011) e idempotencia de invitados con `guestId` en
  `IdempotencyKey`. La bandeja `GET /api/pedidos` usa `@RequireAnyPermissions` (aceptar /
  confirmar / recibir).
- **C-17 (notificaciones):** implementado con reglas por permiso + asistencia + area efectiva,
  fallback a responsables y escalamiento persistido (`escalatedAt`); los eventos de dominio
  pasan por un outbox en PostgreSQL con reintentos y un despachador por lote con
  `FOR UPDATE SKIP LOCKED`. Con `REDIS_URL` el adaptador Socket.IO, rate limit, cache de
  permisos, intentos de PIN/QR y locks de cron se comparten entre instancias; sin Redis la API
  sigue operando en una sola instancia. Web Push real requiere HTTPS, claves VAPID y probar en
  dispositivos fisicos; en iOS exige PWA instalada.
- **Cache de permisos e intentos de PIN/QR:** en memoria por instancia (TTL 60 s en permisos);
  con `REDIS_URL` la invalidacion por pub/sub, los contadores de PIN/QR y el rate limit se
  comparten entre instancias. Documentado en `docs/permisos.md`.
- **Caja unica abierta por local:** garantizada por el lock asesor de la API y por el indice
  unico parcial `CashRegister_branchId_open_key` en base de datos (migracion
  `20261227000003_single_open_cash_register`); un `P2002` se traduce a `409`.
- **Cierre de caja con mesas abiertas (ADR-021):** implementado; `POST /api/caja/cierre`
  responde `409` si quedan mesas/sesiones abiertas y no modifica la caja. La nota anterior de
  este documento (que decia que se permitia cerrar) estaba desactualizada.
- **Pruebas y throttle:** el login limita 10 intentos/min por IP (y 1200/min por IP en el limite
  general); `api.test.ts` usa un correo unico por corrida para la cuenta de bloqueo, por lo que
  se puede repetir sin esperar un minuto.
- **Deuda de calidad conocida:** los tests de integracion ya entran en `tsc --noEmit`
  (`apps/api/tsconfig.test.json`); sigue faltando linter y cobertura. CI configurado en
  `.github/workflows/ci.yml`. Ver `CONSTRAINTS.md`.
- **Estado de git**: cambios de Fase 4 y endurecimiento sin commitear en `vintia-demo`; no se
  hizo commit sin autorización explícita.

## Camino a un MVP utilizable

El backend de Fases 1–4 ya permite operar por API, pero para que el negocio lo use se propone
este orden:

1. **Cerrar decisiones críticas restantes** antes de escribir frontend: C-04 (estado/campos de
   confirmación de pedidos QR y migración), C-09 (semántica de permisos de rutas y permisos
   faltantes), C-12 (lectura de configuración local para `/asistencia/mi` y, si entra, pantalla
   `/configuracion`) y C-10 (política de tokens/refresh/idempotencia del cliente).
2. **Hito 1 — Panel mínimo usable (Fase 5 reducida):** login, layout, `ProtectedRoute`, menú
   filtrado, roles, usuarios, turnos, asistencia (marcar/ver), inventario (productos, stock,
   compras/ajustes), caja (apertura, movimientos, cierre), mesas (abrir sesión, pedidos,
   aceptar/preparar/listo/entregar, cuentas, cobrar, cerrar mesa). Pospuestos para después:
   dashboard, historial, configuración, asistente de primeros pasos y guías avanzadas. Requiere
   aprobar dependencias del panel y DTOs de respuesta (C-06/C-07).
3. **Hito 2 — Cliente por QR y notificaciones (Fases 6 y 7):** **completado (2026-12-21)**.
   Pedidos de invitados con QR + PIN, confirmación `POR_CONFIRMAR`, notificaciones
   WebSocket/Web Push al personal en turno, escalamiento, sonido/contador y monitor fijo.
4. **Hito 3 — Endurecimiento y despliegue: completado (2026-12-21).** Inmutabilidad BD (C-11),
   C-13/C-15/C-16, e2e API, CI y runbook VPS en `deploy/`.
5. **Hito 4 — Dashboard e historial: completado (2026-12-21).** Pantallas `/dashboard`,
   `/historial` y `/historial/mio` construidas; exportación de dashboard queda opcional.
6. **Guías del Módulo 12 (C-08) implementadas (2026-12-21):** `driver.js` en el panel, registro
   `apps/admin/src/guides.config.ts` con una guía por ruta visible (hoy 26 rutas), atributos `data-tour`,
   auto-apertura en la primera visita según permisos/rutas y preferencias, Centro de ayuda con
   botón «?», y progreso `UserGuideProgress` vía `GET/PUT /api/guias/progreso` solo con JWT del
   personal (ADR-022, EX-02). Cierre de caja bloqueado con mesas abiertas (ADR-021).
   Ayuda mínima del cliente implementada (botón «?» en la carta con hoja «¿Cómo funciona?»: pasos
   para pedir, estados, cancelación, cuentas compartidas/separadas y avisos de mesa/caja/producto).
   Panel con componentes propios `Select` (Radix Select) y `DatePicker` (react-day-picker +
   Popover + date-fns, dependencias aprobadas) en todas las fechas y desplegables; Mi asistencia
   rediseñada con filtros, paginación y selector de 10/15/20/50 registros.
   Dashboard rediseñado con gráficos SVG propios (línea de ventas, dona de medios de pago,
   histograma por hora, barras de compras/flujo de caja, top productos y tiempos), KPI compactos y
   stock bajo en tarjetas. Exportación del Dashboard a Excel `.xlsx` vía
   `GET /api/dashboard/exportar/excel` (dependencia aprobada `exceljs`, hojas Resumen, Ventas,
   Productos, Compras, Caja, Stock bajo y Tiempos) y PDF mediante impresión del navegador con
   estilos de impresión; suite 45/45 con la prueba de exportación.
   Pendientes: actualizaciones del negocio (unidades de medida, cuentas divididas por productos y
   cantidades, mesa disponible tras el pago) y despliegue real en VPS cuando el usuario proporcione
   dominio/accesos.
