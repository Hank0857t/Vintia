# Revisión de estilo — `docs/prompt-vintia.md` (egm-style)

- Revisor: Goldfish `egm-style` (editor técnico, contexto fresco). Fecha: 2026-12-20.
- Rango revisado: líneas 1–670. Contexto: `AGENTS.md`, `CONSTRAINTS.md`,
  `docs/estado-proyecto.md`, `docs/permisos.md`, `README.md`, `schema.prisma`, `enums.ts`,
  `permissions.ts`, `orders.service.ts`.

## Resumen
- 7 bloqueantes: multi-local, métodos de asistencia, stock por local, ciclo de mesa/cuentas,
  auditoría transaccional, IGV/facturación y confirmación de pedidos QR.
- 16 mayores: terminología, estados y acciones de pedidos, caja, notificaciones, permisos,
  entidades, guías, eventos, decisiones abiertas, idempotencia, dashboard y alcance de Fase 5.
- 5 nits y 4 caveats con acción editorial.

## 🔴 Blocker

### 1. Multi-local: «sin implementarlo» contradice el modelo obligatorio
- Evidencia: L23, L600, L605–L608; snippets L289–L325, L382–L405, L593.
- Texto actual: «Preparación para multi-local (sin implementarlo en el MVP)»; «`branchId`
  obligatorio…»; «ningún endpoint ni consulta debe asumir que existe un único local»; los modelos
  de `WorkShift`, `Attendance` y `ActivityLog` no muestran `branchId`.
- Problema: la sección exige `Branch`, `branchId`, `StockLevel`, `UserBranch` y `BranchContext`
  desde Fase 1, pero el título dice que no se implementa; los snippets contradicen L605.
- Texto sugerido: «Preparación para multi-local (modelo y contexto de local desde la Fase 1; sin
  interfaz multi-local en el MVP)». Añadir: «El `branchId` de la petición se resuelve desde
  `X-Branch-Id` o el local por defecto del usuario; si el usuario no está asignado, responder
  `403`.» Agregar `branchId` a los snippets o indicar que son parciales.

### 2. Asistencia: métodos prometidos que el enum y el modelo no soportan
- Evidencia: L276–L281, L287, L300–L316, L524, L582; `docs/permisos.md` L203–L204.
- Texto actual: «PIN personal» y «Geolocalización opcional…»; `ClockMethod { APP QR MANUAL AUTO }`;
  configuración con «radio de geolocalización»; guía «Iniciar turno (QR/PIN)».
- Problema: no hay `PIN` ni `GEO` en el enum ni columnas de ubicación; la implementación excluyó
  PIN y geolocalización.
- Texto sugerido: decidir una opción. Si quedan fuera: «Métodos del MVP: `APP`, `QR` (código
  rotativo del local con expiración y límite de intentos) y `MANUAL` (supervisor con motivo). `PIN`
  personal y geolocalización quedan fuera del MVP; si se incorporan, añadir `PIN`/`GEO` a
  `ClockMethod` y columnas de evidencia en una migración.» Ajustar L524 a «Iniciar turno (QR o
  APP)» y quitar «radio de geolocalización» de L582.

### 3. Stock: `Product` vs `StockLevel` por local
- Evidencia: L151–L153, L606, L619.
- Texto actual: «`Product` incluye… stock mínimo»; «El stock actual se deriva de los movimientos
  (o se mantiene como saldo en `Product`…)»; «El stock es por local en `StockLevel`… que reemplaza
  al saldo dentro de `Product`».
- Problema: tres versiones incompatibles. Las alertas se definen «por producto» cuando deben ser
  por producto y local.
- Texto sugerido: «`Product` no guarda stock ni stock mínimo. El stock y el stock mínimo son por
  local en `StockLevel(productId, branchId, quantity, minStock)`. Cada `InventoryMovement` actualiza
  `StockLevel.quantity` en la misma transacción. Las alertas se calculan por producto y local
  (`quantity <= minStock`).»

### 4. Ciclo de vida de mesa y cuentas: estados y cierre no unívocos
- Evidencia: L184–L192.
- Texto actual: `accountMode` `SHARED`/`SPLIT`, «Modo mixto», «La mesa se cierra cuando todas las
  cuentas están pagadas o anuladas», estados `LIBRE`, `OCUPADA`, `POR_COBRAR`,
  `CERRADA/INACTIVA`.
- Problema: «modo mixto» parece tercer valor de enum; el cierre automático deja sin sentido
  `POR_COBRAR`; `CERRADA/INACTIVA` mezcla cierre de sesión con desactivación; no se enumeran
  estados de `Check`.
- Texto sugerido: «`TableSession.accountMode` solo admite `SHARED` o `SPLIT`. `SHARED`: una sola
  cuenta abierta para la sesión. `SPLIT`: varias cuentas abiertas; cada cuenta puede asociarse a
  un `Guest` (`Check.guestId?`). El “modo mixto” no es un tercer valor: es una operación de `SPLIT`
  en la que el personal mueve ítems entre cuentas abiertas. Estados de cuenta: `ABIERTA`, `PAGADA`,
  `ANULADA`. Estados de mesa: `LIBRE → OCUPADA` al abrir la sesión; `OCUPADA → POR_COBRAR` cuando no
  quedan cuentas `ABIERTA`; `POR_COBRAR → LIBRE` al cerrar la sesión con `mesas.sesiones.cerrar`.
  `INACTIVA` es la mesa desactivada; no existe el estado `CERRADA` y la mesa no se cierra
  automáticamente al pagar. El cambio a `SHARED` solo se permite si queda una cuenta abierta.»

### 5. `ActivityLog`: listener de eventos vs escritura transaccional
- Evidencia: L410, L645.
- Texto actual: «Los servicios emiten eventos de dominio (`EventEmitter2`) y un listener los
  persiste. Para operaciones críticas… el registro se escribe dentro de la misma transacción…».
- Problema: un listener asíncrono no garantiza escribirse en la transacción; si falla queda un
  cambio sin huella. La arquitectura implementada escribe directo en la transacción y emite eventos
  después del commit.
- Texto sugerido: «Las operaciones críticas escriben `ActivityLog` mediante
  `ActivityService.record(entry, tx)` dentro de la misma transacción que el cambio. Los eventos de
  dominio (`EventEmitter2`) se emiten después del commit y no se usan para persistir auditoría.»

### 6. IGV, snapshot fiscal y límite con facturación electrónica
- Evidencia: L24–L25, L151, L238, L242, L624.
- Texto actual: «Impuesto: IGV 18% (configurable)»; «el módulo de ventas debe quedar separado»;
  `Product` sin tasa ni precio con IGV; `OrderItem` solo copia `unitPrice`.
- Problema: «configurable» no dice nivel ni si el precio incluye IGV; la lista de campos de
  `OrderItem` omite el snapshot fiscal; «módulo de ventas separado» no identifica entidad/evento;
  no hay módulo `ventas` sino pedidos/caja y un `billing` futuro que consume `check.paid`.
- Texto sugerido: «IGV configurable por producto (`Product.taxRate`, por defecto 18.00) y precio
  con IGV incluido por defecto (`Product.priceIncludesIgv = true`); la tasa por defecto del local
  se guarda en `LocalSettings.taxRate`.» Añadir en L238/L242: «`OrderItem` copia al crear el pedido
  `unitPrice`, `taxRate`, `priceIncludesIgv`, `taxableBase`, `igvAmount` y `lineTotal`; la base y el
  IGV se calculan en el servidor.» Reemplazar L25/L624 por: «La facturación electrónica no está en
  el MVP. Al quedar una cuenta `PAGADA` se emite `check.paid` después del commit; un módulo
  `billing` posterior consume ese evento y usa el snapshot fiscal, sin modificar pedidos, caja ni
  cuentas.»

### 7. Confirmación de pedidos QR sin estado, campos ni transición
- Evidencia: L252, L202–L207, L242, L565; `docs/estado-proyecto.md` L61–L63.
- Texto actual: «los pedidos de clientes entran directo o requieren confirmación del personal (por
  defecto, requieren confirmación)»; el árbol incluye `mesas.pedidos.confirmar`, pero no hay
  estado, campo ni paso.
- Problema: no se sabe si confirmar es estado nuevo, flag previo a `PENDIENTE`, si impide
  notificar o si equivale a aceptar. El estado-proyecto registra que requiere cambio de modelo.
- Texto sugerido: «Con `LocalSettings.requireOrderConfirmation = true` (por defecto), el pedido
  creado por un cliente nace `PENDIENTE` con `confirmedAt = null`; no aparece en la bandeja de
  aceptación ni dispara notificaciones hasta que un usuario con `mesas.pedidos.confirmar` lo
  confirme (`confirmedAt`, `confirmedById`). Confirmado, sigue el flujo normal
  `PENDIENTE → ACEPTADO`. Si el ajuste es `false`, `confirmedAt` se completa al crear.» Agregar
  `confirmedAt?` y `confirmedById?` a `OrderItem` o el estado/flag equivalente.

## 🟡 Major

### 8. «Pedido» e «ítem» como sinónimos; no existe `Order`
- Evidencia: L14, L202–L221, L242, L351, L369, L528. El flujo y `/api/pedidos/:id` operan sobre
  `OrderItem`, pero «pedido» se usa para ítem y conjunto.
- Texto sugerido: añadir en la introducción: «En esta especificación, “pedido” e “ítem” son
  sinónimos de `OrderItem`; no existe una entidad `Order` que agrupe ítems. El `:id` de
  `/api/pedidos/:id` es `OrderItem.id`.»

### 9. Transiciones y acciones de pedidos: estado, stock y permisos incompletos
- Evidencia: L202–L207, L220–L221, L242, L369, L528. El diagrama sugiere preparación obligatoria y
  `LISTO` como única etapa opcional; la implementación permite `ACEPTADO → ENTREGADO` y
  `EN_PREPARACION → ENTREGADO`. No se indica que `Liberar` solo aplique a `ACEPTADO` ni que deba
  revertir stock (sin eso una nueva aceptación duplica descuento). `Reasignar` no define estados ni
  permiso. «Rechazar» no tiene permiso/endpoint propios (UI usa anulación con
  `mesas.pedidos.anular`). Falta `preparedAt` en la línea de tiempo.
- Texto sugerido: «Transiciones: `PENDIENTE → ACEPTADO`; `ACEPTADO → EN_PREPARACION` (opcional);
  `EN_PREPARACION → LISTO` (opcional); `ACEPTADO`, `EN_PREPARACION` o `LISTO` → `ENTREGADO`;
  `ANULADO` con motivo desde cualquier estado anterior a `ENTREGADO`. `Liberar` solo aplica a
  `ACEPTADO`, revierte stock con `REVERSA` y vuelve a `PENDIENTE`. `Reasignar` cambia
  `acceptedById` en `ACEPTADO`, `EN_PREPARACION` o `LISTO` y exige `mesas.pedidos.reasignar`.
  “Rechazar” es la anulación en UI de un ítem `PENDIENTE` con `mesas.pedidos.anular`; no existe
  permiso `rechazar`.» Agregar `preparedAt?` e indicador de stock descontado a campos de L242.

### 10. Caja: cierre, unicidad y alcance con caja cerrada
- Evidencia: L161–L166, L618. «Debe cuadrar» sugiere que no se puede cerrar con diferencia, pero
  se registra sobrante/faltante. No existe la regla de una sola caja abierta por local. «Ventas»
  es ambiguo frente a «pedidos». L164 remite a «Módulo 6» y debe ser Módulo 5.
- Texto sugerido: «Solo puede existir una `CashRegister` abierta por local; abrir otra responde
  `409`. Al cerrar se calcula `esperado = monto inicial + ingresos − egresos`; se ingresa
  `contado` y se guarda `diferencia = contado − esperado` (positiva = sobrante, negativa =
  faltante). El cierre se permite con diferencia y registra quién cerró y la nota. Con la caja
  cerrada no se pueden registrar pedidos, cobros ni movimientos (`409`). Los cobros de cuentas
  (Módulo 5) generan un `CashMovement` `INGRESO` en la caja abierta con medio de pago
  (`EFECTIVO`, `TARJETA`, `YAPE_PLIN`, `OTRO`).»

### 11. Notificaciones: precedencia de área, «supervisor» y bloqueo QR
- Evidencia: L252–L254, L354–L363, L569. La regla 4 permite notificar a un mesero fuera del área
  del producto y contradice la regla 3. «Ese rol» remite a roles configurables; no hay entidad
  para «zonas asignadas». «Supervisor» no tiene rol fijo ni condición verificable. El área tiene
  dos fuentes sin precedencia (`User.preparationArea` y `WorkShift.area`). El bloqueo QR es
  obligatorio en L254 y opcional en L362/L582.
- Texto sugerido: «Área del usuario = `WorkShift.area ?? User.preparationArea`; sin área no recibe
  avisos por área. Se notifica al personal en turno (`Attendance.status = OPEN`, sin descanso
  abierto) con `notificaciones.pedidos.recibir` y área igual a `Product.preparationArea`. Si
  `Table.assignedWaiterId` existe y está en turno, se le notifica aunque su área no coincida. Si no
  hay mesero asignado o no está en turno, se notifica a todo el personal en turno con
  `notificaciones.pedidos.recibir` que cumpla el criterio por permiso (p. ej.
  `mesas.pedidos.entregar`); no usar el nombre de rol. Si no hay destinatarios y
  `blockQrOrdersWithoutStaff = true`, rechazar pedidos QR con "Pronto te atenderemos"; si es
  `false`, notificar a usuarios en turno con `asistencia.ver_todos` y, como último recurso, al rol
  de sistema `Administrador`. Eliminar "zonas asignadas por mesero" o agregar su entidad; el modelo
  actual solo tiene `Table.assignedWaiterId`.»

### 12. Términos sobrecargados: cuenta, local y turno
- Evidencia: L166, L180, L184–L185, L426, L604–L605. «Cuenta» = cuenta de usuario y cuenta de
  consumo; «local» = sede y configuración; «turno» = `WorkShift` y sesión de caja.
- Texto sugerido: glosario: «`cuenta` (`Check`) = cuenta de consumo de una sesión; `cuenta de
  usuario` = `User`. `local` = sede (`Branch`); no usar “sucursal” como entidad distinta. `turno`
  (`WorkShift`) = turno programado del personal; la apertura y cierre de caja se denomina “sesión
  de caja”.» Cambiar L166/L426 a «Historial por sesión de caja o por turno del personal» y L180 a
  «sin crear cuenta de usuario».

### 13. Acceso manual del cliente: ¿código, PIN o token?
- Evidencia: L177–L179, L250. No queda claro si sin QR se pide `qrToken`, número de mesa, PIN o
  combinación.
- Texto sugerido: «Acceso del cliente: (a) QR: `/m/{qrToken}`; (b) ingreso manual: número de mesa
  (`Table.number`) y PIN de 4 dígitos de la sesión abierta. El backend valida `branchId` + `number`
  + PIN, aplica rate limiting y emite el JWT temporal de la sesión; el PIN no identifica una sesión
  por sí solo.» Sustituir «código/PIN» y «código» por «PIN» o «qrToken» según el caso.

### 14. «Endpoints públicos» frente a JWT de invitado
- Evidencia: L65, L180, L256–L259, L632. Llamar «públicos» a endpoints autenticados con JWT de
  invitado puede llevar a marcarlos `@Public()` en NestJS.
- Texto sugerido: «La app del cliente consume endpoints de invitado (`/api/publico/...`) sin cuenta
  de usuario, autenticados con el JWT temporal de sesión de mesa y con rate limiting. No son rutas
  `@Public()` del backend; `@Public()` queda reservado para `health`, `login` y `refresh`.»

### 15. Árbol de permisos desactualizado y convención `.ver` incumplida
- Evidencia: L136, L150, L546–L580, L579. Falta `inventario.marcas.{ver, gestionar}`; la ruta
  `/configuracion` usa `.editar`, no `.ver`, y L136 no registra la excepción.
- Texto sugerido: agregar `inventario.marcas.{ver, gestionar}` al árbol y lista de inventario;
  añadir excepción de Configuración con `configuracion.local.editar` como permiso de ruta; alinear
  el árbol con `PERMISSIONS`/`PERMISSION_TREE`.

### 16. Lista de entidades mínimas omite multi-local y soporte
- Evidencia: L588–L596, L604–L607. La lista dice «todas» pero omite `Branch`, `UserBranch`,
  `StockLevel`, `Brand`, `RefreshToken`, `ProductPriceHistory`, `Customer`, `DocumentSeries`,
  `BillingDocument`, `BillingDocumentItem`.
- Texto sugerido: agregar esas entidades o aclarar «entidades mínimas del MVP; las de multi-local y
  facturación están en las secciones siguientes».

### 17. Guías y estados de cliente prometen funciones no especificadas
- Evidencia: L253, L511, L524, L530, L532, L538. «Imprimir QR» y «exportar Dashboard» no existen
  en módulos/árbol; «egresos pendientes» no tiene concepto; faltan `LISTO` en estados de cliente;
  guía de asistencia menciona PIN.
- Texto sugerido: quitar «imprimir sus QR» salvo que se defina endpoint/plantilla; quitar
  «→ exportar» de guía Dashboard salvo que se defina exportación/permiso; cambiar «egresos
  pendientes» por «egresos del turno» o definirlo; agregar `LISTO` («listo para entregar») a L253 y
  L538 o declarar que el cliente no ve ese estado.

### 18. Lista de eventos incompleta y mezcla eventos de dominio con WebSocket
- Evidencia: L366, L417–L418, L624; `docs/permisos.md` L276–L280. Faltan
  `order.item.preparing`, `order.item.reassigned`, `order.item.delivery_reverted`, `check.paid` y
  `attendance.duty.changed`; mezcla eventos WebSocket con dominio.
- Texto sugerido: separar «Eventos de dominio (`DOMAIN_EVENTS`, mínimo: …)» de «Eventos WebSocket
  (`permissions.updated`, etc.)»; definir si la lista es exhaustiva y si `check.paid` se emite
  después del commit.

### 19. Decisiones abiertas presentadas como requisitos
- Evidencia: L39, L41, L47, L408, L451, L631. «class-validator o Zod»; «memoria o Redis»;
  «Recharts (o Apache ECharts)»; «Revocar esos permisos… o usar un trigger»; «react-joyride»;
  «argon2 o bcrypt».
- Texto sugerido: fijar valores: Zod + `ZodValidationPipe` y esquemas de `packages/shared`; caché
  de permisos en memoria por proceso, TTL 60 s, una sola instancia de API, Redis fuera del MVP;
  Recharts; `driver.js`; `argon2id`; en L408 elegir un mecanismo de inmutabilidad.

### 20. Contrato de idempotencia incompleto
- Evidencia: L229–L230, L621. No dice métodos, excepciones, longitud, vigencia, liberación de
  reserva ante fallo ni misma clave con otra solicitud.
- Texto sugerido: «Toda escritura del personal (`POST`, `PATCH`, `PUT`, `DELETE`), excepto `login` y
  `refresh`, exige `Idempotency-Key` (8–128 caracteres). Misma clave y misma solicitud devuelve la
  respuesta guardada; misma clave con otra solicitud responde `409`; un fallo libera la reserva;
  las claves vencen a las 24 h.»

### 21. Métricas del dashboard sin definición operativa
- Evidencia: L434–L442. «Venta» puede ser ítem entregado, pedido aceptado o cuenta pagada; «ticket
  promedio» sin denominador; «tiempo promedio de atención» sin extremos.
- Texto sugerido: «venta = ítems `ENTREGADO` agrupados por `deliveredAt` (o cuentas `PAGADA` por
  `closedAt`); importes incluyen IGV. Ticket promedio = total de cuentas `PAGADA` / número de
  cuentas `PAGADA`. Tiempo promedio de atención = `deliveredAt − createdAt`. Pedidos anulados =
  ítems `ANULADO` / total de ítems.»

### 22. Alcance de Fase 5 omite pantallas ya comprometidas
- Evidencia: L647; `docs/permisos.md` L38–L46. `/usuarios`, `/turnos` y `/configuracion` tienen
  ruta/permiso pero no están en Fase 5.
- Texto sugerido: incluirlos en Fase 5 o indicar explícitamente en qué fase quedan.

### 23. El documento mezcla prompt de ejecución con especificación de producto
- Evidencia: L1–L3, L639–L650, L668–L670; `docs/estado-proyecto.md` L10–L15.
- Problema: está escrito como instrucción a un agente y conserva «EMPIEZA → Fase 1» cuando Fases
  1–4 están completas; duplica reglas de proceso que ya viven en `AGENTS.md`.
- Texto sugerido: separar especificación declarativa de instrucciones de ejecución; mover rol,
  forma de trabajo y «EMPIEZA» a README/AGENTS o marcarlos como históricos; en L670 referenciar
  `docs/estado-proyecto.md`.

## 🟢 Nit

### 24. Detalles de permisos: literales, roles fijos y texto de guía
- Evidencia: L71, L107, L118, L122, L522. `@RequirePermissions('...')` con literales;
  «No se usan roles fijos» frente al rol de sistema Administrador; «marcar el árbol (padres e
  hijos)» contradice guardar solo hojas.
- Texto sugerido: usar `PERMISSIONS.caja.cierre.ejecutar` y constantes de `@vintia/shared`; «No se
  usan roles fijos salvo el rol de sistema Administrador»; «marcar hojas; el padre se marca en
  bloque».

### 25. Código HTTP `422` sin caso de uso definido
- Evidencia: L660. El contrato vigente usa `400` con `details`; no hay regla para `422`. Eliminar
  `422` o indicar el caso exacto.

### 26. Afirmaciones subjetivas o no verificables
- Evidencia: L46, L65, L448, L451, L658. «interfaz limpia y rápida», «es ligera», «sin necesitar
  capacitación presencial», «funciona bien en móvil», «Código limpio». Reemplazar por criterios
  verificables o eliminarlos.

### 27. Mayoría de edad: ¿por sesión o por comensal?
- Evidencia: L180–L182, L593, L625. Varios `Guest` comparten sesión; el modelo tiene
  `ageConfirmedAt` en `TableSession` y `Guest`.
- Texto sugerido: «Cada `Guest` registra `ageConfirmedAt` al aceptar; `TableSession.ageConfirmedAt`
  guarda la primera confirmación de la sesión (o se elimina si no se usa). Un pedido se rechaza si
  el `Guest` que lo crea no tiene `ageConfirmedAt` registrado.»

## Caveats y calibración de claims

| Severidad | Evidencia | Texto actual | Acción | Motivo / sugerencia |
|---|---|---|---|---|
| 🟢 Nit | L125 | «Si luego se necesitan condiciones finas… considerar CASL.» | DROP / RELOCATE | No hay requisito ni decisión; invita a dependencia no aprobada. Sustituir por «Fuera de alcance del MVP: reglas de propiedad; no añadir CASL sin pedido explícito.» |
| 🟢 Nit | L340 | «si las pruebas reales muestran que Web Push no es lo bastante confiable» | CALIBRATE | «Lo bastante» no es medible. Definir métrica/umbral (% de avisos perdidos con app cerrada) o dejarlo como riesgo abierto. |
| 🟢 Nit | L411 | «Si crece mucho, particionar por mes en PostgreSQL.» | CALIBRATE | «Mucho» no es umbral. Definir disparador (filas o latencia) o marcarlo como nota no vinculante. |
| 🟢 Nit | L442 | «se cachean cuando convenga» | DROP / CALIBRATE | «Cuando convenga» no es verificable. En MVP: «sin caché; se añade si una consulta supera X ms en medición». |

No se revisó ejecución de pruebas ni API en vivo; riesgo principal: varias definiciones propuestas
(confirmación QR, IGV, PIN/geolocalización, cierre de caja) requieren decisión de producto antes de
tocar `schema.prisma`.
