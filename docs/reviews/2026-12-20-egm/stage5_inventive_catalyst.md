# Stage 5 — Inventive Catalyst (egm-inventive-catalyst)

Revisor Goldfish: `egm-inventive-catalyst` (contexto fresco).
Documento: `docs/prompt-vintia.md` (670 líneas, sin plan detallado, FeatureRange 1..End).
Contraste: `schema.prisma`, `docs/permisos.md`, `docs/estado-proyecto.md`, ADRs 001–009 y código
de `attendance`, `orders`, `tables`, `checks`, `cash`, `roles`. Fecha: 2026-12-20.

## Veredicto

El diseño acepta varias contradicciones reales, no cosméticas. Las más caras se concentran en
pedidos QR (confirmación sin estado persistido), permisos de bandeja/notificaciones y asistencia
(prueba de presencia, auto-cierre y pantalla QR). Hay también una de stock (reserva vs. descuento
al aceptar) y una de credencial de mesa (QR estático vs. invalidación de foto).

## Descartes (contradicciones verificadas que NO son falsos compromisos)

- Multi-local desde Fase 1 (`Branch` + `StockLevel(productId, branchId)` + `branchId` + catálogo
  global + `UserBranch`): coherente (ADR-001).
- Aceptación atómica, entrega única, reversas inmutables, idempotencia y anti-escalada de
  permisos: resoluciones sólidas (ADR-005/007/009); no tocar.
- Monto y stock con `Decimal`, snapshot fiscal por ítem: sin contradicción (ADR-002).

## Hallazgos

### 🔴 F1 — Pedido QR «requiere confirmación» sin estado donde persistirla
- Evidencia: `prompt-vintia.md:252,565-566`; `schema.prisma:76-83` (`OrderItemStatus` sin estado de
  confirmación) y `:698-756` (`OrderItem` sin `confirmedBy/At`); `docs/permisos.md:99`; default
  `LocalSettings.requireOrderConfirmation = true` (`schema.prisma:316`).
- Contradicción: «exigir confirmación del personal (por defecto)» frente a un modelo que solo
  conoce `PENDIENTE → ACEPTADO`; confirmar y aceptar compiten por `PENDIENTE`.
- Impacto: Fase 5 construye `/pedidos`, botones, guía y estado vacío; Fase 6 decide destinatarios;
  Fase 7 crea pedidos de invitado. Sin decidirlo ahora se diseña dos veces o se migra después.
- Opciones:
  - A. Añadir `POR_CONFIRMAR` a `OrderItemStatus` (o `confirmedById/At`): el pedido QR nace ahí,
    no notifica; `confirmar` atómico lo pasa a `PENDIENTE` y recién emite `order.item.created`.
  - B. Unificar confirmación con aceptación: pedido QR nace `PENDIENTE` silencioso sin notificar;
    se repurpone/elimina `mesas.pedidos.confirmar`.
  - C. Flag `confirmationRequired` + `confirmedAt` en `OrderItem` sin tocar el enum.
- Recomendación: A con migración mínima y aprobación del usuario por cambio de esquema; B solo si
  negocio acepta perder el paso separado. IFR: «un pedido de cliente entra a un estado previo a
  notificación; un único acto atómico del personal lo vuelve visible para barra/cocina; no existen
  dos permisos para el mismo acto».
- Contrapartidas: A suma estado/migración, badges y tests; B elimina permiso y exige caducidad para
  no dejar pedidos sin confirmar en silencio.

### 🟡 F2 — Stock: se valida al crear, se descuenta al aceptar, no hay reserva de pendientes
- Evidencia: `orders.service.ts:188-208` (creación valida sólo `StockLevel.quantity`), `:294-330`
  (descuento y `VENTA` al aceptar); `schema.prisma:745`; `prompt:218,233,251,258`; `ADR-007`;
  `checks.service.ts:40-45,263-271` (cobro bloqueado si hay ítems no entregados).
- Contradicción: «valido disponibilidad al crear» frente a «descuento al aceptar». Con N pedidos
  `PENDIENTE` sobre la última unidad, todos pasan creación; el segundo `aceptar` responde `409`,
  el cliente esperó en vano y el ítem queda `PENDIENTE` atascado bloqueando el cobro hasta anular.
  Con confirmación por defecto (F1) la ventana es larga.
- Opciones:
  - A. Reserva blanda derivada sin `InventoryMovement`: `disponible = StockLevel.quantity −
    SUM(OrderItem.quantity WHERE status='PENDIENTE')` en creación y aceptación, bajo el mismo lock
    de producto. Respeta «descontar al aceptar».
  - B. Caducidad automática de `PENDIENTE` (job) que anula con motivo y avisa al cliente; al fallar
    stock en aceptación, anular el ítem automáticamente.
  - C. Mantener y sólo mostrar «últimas unidades» y asumir el `409`.
- Recomendación: A + B acotado (expiración enlazada a `customerCancelWindowMinutes`/
  escalamiento). IFR: «lo que se muestra como disponible es lo que de verdad se puede aceptar;
  ningún `PENDIENTE` consume stock físico ni bloquea una cuenta para siempre».
- Contrapartidas: A agrega lectura bajo lock y exige respetar orden de locks (producto antes de
  sumar/descontar); B suma cron y mensajes de caducidad.

### 🟡 F3 — QR estático por mesa vs. promesa de que una foto no sirve tras cerrar la mesa
- Evidencia: `prompt:173-181,179,250`; `Table.qrToken` permanente hasta regenerar
  (`schema.prisma:590`), `TableSession.pin` (`:613`); regenerar QR no cierra sesión
  (`tables.service.ts:436`); PIN único entre sesiones abiertas (`:496-512`).
- Contradicción: «QR imprimible/estable, un sticker por mesa» frente a «el QR es secreto que se
  invalida al cerrar sesión». Cerrar sesión invalida JWT y PIN, pero no `qrToken`: la foto sirve
  para unirse a cualquier sesión futura de esa mesa si el ingreso no exige PIN.
- Opciones:
  - A. QR = identificador de mesa; para unirse el cliente ingresa el PIN de 4 dígitos de la
    sesión. El QR precarga la mesa y pide PIN.
  - B. Token de unión firmado por sesión dentro del QR: obliga a reimprimir/mostrar QR cada
    sesión (inviable con sticker).
  - C. Unión por QR sin PIN con confirmación obligatoria + rate limit + visibilidad «sólo mis
    ítems», corrigiendo el texto.
- Recomendación: A con rate limiting fuerte por sesión/IP. IFR: «el QR identifica la mesa; el PIN de
  sesión, que muere al cerrar, impide pedir desde fuera con una foto».
- Contrapartidas: +1 paso; 10 000 combinaciones exigen bloqueo por intentos; personal debe
  re-mostrar PIN si el cliente llega tarde.

### 🟡 F4 — Asistencia: APP sin prueba de presencia por defecto y auto-cierre que no cubre turnos ausentes
- Evidencia: `schema.prisma:320` (`activeClockMethods @default([APP])`); `seed.ts:50-58` no lo
  sobrescribe; `attendance.service.ts:1171-1240` (APP sin verificación de presencia; QR solo si
  habilitado), `:523-525` (auto-cierre filtra `shiftId: { not: null }`); `prompt:276-281`,
  `docs/permisos.md:203-204` (PIN y geo no implementados).
- Contradicción:
  1. «Mínima fricción (APP por defecto)» frente a «prueba de presencia (QR/PIN/geo)»; marcar desde
     casa abre caja y pone al usuario «de turno».
  2. «Sólo se notifica a quien está de turno» + «si se olvida la salida se cierra automáticamente»
     frente a «asistencias sin turno programado nunca se cierran». Queda `OPEN` indefinidamente y
     secuestra avisos, reporte y bloqueo de QR.
- Opciones:
  - A. Cambiar default de `activeClockMethods` a `[QR]` (o `[APP, QR]` etiquetando APP como «sin
    verificación de presencia») en seed/esquema y guía clara.
  - B. Auto-cierre también para asistencias sin turno: al vencer jornada/día de negocio o tras N
    horas configurables, dejarla `PENDING_REVIEW`.
  - C. ADR que cierre el MVP en QR+APP (sin PIN ni geo) y corrija el prompt; o migración de
    columnas si se quieren conservar.
- Recomendación: A + B + C (alcance explícito). IFR: «cada asistencia abierta tiene forma de
  cerrarse y una prueba de presencia si el local la exige; los avisos nunca quedan secuestrados
  por un olvido».
- Contrapartidas: QR por defecto suma fricción y dependencia de pantalla del local (MANUAL como
  respaldo); auto-cierre por jornada puede cortar turnos no programados legítimos; ADR cierra
  expectativa de PIN/geo.

### 🟡 F5 — La pantalla QR de asistencia exige `asistencia.ver_todos`
- Evidencia: `attendance.controller.ts:124-129` (`GET /api/asistencia/qr` con
  `@RequirePermissions(asistencia.verTodos)`); `docs/permisos.md:125`; `prompt:277`.
- Contradicción: «cualquiera en el local muestra el código» frente a «sólo supervisión ve la
  asistencia de todos»: el monitor fijo exigiría una cuenta de supervisor siempre encendida,
  exponiendo datos de todo el personal.
- Opciones: A. Nueva hoja `asistencia.qr.pantalla` que sólo habilita `GET /api/asistencia/qr`;
  B. Token de pantalla por local; C. Cuenta dedicada con `ver_todos` (actual).
- Recomendación: A (toca `packages/shared/src/permissions.ts`, seed y `docs/permisos.md`). IFR:
  «mostrar el código QR del local es un permiso propio que no concede leer ni exportar
  asistencias».
- Contrapartidas: una hoja más; Administrador la recibe por seed; roles existentes no hasta
  editarlos; el monitor sigue necesitando sesión autenticada.

### 🟡 F6 — Reglas de destinatarios de notificación contradictorias y bloqueo de QR por asistencia
- Evidencia: `prompt:355-363` (asistencia abierta, permiso `recibir`, área del producto, «mesero
  asignado o todo el personal de turno de ese rol»), `:254`; `schema.prisma:183`
  (`User.preparationArea` único nullable), `:295` (`WorkShift.area`), `:593` (`Table.assignedWaiterId`);
  `docs/permisos.md:117`; `ADR-003`; roles personalizados sin semántica fija.
- Contradicción:
  - (a) Regla 3 exige área del producto, pero meseros/cajeros no tienen área y la regla 4 pide
    notificar al mesero asignado: se excluyen.
  - (b) «Personal de turno de ese rol» presupone roles fijos, pero son personalizados.
  - (c) Dos fuentes de área (`User.preparationArea` vs `WorkShift.area`) sin precedencia.
  - (d) «Sólo de turno» termina bloqueando pedidos QR si la asistencia está mal marcada aunque
    haya personal trabajando sin marcar; el monitor fijo no es persona «de turno».
- Opciones/Recomendación: destinatario push = usuarios con `notificaciones.pedidos.recibir` y área
  efectiva `shift.area ?? user.preparationArea` igual al área del producto; para mesa,
  `assignedWaiterId` si está de turno, si no, cualquier usuario de turno con permiso de
  aceptar/entregar. Separar **bandeja en vivo** (salas WebSocket por área/sesión, sin filtrar por
  asistencia) de **push** (filtrado por asistencia). Bloquear pedidos QR sólo si
  `blockQrOrdersWithoutStaff` y no hay destinatarios de turno ni conexión viva en área/sesión; si
  nadie, escalar a supervisor. Documentar en ADR/Fase 6. IFR: «la bandeja nunca deja un pedido sin
  ver; el push sólo molesta a quien está trabajando; un olvido de marcación no cierra la puerta al
  cliente si hay alguien conectado atendiendo».
- Contrapartidas: Fase 6 distingue dos mecanismos y prueba destinatarios; fallback por conexión
  depende de app abierta; precedencia de área puede sorprender si el turno no lleva área.

### 🟡 F7 — Permisos de bandeja y notificación no cierran el ciclo (`recibir` ≠ abrir `/pedidos`)
- Evidencia: `docs/permisos.md:37` (ruta `/pedidos` exige `mesas.pedidos.aceptar`), `:99`
  (`confirmar` sin endpoint), `:100` (`GET /api/pedidos` bajo `aceptar`), `:117`
  (`notificaciones.pedidos.recibir` sin endpoint); `permissions.ts:74-94`.
- Contradicción: «recibes el aviso» no implica «puedes abrir la bandeja»; `confirmar` es permiso
  sin ruta; un rol con `recibir` + `entregar` recibe pushes que abren un 403, o con `aceptar` sin
  `recibir` no se entera.
- Opciones: A. Hoja `mesas.pedidos.ver` para bandeja/ruta (`GET /api/pedidos`), acciones por sus
  hojas; destinatario push = `recibir` + al menos una acción de pedidos. B. Mantener `aceptar`
  como permiso de ruta y exigir `recibir` + `aceptar` en destinatarios. C. Validar en guardado de
  rol que `recibir` requiera al menos una hoja de pedidos.
- Recomendación: A (o B como mínimo). IFR: «todo usuario que recibe un aviso puede abrir la
  pantalla que abre el aviso y ejecutar al menos una acción de su rol; ninguna combinación válida
  del árbol deja rutas muertas».
- Contrapartidas: hoja nueva en seed/docs (roles existentes no la tendrán hasta editarse); actualizar
  guías del Módulo 12.

### 🟡 F8 — Dispositivo compartido vs. identidad por usuario y monitor fijo
- Evidencia: `schema.prisma:200-221,822-836` (`acceptedById`, `deliveredById`, `Attendance.userId`,
  `PushSubscription.userId`); `prompt:130-133,282,340-342`; `ADR-003`; no hay cambio de operador
  sin logout/login.
- Contradicción: tablets compartidas en barra/caja frente a responsabilidad individual,
  suscripción push y asistencia por usuario. El monitor fijo o se le abre asistencia todo el día
  (falsea reportes) o queda fuera de notificaciones.
- Opciones: A. Política MVP «una cuenta por dispositivo»; monitor fijo con cuenta dedicada que
  recibe bandeja en vivo por WebSocket (sin exigir asistencia para el canal de sala). B. Cambio de
  operador con PIN personal en dispositivo compartido (fuera de MVP). C. No definirlo (riesgo de
  compartir contraseña de administrador).
- Recomendación: A explícita en guía y contrato de Fase 6. IFR: «la responsabilidad se atribuye a
  una persona; la pantalla fija es un canal de sala, no un empleado ficticio; la asistencia nunca
  se falsea para mantener viva una pantalla».

### 🟢 Nits
- **N1** `ageConfirmedAt` duplicado en `TableSession` y `Guest`: en Fase 7 definir `Guest` como
  fuente (cada comensal declara) y que el de sesión sea derivado o se elimine.
- **N2** `POR_COBRAR` se asigna cuando ya está todo pagado (`checks.service.ts:350-359`) y recién
  pasa a `LIBRE` al cerrar sesión; el nombre sugiere lo contrario. Alinear etiquetas de Fase 5 y
  documentar semántica real; renombrar enum queda para migración futura.
- **N3** Caja única garantizada solo por lock de API (`ADR-008`): red de seguridad barata =
  índice único parcial `ON "CashRegister"("branchId") WHERE "status" = 'ABIERTA'`, traduciendo
  violación a `409`.
- **N4** Cobro bloqueado hasta que todo esté entregado: salida operativa sin código = dividir/mover
  ítems no entregados a otra cuenta abierta y cobrar los entregados; documentarlo en guía.
- **N5** `deviceId` del cliente como clave de rate limiting: en Fase 7 usar `sub` del JWT de
  sesión, IP y mesa, más token de dispositivo emitido por servidor si se quiere persistencia;
  `deviceId` solo para deduplicar alias dentro de la sesión.
- **N6** Multi-local en transversales: `PushSubscription` sin `branchId` (filtrar por asistencia
  abierta del local del pedido); `IdempotencyKey` único `(userId,key)` global (aceptable con UUID
  por acción; documentarlo); `GET /mesas` expone PIN de sesión activa a todo `mesas.ver` (confirmar
  con negocio).
- **N7** «Soporte offline básico» ambiguo en la PWA: definir offline = shell + caché de lectura
  marcada como desactualizada y escrituras bloqueadas con aviso; reintentos tras reconexión
  seguros con `Idempotency-Key` reutilizando la misma clave.
- **N8** Inmutabilidad de `ActivityLog` solo por convención (`ADR-004` la deja para Fase 8):
  programar trigger/revocación de UPDATE/DELETE en BD como red de seguridad.

## Acciones de mayor retorno
1. Cerrar F1 antes de Fase 5: decidir estado/campos de confirmación de pedidos QR (`POR_CONFIRMAR`
   o `confirmedBy/At` + endpoint) y reflejarlo en `docs/permisos.md` y ADR.
2. Corregir contrato de permisos (`shared`, seed y docs): hoja para ver bandeja
   (`mesas.pedidos.ver` o exigir `aceptar` en destinatarios), hoja `asistencia.qr.pantalla` para el
   monitor, y regla «quien recibe aviso puede abrir la bandeja».
3. Fijar política de asistencia: default QR (o documentar APP sin prueba de presencia), auto-cierre
   también para asistencias sin turno, y ADR que cierre alcance de métodos (PIN/geo fuera del MVP).
4. Escribir contrato de destinatarios de Fase 6: push por asistencia + área efectiva + permiso;
   bandeja en vivo por conexión WebSocket sin filtrar por asistencia; bloquear QR solo si no hay
   nadie de turno ni conexión viva; política «una cuenta por dispositivo» y monitor como canal.
5. Cerrar stock pendiente y credencial de mesa: reserva blanda derivada de `PENDIENTE` + caducidad
   (F2) y regla «QR identifica la mesa, PIN de sesión es la credencial» (F3) antes de la carta/join
   en Fase 7.
