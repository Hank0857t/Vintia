# Stage 7 — Design Review (egm-design)

Revisor Goldfish: `egm-design` (crítico hostil de diseño, contexto fresco).
Fecha: 2026-12-20. Alcance: `docs/prompt-vintia.md` (1–670) contrastado con implementación
Fases 1–4, `schema.prisma`, `CONSTRAINTS.md`, `docs/permisos.md`, ADRs y servicios clave de
`apps/api/src`.

## 🔴 Blocker

### F-01 · Aceptar pedidos con la caja cerrada registra una VENTA; el cierre de caja no impide mesas abiertas
- Evidencia: `apps/api/src/orders/orders.service.ts:284-364` (`accept` no consulta caja abierta;
  solo `create` lo hace en `:128-136`). `apps/api/src/cash/cash.service.ts:326-382` (`close` no
  revisa sesiones/cuentas/pedidos pendientes; documentado como abierto en `ADR-008:51-52,92-93`).
  Regla: `docs/prompt-vintia.md:165,618` y `CONSTRAINTS.md` ("con caja cerrada no se aceptan
  movimientos, pedidos ni cobros").
- Escenario: mesero crea pedido con caja abierta → cajero cierra caja con mesas abiertas → otro
  empleado acepta el ítem → se descuenta stock y se crea `InventoryMovement` `VENTA`
  (`orders.service.ts:330-340`) con la caja `CERRADA`. Los cobros posteriores fallan con 409.
- Impacto: venta fuera de caja, stock descontado y cuenta que no se puede cobrar; rompe la regla
  crítica 3 del prompt y la trazabilidad caja↔venta.
- Recomendación: dentro de `accept` (bajo la misma transacción y orden de locks) exigir caja
  `ABIERTA` del local, igual que `pay` (`checks.service.ts:303-308`). Decidir con el negocio si
  `close` bloquea con sesiones abiertas o ítems `PENDIENTE/ACEPTADO/EN_PREPARACION/LISTO`; si no
  bloquea, al menos advertir e impedir aceptar/cobrar hasta reabrir. Añadir prueba de integración.

### F-02 · El cierre de caja suma tarjeta/Yape/Plin como efectivo esperado
- Evidencia: `tables/checks.service.ts:318-340` crea `CashMovement` `INGRESO` para cualquier
  `PaymentMethod` (`EFECTIVO`, `TARJETA`, `YAPE_PLIN`, `OTRO`); `cash/cash.service.ts:385-407`
  calcula `expected = inicial + Σ ingresos − Σ egresos` sin distinguir medio; `cash.service.ts:342-344`
  compara contra `countedAmount` (billetes contados). Prompt `:163-164`.
- Escenario: se cobra S/ 100 con tarjeta; el efectivo físico no cambia; `esperado` sube S/ 100 y el
  cierre marca faltante de S/ 100. Con una noche normal de cobros mixtos, todo cierre descuadra.
- Impacto: arqueo de caja inútil como control; diferencias falsas; `CashRegister.expectedAmount/difference`
  corruptos para auditoría.
- Recomendación: definir `expectedCash = inicial + ingresos manuales + cobros en EFECTIVO −
  egresos manuales`, y reportar por separado totales por método (tarjeta/Yape/Plin/otro) en
  `GET /caja/actual` y en el cierre. Si se mantiene el criterio actual, dejarlo explícito en ADR y
  UI, pero no cuadra con efectivo contado. Requiere decidir si `CashMovement` lleva `method` o si
  el cierre agrega `Payment` por método.

### F-03 · La confirmación de pedidos QR no existe en el modelo ni en el contrato
- Evidencia: `prompt-vintia.md:252` ("por defecto, requieren confirmación"), `estado-proyecto.md`
  y `ADR-007` la difieren a Fase 7; `schema.prisma:76-83` (`OrderItemStatus` sin estado de
  confirmación) y `:698-756` (`OrderItem` sin `requiresConfirmation`, `confirmedById/At`); permiso
  `mesas.pedidos.confirmar` existe (`permissions.ts:76`) pero sin endpoint.
- Escenario: en Fase 7 un pedido QR nace `PENDIENTE`; el personal debe "confirmar" antes de que
  barra lo vea, pero no hay forma de representar "esperando confirmación" sin mezclarlo con
  `PENDIENTE` (que ya dispara notificación y aceptación). Tampoco hay campo para persistir
  quién/cuándo confirmó.
- Impacto: Fase 6 (notificaciones) y Fase 7 obligan a migración + cambio de estados/contrato;
  contradice el mandato de modelo completo desde Fase 1.
- Recomendación: decidir ahora estado/campos (p. ej. `POR_CONFIRMAR` inicial o `confirmedById/At`
  + bandera `requiresConfirmation` copiada de `LocalSettings` al crear) y efecto en notificaciones:
  no notificar `order.item.created` hasta confirmar. Documentar en ADR y `docs/permisos.md`.

## 🟡 Major

### F-04 · Asistencias abiertas sin turno programado nunca se cierran automáticamente
- Evidencia: `attendance.service.ts:523-526` filtra `shiftId: { not: null }`; `clockIn` permite
  `matchedShiftId = null` (`:256-293`); `AttendanceScheduler` solo invoca ese cierre. Prompt `:281`.
- Escenario: empleado marca entrada sin `WorkShift`, olvida salida; `Attendance` queda `OPEN`
  indefinidamente. Sigue contando como "de turno" para notificaciones, bloqueo QR y reporte, y no
  puede volver a marcar entrada hasta corrección.
- Recomendación: fallback de auto-cierre para asistencias sin turno (p. ej. N horas configurables
  o cierre de jornada) dejando `PENDING_REVIEW`, o prohibir `clockIn` sin turno. Añadir prueba.

### F-05 · Notificaciones y escalamiento sin persistencia ni diseño multi-instancia
- Evidencia: eventos en memoria post-commit (`EventEmitter2`); sin tabla/outbox, sin
  `lastNotifiedAt`/`escalationLevel` en `OrderItem`; caché de permisos, contador QR, throttler,
  `@Cron` y socket.io son por proceso; `ADR-003` y `README` prevén BullMQ/Redis solo para billing.
  Reglas prompt `:354-363`.
- Escenario: (a) el proceso confirma y cae antes de que el listener envíe push/WS → aviso perdido;
  (b) dos instancias: escalamiento duplicado o evento en A nunca llega a clientes de B; (c)
  reinicio pierde estado de escalamiento.
- Recomendación: antes de Fase 6 documentar: (1) una sola instancia en MVP o Redis para adapter
  socket.io/caché/throttler/locks; (2) modelo mínimo de escalamiento o derivarlo del `ActivityLog`
  con job idempotente; (3) outbox transaccional si se exige fiabilidad ante caída; definición de
  precedencia de área (`WorkShift.area` vs `User.preparationArea`, ambos opcionales).

### F-06 · Cuentas con pago parcial: se pueden seguir agregando pedidos, pero no anular ni mover ítems
- Evidencia: `checks.service.ts:341-348` deja `ABIERTA` la cuenta si el pago es parcial;
  `orders.service.ts:152-173,183-185` permite crear ítems nuevos en cuenta `ABIERTA`;
  `orders.service.ts:748-753` bloquea anular si hay pagos; `checks.service.ts:151-158` bloquea
  mover ítems si hay pagos; cobro bloqueado si hay ítems no entregados.
- Escenario: ronda 1 entregada; cliente paga mitad; pide ronda 2; error de producto o quieren
  pasar una bebida a otra cuenta → 409. Solo queda entregar y cobrar todo.
- Recomendación: decidir política: bloquear nuevos pedidos en cuentas con pagos, o permitir
  anular/mover si el nuevo total sigue cubriendo lo pagado. Añadir prueba.

### F-07 · El IGV "configurable" del local no alimenta a los productos
- Evidencia: `LocalSettings.taxRate` y `Product.taxRate`; `createProductSchema` usa 18 por defecto
  (`schemas.ts:477`); ningún servicio lee `LocalSettings.taxRate`. Prompt `:24,582`.
- Escenario: administrador cambia IGV a 16 %; productos existentes y nuevos siguen al 18 %.
- Recomendación: al crear producto, si no llega `taxRate`, tomarlo de `LocalSettings.taxRate`; al
  implementar configuración local decidir si actualizar productos existentes (con auditoría/
  historial de precio) o solo nuevos; documentar. `OrderItem` ya copia snapshot.

### F-08 · PIN personal y geolocalización del Módulo 8 no tienen soporte y el esquema se contradice
- Evidencia: prompt `:274-280` exige QR/PIN personal/geolocalización/manual; `schema.prisma`
  `ClockMethod` sin PIN/GEO, `geofenceRadiusMeters` huérfano (sin lat/lng), `User` sin PIN hash;
  `docs/permisos.md` y `README` lo admiten fuera de alcance.
- Recomendación: confirmar con el usuario si quedan fuera del MVP (ADR + ocultar/retirar
  `geofenceRadiusMeters` de UI) o migración con `User.clockPinHash`, `Branch.latitude/longitude`,
  métodos `PIN`/`GEO` y validación en `resolveClockAction`. No dejarlo ambiguo antes de Fase 5.

### F-09 · El ingreso por QR/PIN de mesa no está definido y permite reutilizar una foto del QR
- Evidencia: prompt `:173-180`; `Table.qrToken` fijo regenerable (`schema.prisma:590`),
  `TableSession.pin` (`:613`), regenerar QR no cierra sesión (`tables.service.ts:423-461`), PIN
  libre entre sesiones abiertas (`tables.service.ts:472-567`); sin endpoint público (Fase 7).
- Escenario: foto del QR de la mesa 5; al cerrar sesión el JWT viejo queda inválido, pero la misma
  foto abre la sesión siguiente y obtiene JWT nuevo si solo valida `qrToken` + sesión abierta.
- Recomendación: decidir en Fase 7 si el ingreso por QR exige el PIN de la sesión (o rotar
  `qrToken` por sesión); guard de cliente valida sesión abierta y pertenencia del `Guest` en cada
  request/WS; rate limit por mesa y deviceId. Documentar en ADR/permisos.

### F-10 · Idempotencia: una clave "en proceso" vencida se borra y reejecuta una acción ya confirmada; invitados sin soporte
- Evidencia: `idempotency.service.ts:90-93` (comentario dice que no se borra) vs `:154-159` (borra
  si supera `STALE_PROCESSING_MS = 2 min`); `interceptor.ts:47-50` omite no autenticados;
  `schema.prisma:979-993` (`IdempotencyKey.userId` obligatorio); hash no incluye `X-Branch-Id`.
- Escenario: (a) handler confirma compra/pedido y el proceso cae antes de `complete()`; a los 2
  min el reintento borra la fila y crea duplicado; (b) Fase 7 sin almacén de idempotencia para
  invitados; (c) mismo usuario multi-local reutiliza clave en otro local y recibe replay del
  local anterior.
- Recomendación: no borrar claves stale con `responseStatus = null`; responder `409` "resultado
  desconocido, verifica antes de reintentar" o reconciliar; incluir `branchId` en action/hash;
  decidir esquema para invitados; purgar vencidas con job.

### F-11 · Inmutabilidad de `ActivityLog` y movimientos no está forzada en base de datos
- Evidencia: prompt `:408` (revocar permisos o trigger); `ADR-004` lo deja para después;
  `ActivityService` solo expone `record`, pero el rol de PostgreSQL usado por Prisma conserva
  UPDATE/DELETE sobre `ActivityLog`, `InventoryMovement`, `CashMovement`.
- Recomendación: migración con trigger `BEFORE UPDATE OR DELETE` que lance excepción en esas
  tablas (y opcionalmente `Payment`), o rol de aplicación con solo INSERT/SELECT. Fase 8 o antes
  si el usuario prioriza auditoría.

### F-12 · Bases de facturación incompletas para SUNAT y punto de entrada sin garantía de entrega
- Evidencia: `BillingDocumentItem` sin tipo de afectación IGV (gravado/exonerado/inafecto),
  `Product` tampoco; `BillingDocument.customerDocumentType/Number` obligatorios (boleta sin DNI
  usa documento genérico); `DocumentSeries.nextNumber` sin lock/transacción documentado;
  `check.paid` en memoria post-commit sin outbox (`checks.service.ts:427-439`).
- Recomendación: documentar que en MVP todo es gravado al 18 % y `exemptAmount=0` o añadir
  `taxAffectation` en próxima migración; hacer opcionales documentos del cliente para boleta;
  diseñar outbox/cola y lock de correlativo antes de billing.

### F-13 · Escalabilidad de consultas y crecimiento para Fase 8 (dashboard/historial)
- Evidencia: `OrderItem`/`Check` sin `branchId`; índices de `OrderItem` sin `createdAt`/local ni
  `(productId, createdAt)`; `TableSession` solo `[branchId,closedAt]`, `[tableId,closedAt]`;
  `AttendanceService.getReport` carga todo en memoria y cruza en JS (`attendance.service.ts:908-1076`);
  `ActivityLog` con 7 índices y sin partición; `CashService.computeTotals` carga todos los
  movimientos.
- Recomendación: antes de Fase 8 plan de índices/denormalización (`branchId` en Check/OrderItem o
  compuestos), índices por fecha/producto, agregaciones SQL para reporte de asistencia y caja,
  plan de partición/retención de `ActivityLog` y limpieza de `IdempotencyKey`.

### F-14 · `PushSubscription` en dispositivos compartidos y doble fuente para silenciar avisos
- Evidencia: `schema.prisma:822-836` (`endpoint @unique` global, `userId`, `isActive`);
  `ADR-003` propone desactivar avisos al descansar/salir sin borrar suscripción; eventos
  `attendance.duty.changed` post-commit en memoria.
- Escenario: monitor fijo o tablet compartida cambia de usuario; mismo endpoint pertenece a otro
  usuario y el upsert falla o queda asignado al anterior; `isActive` desincronizado si falla
  listener o hay varias instancias.
- Recomendación: en Fase 6 calcular destinatarios siempre desde `Attendance`/`AttendanceBreak`/
  `RolePermission` en el momento del envío (no confiar en `isActive` ni eventos); al suscribir
  reasignar endpoint al usuario actual; `isActive` solo refleja permiso del navegador.

## 🟢 Nit
- **F-15 · Alcance de usuarios y locales en endpoints de usuarios**: `users/roles` listan/devuelven
  usuarios de todos los locales y `resolveBranchIds` acepta cualquier local activo sin verificar
  pertenencia del actor (`users.service.ts:130-173,606-621`). Filtrar por `actor.branchId` o
  documentar que usuarios es global.
- **F-16 · `GET /api/asistencia/qr` con `asistencia.ver_todos`**: un supervisor puede obtener el
  código desde casa y marcarse por QR remoto; separar permiso del monitor del local o documentar.
- **F-17 · `Guest.ageConfirmedAt` y `TableSession.ageConfirmedAt` duplican fuente de verdad**:
  definir en Fase 7 cuál gatea pedidos y sincronizarlos.
- **F-18 · Aproximación del reporte de asistencia**: turno cubierto si cualquier asistencia sin
  ligar empieza hasta 12 h antes (`attendance.service.ts:1018-1036`); puede tapar una falta real o
  cubrir dos turnos; acotar ventana o marcar cobertura ambigua.
- **F-19 · Detalles menores**: `OrderItem.cancelledById` solo `User` (falta cancelación de guest);
  `OrderItem.quantity Int` vs stock `Decimal(14,3)` (no soporta granel sin migración);
  `LocalSettings` sin ajuste de visibilidad de pedidos de otros guests en cuenta compartida;
  `getReport`/`getOnDuty` en memoria.

## Coincidencias verificadas con la implementación
- Aceptación atómica con `WHERE status = 'PENDIENTE'`, locks de `Check` y stock, `VENTA` y
  `ActivityLog` en la misma transacción: correcto.
- Entrega única con actualización condicional y reversión con motivo: correcto.
- Reversas inmutables en liberar/anular/compras: correcto.
- Caja única por local con lock asesor, apertura exigiendo asistencia abierta, cierre con
  diferencia y bloqueo de movimientos/cobros/pedidos con caja cerrada: correcto salvo F-01/F-02.
- Permisos: árbol, rol de sistema inmutable, anti-escalada y último administrador protegido:
  correcto.
- Auth: argon2id, lockout atómico, refresh rotativo con revocación de cadena, `tokensValidAfter`,
  logout: correcto.
- Asistencia: `workDate` de negocio, QR HMAC rotativo con anti-fuerza bruta, cierre automático a
  `PENDING_REVIEW`, auditoría transaccional y CSV con neutralización: correcto salvo F-04/F-08/F-16.
- Multi-local: filtros por `actor.branchId` y `StockLevel` por local consistentes salvo F-15.
- `ActivityLog` transaccional sin FKs y eventos post-commit: coincide; falta garantía DB (F-11).

## Acciones de mayor retorno
1. Cerrar circuito caja↔pedidos (F-01, F-02): exigir caja abierta en `accept`; decidir si `close`
   bloquea con consumo pendiente; separar efectivo esperado de cobros electrónicos. Pruebas.
2. Resolver modelo Fase 7 antes de Fase 5 (F-03, F-09, F-10): confirmación QR, ingreso QR/PIN,
   idempotencia de invitados y no borrar claves stale. Una migración planificada con el usuario.
3. Definir política de notificaciones y asistencia (F-04, F-05, F-07, F-08): fallback de
   auto-cierre sin turno; single-instance o Redis/lock; persistencia de escalamiento; precedencia
   de área; IGV por local; decisión PIN/geo.
4. Política de cuentas con pago parcial (F-06) y plan de índices/agregaciones SQL antes de Fase 8.
5. Endurecimiento de auditoría y facturación (F-11, F-12): trigger/permisos DB y acuerdos de
   afectación IGV/correlativos/outbox de `check.paid`.

No revisó: pruebas en ejecución, migraciones SQL, `inventory/products.service.ts` y
`catalog.service.ts` a fondo, controladores completos de roles/usuarios/turnos, ni frontend.
