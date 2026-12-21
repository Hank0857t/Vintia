# Stage 6 — Comprehension Test (egm-comprehension)

Revisor Goldfish: `egm-comprehension` (lector naíf, contexto fresco).
Documento objetivo: `docs/prompt-vintia.md` (670 líneas; FeatureRange = 1..End; sin plan detallado).
Contexto de apoyo: `AGENTS.md`, `CONSTRAINTS.md`, `docs/estado-proyecto.md`, `docs/permisos.md`,
`apps/api/prisma/schema.prisma`.

## Feature Spec Paraphrase

Vintia es una aplicación web para licorerías y bares con mesas: controla inventario y compras,
caja con apertura y cierre, mesas con sesiones y pedidos hechos por el personal o por clientes
desde el QR, cuentas compartidas, separadas o mixtas, notificaciones en tiempo real y push solo
al personal de turno, aceptación de cada ítem por un único responsable, asistencia y turnos,
historial inmutable, dashboard, roles personalizados con árbol de permisos y guías paso a paso en
el frontend. El MVP es de un solo local en Perú (PEN, IGV 18 % configurable, `America/Lima`) pero
el modelo debe quedar listo para multi-local; la facturación electrónica queda fuera pero su
módulo de ventas se deja separado. La propuesta técnica es un monorepo TypeScript con API NestJS
+ Prisma + PostgreSQL, panel del personal en React/Vite/PWA y app del cliente separada y
mobile-first, con WebSocket, Web Push, Zod y permisos resueltos en backend y reflejados en el
frontend. El documento pide construir todo esto en ocho fases y que cada pantalla tenga guía,
estado vacío y mensajes de prerrequisito.

## Detailed Implementation Plan Paraphrase

No existe un plan detallado en el documento: solo enumera ocho fases y pide empezar por la Fase 1
esperando confirmación entre ellas.

## Hallazgos

### Datos, caja y cuentas

**1. [Bloqueante] Qué entra en el «monto esperado» de caja**
- Ubicación: Módulo 4, líneas 161-166; regla 2, línea 617.
- Por qué confunde: dice que los cobros generan un ingreso «con el medio de pago (efectivo,
  tarjeta, Yape/Plin, otros)» y que el cierre compara «monto inicial + ingresos − egresos = monto
  esperado» contra el «monto contado», sin decir si los cobros con tarjeta/Yape/Plin suman al
  esperado. Si se cuentan, un cierre con ventas electrónicas descuadra contra el efectivo físico;
  si no, hay que excluirlos al calcular.
- Pregunta: ¿El esperado se calcula con todos los ingresos o solo con los de medio de pago
  EFECTIVO? ¿Cómo se identifica el medio de pago de cada movimiento de caja? ¿El «monto contado»
  es solo efectivo?

**2. [Bloqueante] Unicidad, cierre y titular de la caja**
- Ubicación: Módulo 4, líneas 161-166 y 618; guía «Cerrar caja», línea 530.
- Por qué confunde: habla siempre de «la caja abierta» en singular pero no dice si puede haber
  una sola caja abierta por local o una por empleado/turno. Tampoco dice si el cierre exige que
  no queden mesas abiertas o cuentas impagas, ni si la caja puede cerrarla alguien distinto de
  quien la abrió. «Historial por caja y por turno» (línea 166) no aclara si «turno» es el
  `WorkShift` programado o la propia jornada de caja. La línea 618 prohíbe «ventas» con caja
  cerrada, pero no define si un pedido registrado por el personal (aún sin cobrar) cuenta como
  venta; la línea 254 solo bloquea pedidos QR.
- Pregunta: ¿Cuántas cajas pueden estar abiertas a la vez y con qué regla? ¿Se puede cerrar caja
  con mesas o cuentas abiertas? ¿Quién puede cerrarla? ¿«Turno» en caja significa `WorkShift` o
  periodo de caja? ¿Con caja cerrada se pueden registrar pedidos del personal, o solo bloquear
  cobros y movimientos?

**3. [Bloqueante] Modo mixto y creación/asignación de cuentas en `SPLIT`**
- Ubicación: Módulo 5, líneas 184-189.
- Por qué confunde: `accountMode` solo tiene `SHARED` y `SPLIT`, y el «modo mixto» se describe
  aparte como mover ítems; no se sabe si es un tercer modo o una operación permitida en ambos. En
  `SPLIT` dice «una cuenta por comensal» pero no explica cuándo ni quién crea la cuenta de cada
  comensal (¿al unirse por QR?, ¿al primer pedido?, ¿el personal la crea?). ¿Puede un comensal sin
  cuenta pedir? Tampoco dice cuándo una cuenta queda «anulada», quién la anula ni con qué permiso
  (el árbol no tiene `mesas.cuentas.anular`). No dice si el total de una cuenta excluye ítems
  `ANULADO`, ni hasta cuándo se pueden mover ítems (¿tras pagos parciales?, ¿tras entregar?).
- Pregunta: ¿«Mixto» es un modo o una operación? ¿Cómo se crea y asigna cada `Check` en `SPLIT`, y
  quién puede pedir sin cuenta? ¿Qué condiciones y permiso rigen mover ítems y anular cuentas?
  ¿El total de la cuenta ignora ítems anulados?

**4. [Bloqueante] Reglas de cobro: parciales, mixto de medios, devolución**
- Ubicación: Módulo 5, líneas 187-188 y 529; Módulo 4, línea 164; regla 1, línea 616.
- Por qué confunde: el flujo de guía dice «elegir medio de pago → cobrar» (un medio por cobro),
  pero no dice si se admite pago parcial, sobrepago, ni pago con dos medios para una misma
  cuenta. Tampoco dice si se puede cobrar antes de que todos los ítems estén entregados. La regla
  1 dice que cobrar «cierra la cuenta de forma atómica», lo que choca con cuentas que quedan
  abiertas tras un parcial. No hay flujo ni permiso para revertir un cobro o un medio de pago
  equivocado, pese a que las reglas de inmutabilidad hablan de «reversa». Tampoco define cómo se
  confirma un pago Yape/Plin (¿referencia textual?, ¿captura?).
- Pregunta: ¿Se permiten pagos parciales y combinación de medios? ¿Se puede cobrar con ítems no
  entregados? ¿Cómo se revierte o corrige un pago? ¿Qué datos exige Yape/Plin y cómo se verifica?

**5. [Bloqueante] Estados y cierre de mesa**
- Ubicación: Módulo 5, líneas 188-192; guía, línea 529.
- Por qué confunde: el estado `CERRADA/INACTIVA` no dice si son dos estados o uno; en el esquema
  actual solo existe `INACTIVA`. No define qué dispara `POR_COBRAR`. Dice que la mesa «se cierra
  cuando todas las cuentas están pagadas o anuladas» (parece automático) pero la guía dice
  «cobrar → cerrar mesa» (parece acción manual). No dice si puede haber más de una sesión abierta
  por mesa ni qué pasa si se intenta cerrar con cuentas abiertas con consumo.
  «CERRADA/INACTIVA» mezcla cierre de sesión con desactivación de la mesa.
- Pregunta: ¿Cuál es el enum exacto y las transiciones? ¿Qué pasa exactamente para pasar a
  `POR_COBRAR`? ¿El cierre es automático o manual, y con qué permiso? ¿Qué ocurre si se cierra con
  cuentas pendientes? ¿Puede haber más de una sesión abierta por mesa?

### Pedidos y app del cliente

**6. [Bloqueante] `Liberar`, `Reasignar`, `Rechazar`, preparación y stock**
- Ubicación: Módulo 6, líneas 202-226, 232-235; árbol, líneas 565-566.
- Por qué confunde: al aceptar se descuenta stock (línea 218), pero «Liberar (vuelve a
  PENDIENTE)» (línea 220) no dice si devuelve el stock, ni desde qué estados se permite. Si no lo
  devuelve, volver a aceptar descontaría dos veces. «Reasignar» no se define (¿reasigna el
  responsable de un ítem aceptado?, ¿a qué estados aplica?, ¿quién lo recibe?). El árbol no tiene
  permisos para marcar «En preparación» ni «Listo»; no se sabe cuál de las hojas existentes los
  cubre. «Entregar» no dice desde qué estados se admite (¿de `PENDIENTE`?, ¿`LISTO` es
  obligatorio?). «Revertir entrega» no dice a qué estado vuelve ni si tiene efecto en stock.
  «Rechazar» no tiene permiso explícito (¿`anular` o `confirmar`?). Tampoco dice qué pasa si el
  stock se acaba entre crear un ítem `PENDIENTE` y aceptarlo: la carta muestra stock disponible y
  aceptar descuenta, pero no hay regla de reserva ni de mensaje al cliente.
- Pregunta: ¿Liberar revierte stock y desde qué estados? ¿Qué es y cómo funciona Reasignar? ¿Con
  qué permiso se marcan preparación y listo? ¿Desde qué estados se entrega y a cuál vuelve una
  reversión? ¿Qué permiso cubre Rechazar? ¿Se puede crear un pedido sin stock o se reserva al
  crear?

**7. [Bloqueante] Confirmación de pedidos QR y bloqueo por falta de personal**
- Ubicación: Módulo 7, líneas 252 y 254; Módulo 9, líneas 361-362; árbol, línea 565;
  configuración, línea 582.
- Por qué confunde: el ajuste por local dice que los pedidos de clientes «entran directo o
  requieren confirmación del personal», pero no define qué estado tiene un pedido pendiente de
  confirmación, si aparece en la bandeja, si el panel muestra «Confirmar» además de «Aceptar /
  Rechazar» (la línea 369 solo menciona Aceptar/Rechazar), ni si la confirmación es previa a
  `PENDIENTE` o equivale a aceptar. Existe la hoja `mesas.pedidos.confirmar`, pero no se explica
  su efecto ni si notifica antes o después de confirmar. Además hay contradicción: la línea 254
  dice que **no se aceptan** pedidos de cliente si no hay personal de turno, y la línea 362/582 lo
  presenta como ajuste configurable («bloquear pedidos QR si no hay personal»). Si el bloqueo está
  desactivado, no se entiende a quién se notifica cuando nadie cumple las reglas y la regla 7
  («solo se notifica al personal en turno») impediría avisar a un supervisor fuera de turno.
- Pregunta: ¿Qué ocurre exactamente en un pedido que requiere confirmación (estado, pantalla,
  permiso, notificación)? ¿Cómo funciona `mesas.pedidos.confirmar` respecto de `aceptar`? ¿El
  bloqueo por falta de personal es fijo o configurable? Si no se bloquea y no hay personal de
  turno, ¿quién recibe el aviso y con qué regla?

**8. [Bloqueante] Ingreso sin QR: «código/PIN de la mesa»**
- Ubicación: Módulo 5, líneas 173, 177-179; Módulo 7, línea 250.
- Por qué confunde: el QR apunta a `/m/{qrToken}` y se advierte que no se use solo el número de
  mesa, pero también se dice que el cliente puede entrar «ingresando el código/PIN de la mesa». No
  se define qué es el «código»: ¿el número de mesa?, ¿el PIN de 4 dígitos?, ¿ambos? Si el PIN es
  de 4 dígitos, no se dice si es único por local, cómo se resuelve una colisión entre mesas
  abiertas ni qué endpoint valida mesa + PIN y cómo evita fuerza bruta. Tampoco se dice qué pasa
  con los tokens de una sesión si el personal regenera el QR de la mesa con la sesión abierta.
- Pregunta: ¿Cómo ingresa un cliente sin escanear el QR: número de mesa + PIN, PIN único? ¿Qué tan
  único es el PIN y cómo se valida con rate limiting? ¿Regenerar el QR invalida algo de una sesión
  abierta?

**9. [Mayor] Identidad del `Guest`, `deviceId` y mayoría de edad**
- Ubicación: Módulo 5, líneas 180-182; Módulo 7, línea 250; Módulo 10, línea 416; regla 10, línea
  625.
- Por qué confunde: `Guest` se define como «(alias, deviceId)», pero `deviceId` nunca se define:
  ¿lo genera el cliente y se confía en él?, ¿cómo se evita que un dispositivo suplante a otro?,
  ¿qué pasa al cambiar de navegador o borrar datos? «El comensal que se une» aparece como evento
  de historial (línea 416) pero no hay un flujo de «unirse» definido (¿al escanear?, ¿al poner
  alias?, ¿al primer pedido?). La declaración de mayoría de edad se dice registrada en la sesión
  (`ageConfirmedAt`), aunque hay varios comensales: ¿la acepta cada uno o basta uno? ¿El servidor
  bloquea pedidos si no hay confirmación registrada? ¿El panel muestra el estado de edad al
  entregar?
- Pregunta: ¿Cómo se genera y valida `deviceId`? ¿Cuándo se crea exactamente el `Guest` y qué
  evento de historial produce? ¿El `ageConfirmedAt` es por sesión o por comensal y qué efecto
  tiene sobre el pedido?

**10. [Bloqueante] Idempotencia en escrituras del cliente**
- Ubicación: Módulo 6, líneas 229-230; regla 6, línea 621.
- Por qué confunde: exige `Idempotency-Key` en «todas las acciones del personal», pero no dice
  nada de las escrituras del cliente (crear pedido, cancelar), que son las más expuestas a doble
  toque y mala conexión. Tampoco define qué pasa ante la misma clave con una solicitud distinta, ni
  cuánto dura la clave, ni a qué ámbito pertenece (¿por usuario, por endpoint?).
- Pregunta: ¿Los endpoints públicos del cliente también exigirán clave de idempotencia (cabecera o
  generada en servidor)? ¿Qué se responde ante misma clave con distinto cuerpo y cuándo expira?

### Asistencia y notificaciones

**11. [Bloqueante] Métodos de marcación: PIN personal y geolocalización sin modelo**
- Ubicación: Módulo 8, líneas 276-280 y 284-324; configuración, línea 582; guía, línea 524.
- Por qué confunde: pide una «combinación configurable» de QR rotativo, PIN personal,
  geolocalización y marcación manual. No se sabe si es una lista de métodos alternativos (OR) o
  una combinación obligatoria (AND). El enum `ClockMethod` del ejemplo solo tiene `APP`, `QR`,
  `MANUAL`, `AUTO`: no hay valor para PIN ni para geolocalización, y el modelo no tiene columna de
  PIN personal ni coordenadas del local para el radio. El esquema actual (`schema.prisma`) tiene
  `geofenceRadiusMeters` pero no coordenadas, y `docs/permisos.md` dice que PIN personal y
  geolocalización no se implementaron «porque no existen columnas». Tampoco se define cada cuánto
  rota el QR ni quién puede mostrar la pantalla del QR. La guía «Marcar asistencia» habla de
  «(QR/PIN)», lo que asume que el PIN existe.
- Pregunta: ¿`activeClockMethods` es una lista de métodos permitidos (el usuario elige uno) o una
  combinación obligatoria? ¿El PIN personal y la geolocalización están en el alcance? Si sí, ¿qué
  columnas/enum y coordenadas se agregan al modelo, y cuál es el periodo de rotación del QR?

**12. [Mayor] Cierre automático, `PENDING_REVIEW` y correcciones**
- Ubicación: Módulo 8, líneas 271, 281, 300-316, 332.
- Por qué confunde: el cierre automático deja la asistencia en `PENDING_REVIEW`, y «de turno»
  exige `status = OPEN`, pero no dice qué hace un supervisor al revisar: ¿cambia el estado a
  `CLOSED`?, ¿corrige `clockOutAt`?, ¿se conserva el valor original en algún lado? Si la tabla
  `Attendance` se modifica, choca con la regla de historial inmutable (se compensa con
  `ActivityLog`, pero no se dice). Tampoco dice si alguien con `PENDING_REVIEW` puede iniciar una
  nueva asistencia o abrir caja. El cierre automático se ancla al «turno programado», pero
  `shiftId` es opcional: ¿qué pasa si no hay `WorkShift` asociado?
- Pregunta: ¿Qué cambia exactamente una corrección sobre `Attendance` y cómo se conserva el valor
  original? ¿Puede alguien con `PENDING_REVIEW` abrir una nueva asistencia o caja? ¿Qué sucede con
  el cierre automático cuando la asistencia no tiene turno programado?

**13. [Mayor] Destinatarios de notificaciones: «rol», «supervisor» y área**
- Ubicación: Módulo 9, líneas 354-363; árbol, línea 569.
- Por qué confunde: Módulo 1 dice que **no hay roles fijos** (los roles los crea el
  administrador), pero Módulo 9 razona con roles y personas: «notificar a todo el personal de turno
  de ese rol», «notificar a un supervisor o administrador», «mesero asignado». No hay campo que
  marque un rol como supervisor ni permiso que lo exprese; «administrador» es el rol de sistema,
  pero «supervisor» es solo un ejemplo de rol personalizado. Tampoco se resuelve la fuente del
  área: la línea 358 dice que el usuario «pertenece al área del producto» y la línea 569 dice que
  «el área sale de la configuración del usuario o turno» (¿qué pasa si `User` y `WorkShift`
  discrepan o están vacíos?). «Zonas asignadas por mesero» (línea 359) no existe en el modelo de
  datos descrito (las mesas tienen número, no zona; no hay asignación de zonas a usuarios).
- Pregunta: ¿Qué permiso o atributo identifica a un «supervisor» para escalamiento? ¿Qué rol es
  «ese rol» si los roles son personalizados? ¿Cuál es la precedencia entre el área del usuario y
  la del turno, y qué pasa si falta? ¿Existe asignación de zonas o solo mesero asignado a mesa?

### Permisos y alcance de Fase 5

**14. [Bloqueante] Permisos faltantes o sin pantalla/acción clara**
- Ubicación: Módulo 2, línea 136; árbol, líneas 546-580; guías, línea 532.
- Por qué confunde: la convención dice que cada pantalla exige un permiso `.ver`, pero varias
  pantallas no tienen hoja `.ver` o usan una de acción: Caja tiene `caja.movimientos.ver`, Pedidos
  parece depender de `mesas.pedidos.aceptar`, Configuración solo tiene
  `configuracion.local.editar` (¿editar implica ver?), Turnos solo `turnos.gestionar`. No hay
  permiso para las transiciones «En preparación» y «Listo». No hay permiso para anular una cuenta
  (`mesas.cuentas.anular`) ni para revertir un cobro. La pantalla del QR rotativo de asistencia no
  tiene permiso asignado (¿`asistencia.ver_todos`?). La guía del Dashboard (línea 532) habla de
  «exportar» pero Módulo 11 no pide exportación de dashboard ni existe permiso
  `dashboard.*exportar*`. La guía de «Cuentas y cobro» filtra pasos por permisos (línea 477) pero
  el ejemplo de paso no tiene campo de permiso.
- Pregunta: ¿Cuál es la lista cerrada de hojas y la correspondencia ruta → permiso de cada pantalla
  para la Fase 5? ¿Qué hojas faltan (preparar, listo, anular cuenta, revertir cobro, ver QR de
  asistencia)? ¿El dashboard exporta y con qué permiso? ¿Cada paso de guía lleva su propio
  permiso?

**15. [Mayor] Contenido exacto de la Fase 5 y dependencia de la Fase 6**
- Ubicación: Fases, línea 647; Módulo 2, línea 142; Módulo 9, línea 369.
- Por qué confunde: la Fase 5 enumera «roles con árbol, asistencia, y las pantallas de cada módulo
  (inventario, caja, mesas y pedidos, historial)» pero omite pantallas de **usuarios**,
  **programación de turnos** y **configuración del local**, aunque las guías y permisos las exigen
  y el backend de turnos ya existe. Incluye «historial» aunque las Fases 3 y 4 no enumeran la
  implementación del backend de historial (solo `ActivityLog`). También exige en Fase 5 refrescar
  permisos al recibir `permissions.updated` por WebSocket y la bandeja con sonido/contador, cosas
  del gateway y `NotificationService` que se listan en la Fase 6. ¿Se implementa en Fase 5 un
  gateway mínimo o se posponen esas partes?
- Pregunta: ¿La Fase 5 incluye usuarios, turnos, configuración y consulta/exportación de
  historial? ¿Qué se hace con el WebSocket `permissions.updated` y la bandeja en tiempo real: se
  posponen a Fase 6 o se adelanta el gateway?

**16. [Mayor] Ajustes del local y `LocalSettings` sin catálogo cerrado**
- Ubicación: Módulo 7, línea 259; configuración, línea 582; modelo, línea 596.
- Por qué confunde: dice «según configuración» para que un guest vea/cancele pedidos de su cuenta
  compartida, pero esa opción no está en la lista de ajustes de la línea 582 ni en el esquema
  actual. «Ajuste por local» se usa como sinónimo de configuración sin definirlo. La lista de
  ajustes es prosa y no queda claro qué campos, valores por defecto y validaciones tiene
  `LocalSettings`; por ejemplo, no aparece el periodo de rotación del QR de asistencia ni la
  configuración de visibilidad de pedidos compartidos.
- Pregunta: ¿Cuál es la lista definitiva de campos de `LocalSettings`, con tipo, valor por defecto
  y efecto? ¿La visibilidad/cancelación de pedidos ajenos en modo compartido es un ajuste y cuál
  es su valor por defecto?

**17. [Mayor] Precio, IGV y snapshot fiscal**
- Ubicación: Supuestos, línea 24; Módulo 6, línea 238; reglas, líneas 616-624; modelo, línea 591.
- Por qué confunde: el documento solo dice «IGV 18 % configurable» y que `unitPrice` se copia en
  el ítem. No dice si el precio de venta incluye IGV o no, si la tasa es del local o por producto
  (exonerados), cómo se redondean base e IGV, ni qué campos de impuesto se copian al ítem. El
  esquema actual ya optó por tasa e `priceIncludesIgv` por producto y snapshot de `taxRate`,
  `priceIncludesIgv`, `taxableBase`, `igvAmount`, `lineTotal` en `OrderItem`, cosa que el
  documento no describe. Un lector nuevo no puede diseñar el cálculo de totales con solo este
  documento.
- Pregunta: ¿El precio de venta incluye IGV? ¿La tasa es por local o por producto y puede haber
  exonerados? ¿Cuál es la regla de redondeo y qué campos fiscales se copian en `OrderItem`?

**18. [Mayor] Desalineación con el modelo y permisos ya implementados**
- Ubicación: modelo, líneas 586-611; árbol, líneas 546-580; comparado con `schema.prisma` y
  `docs/permisos.md`.
- Por qué confunde: el documento no menciona `Brand` ni los permisos
  `inventario.marcas.{ver, gestionar}` que ya existen; tampoco `Customer`, `RefreshToken`,
  `ProductPriceHistory`, `DocumentSeries`/`BillingDocument` ni los campos
  `taxRate`/`priceIncludesIgv`/`taxableBase`/`igvAmount`/`lineTotal`; el estado de mesa del
  esquema es `INACTIVA`, no `CERRADA/INACTIVA`; los eventos `order.item.reassigned`,
  `order.item.preparing`, `order.item.delivery_reverted`, `check.paid` y
  `attendance.duty.changed` existen o se necesitan pero no están en la lista de eventos de la
  línea 366. Como la línea 26/670 dice preguntar antes de cambiar el modelo, alguien que lea solo
  la spec no sabe si estos elementos son extensiones aprobadas o contradicciones que debe corregir.
- Pregunta: ¿La spec es la fuente de verdad y hay que corregir el código/permisos a su lista, o el
  modelo y permisos ya implementados (marcas, snapshot fiscal, eventos) son la versión aceptada y
  se actualiza el documento?

### Historial, eventos y guías

**19. [Mayor] `ActivityLog`: dos mecanismos de escritura y catálogo de eventos**
- Ubicación: Módulo 10, líneas 410, 413-421; Módulo 9, línea 366.
- Por qué confunde: la línea 410 dice que los servicios emiten eventos de dominio con
  `EventEmitter2` y «un listener los persiste», y en la misma frase dice que en operaciones
  críticas el registro se escribe dentro de la misma transacción. No se entiende si el listener es
  síncrono y transaccional, o si para las críticas el servicio escribe directo y el listener no
  debe duplicar. Tampoco hay una lista única y cerrada de valores de `action`/`entityType`: la
  tabla de eventos por área es descriptiva y la lista de tiempo real (línea 366) omite eventos que
  la propia lógica necesita (`order.item.reassigned`, `order.item.preparing`,
  `order.item.delivery_reverted`, `check.paid`, avisos de asistencia). La pantalla de Historial
  filtra por «tipo de evento» (línea 424) y no hay catálogo para poblar ese filtro.
  `historial.ver_propio` («solo lo propio») no dice si es «acciones ejecutadas por mí» o «eventos
  de mis mesas/turno».
- Pregunta: ¿Qué eventos se persisten por listener y cuáles por escritura transaccional directa,
  y cómo se evita duplicar? ¿Dónde está la lista cerrada de `action`/`entityType` que usa la UI de
  Historial? ¿«Ver propio» significa actor = usuario o algo más?

**20. [Menor] Guías: tipos y permisos por paso**
- Ubicación: Módulo 12, líneas 460-478, 532.
- Por qué confunde: `GuideDefinition` se usa en el ejemplo pero no se define; el ejemplo de paso
  no tiene campo `permission`, aunque la línea 477 exige filtrar pasos «si alguno apunta a una
  acción que el usuario no puede hacer». La guía del Dashboard pide «exportar» (línea 532) sin
  requisito ni permiso de exportación en Módulo 11. El estado de `UserGuideProgress`
  (`COMPLETED`/`SKIPPED`) no cubre «pendiente» más que por ausencia de fila; al subir `version` no
  queda claro si se conserva la fila anterior o se reemplaza.
- Pregunta: ¿Cuál es la forma completa de `GuideDefinition` y del paso (con permiso por paso)?
  ¿El Dashboard tiene exportación? ¿Cómo se persiste el estado al subir la versión de una guía?

**21. [Menor] «Soporte offline básico» sin alcance**
- Ubicación: Stack, línea 51.
- Por qué confunde: no dice qué debe funcionar sin conexión: ¿solo cargar el shell?, ¿ver carta
  cacheada?, ¿encolar pedidos del personal o del cliente? Sin eso no se puede diseñar la Fase 5/7
  ni saber qué se prueba.
- Pregunta: ¿Qué operaciones concretas deben funcionar offline y cuáles deben fallar con mensaje
  claro?

**22. [Menor] Términos sobrecargados y referencias cruzadas**
- Ubicación: líneas 141 y 177 («sesión»), 180 y 185 («cuenta»), 166, 269-272 y 365 («turno»),
  164.
- Por qué confunde: «sesión» se usa para la sesión de login y para `TableSession`; «cuenta» para
  la cuenta de usuario («sin crear cuenta») y para el `Check` de cobro; «turno» para el `WorkShift`
  programado, para «estar de turno» y para el periodo de caja. La línea 164 remite a «Módulo 6»
  para los cobros de cuentas, pero las cuentas están en el Módulo 5. «Módulo de ventas separado»
  (líneas 25 y 624) no se define: no hay módulo con ese nombre, solo Pedidos/Cuentas/Cobros.
- Pregunta: ¿Se fija un glosario corto (sesión de mesa vs sesión de usuario; cuenta de cobro vs
  cuenta de usuario; turno programado vs de turno vs caja)? ¿La referencia de la línea 164 debe
  ser Módulo 5? ¿Qué módulo es el «módulo de ventas separado» y cuál es su frontera para la
  facturación futura?

**23. [Menor] Decisiones técnicas que quedan abiertas en el texto**
- Ubicación: líneas 39 y 657; línea 41; línea 408; Módulo 3, líneas 150-155.
- Por qué confunde: dice «class-validator o Zod» pero luego exige Zod; «memoria o Redis»;
  «revocar permisos o trigger» para la inmutabilidad de `ActivityLog`; el Módulo 3 no menciona
  `MERMA` como flujo concreto (solo aparece en la lista de tipos de movimiento) ni la anulación de
  compras (aunque el árbol tiene `inventario.compras.anular`). Son decisiones que el implementador
  no puede cerrar sin preguntar y que afectan migraciones o dependencias.
- Pregunta: ¿Se fija Zod, caché en memoria y trigger SQL (o revocación de permisos)? ¿Cómo se
  registra una `MERMA` y quién puede hacerlo (¿es un ajuste con tipo o una acción aparte)? ¿La
  anulación de compra es parte del alcance aunque Módulo 3 no la describa?

---

Nota del orquestador: varias de estas ambigüedades ya quedaron resueltas en el código y en
`docs/permisos.md` / ADRs de la Fase 4 (PIN personal y geolocalización fuera de alcance, snapshot
fiscal, una caja abierta por local, pago parcial, estados de mesa, `preparar`/`listo`, etc.). El
informe consolidado distingue cuáles son huecos reales de la especificación que conviene corregir
o decidir antes de Fase 5 y cuáles ya están cerrados por la implementación.
