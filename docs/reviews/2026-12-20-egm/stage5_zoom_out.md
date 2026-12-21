# Stage 5 — Zoom Out Review (egm-zoom-out)

Revisor Goldfish: `egm-zoom-out` (contexto fresco).
Documento revisado: `docs/prompt-vintia.md` (1–670). Contraste: Fases 1–4 implementadas, ADRs,
`schema.prisma`, `docs/permisos.md`, `docs/estado-proyecto.md`. Enfoque: simplicidad,
contradicciones, alcance innecesario y huecos que obliguen a cambiar modelo o contratos después.

## Hallazgos priorizados

### 🔴 Blocker — La Fase 5 pide pantallas cuya API todavía no existe
- Evidencia: el prompt incluye «historial» en la Fase 5 (línea 647). El backend real no tiene
  módulo de historial, configuración local ni progreso de guías (`apps/api/src` solo contiene los
  módulos de fases 3–4); `docs/permisos.md` líneas 158 y 211–212 confirman que
  `GET/PUT /api/guias/progreso` y la consulta de historial quedan «para fases posteriores». El
  prompt exige persistir `UserGuideProgress` (líneas 489–504), pero ninguna fase programa ese
  endpoint.
- Impacto: al iniciar Fase 5 habrá que añadir backend no planificado, construir pantallas contra
  datos simulados o dejar rutas muertas (`/historial`, `/configuracion`, persistencia de guías).
- Recomendación: decidir antes de codificar: o se adelantan al inicio de Fase 5 los endpoints
  mínimos (`GET /api/historial`, `GET/PATCH /api/configuracion/local`,
  `GET/PUT /api/guias/progreso`), o se sacan esas pantallas/persistencia de Fase 5 y se actualiza
  `docs/permisos.md`. La opción más barata: mantener solo las pantallas con backend real y
  posponer historial/configuración.

### 🔴 Blocker — «Confirmar» pedidos QR no existe en el modelo de estados
- Evidencia: el prompt pide que pedidos de clientes «requieran confirmación del personal»
  (línea 252) y crea el permiso `mesas.pedidos.confirmar` (línea 565), pero los únicos estados de
  `OrderItem` son `PENDIENTE → ACEPTADO → …` (líneas 204–207) y la aceptación ya asigna
  responsable y descuenta stock (líneas 218–219). No hay estado, campo ni transición para una
  confirmación previa. Ya quedó pendiente en `ADR-007` y `docs/permisos.md` línea 99.
- Impacto: bandeja Fase 5, notificaciones Fase 6 y endpoints Fase 7 tendrán que decidir si
  «confirmar» es aceptar, un estado intermedio o un flag; elegir mal exige migración de
  `OrderItem` y cambios de permisos.
- Recomendación (simplificar): eliminar la confirmación separada. La aceptación del personal ya
  protege contra pedidos abusivos o bromas. Quitar `mesas.pedidos.confirmar` y
  `LocalSettings.requireOrderConfirmation`, y dejar un solo paso: el pedido del cliente nace
  `PENDIENTE` y el personal lo acepta o anula con motivo. Si el negocio exige dos pasos, definirlo
  ahora con estado/campo explícito antes de construir la bandeja.

### 🟡 Major — Las reglas de notificación presuponen roles fijos que el diseño prohíbe
- Evidencia: Módulo 1 dice «No se usan roles fijos» (línea 71). Módulo 9 notifica «a todo el
  personal de turno de ese rol» (línea 359), al «mesero asignado» y, si nadie cumple, a «un
  supervisor o administrador» (líneas 359–362). El árbol solo tiene
  `notificaciones.pedidos.recibir` (línea 569); no existe rol ni permiso de supervisor. Hay dos
  fuentes de área (`User.preparationArea` y `WorkShift.area`), y el escalamiento en dos etapas
  tiene un solo ajuste `pendingEscalationMinutes` sin forma de evitar avisos repetidos.
- Impacto: Fase 6 no puede resolver «mesero», «ese rol» o «supervisor» por nombre porque los roles
  son arbitrarios; riesgo de pedidos sin destinatario o notificaciones duplicadas por minuto.
- Recomendación: definir destinatarios por permiso + asistencia abierta + área/asignación
  (`Table.assignedWaiterId`, `User.preparationArea`), no por nombre de rol. Para escalamiento,
  permiso explícito (p. ej. `notificaciones.pedidos.escalar`) y regla única: un solo reenvío tras
  `pendingEscalationMinutes` o registro de escalamiento. Fijar precedencia de área
  (`WorkShift.area ?? User.preparationArea`). Quitar «zonas asignadas» si no se modelará.

### 🟡 Major — El frontend contradice el mecanismo de refresh token del backend
- Evidencia: Módulo 2 ordena que un `401` «cierra sesión y vuelve al login» (línea 141) y no
  menciona refresh; Seguridad habla de access corto + refresh (línea 632). El backend ya implementa
  access 15 min, refresh 7 días con rotación y `tokensValidAfter` (ADR-006). Si Fase 5 sigue el
  literal de la línea 141, el usuario será expulsado cada 15 minutos.
- Impacto: experiencia inaceptable en tablets/celulares y riesgo de dos políticas de sesión.
- Recomendación: en el cliente de API (Fase 5): ante `401`, intentar un único refresh (con
  control de solicitudes concurrentes) y reintentar una vez la petición; solo cerrar sesión si el
  refresh falla. Centralizar en el mismo interceptor la generación y reutilización de
  `Idempotency-Key` en cada acción intencional.

### 🟡 Major — Asistencias sin turno programado nunca se cierran automáticamente
- Evidencia: `Attendance.shiftId` opcional (prompt línea 303; `schema.prisma` línea 787). El cierre
  automático actual solo revisa `shiftId: { not: null }` (`attendance.service.ts` líneas 523–525),
  y el scheduler dice «ligadas a un turno programado». Una entrada sin turno queda `OPEN` para
  siempre.
- Impacto: el empleado sigue «de turno» indefinidamente: recibe notificaciones, puede abrir caja y
  no aparece en pendientes de revisión. Rompe la regla de notificar solo al personal en turno.
- Recomendación: cierre de respaldo para asistencias sin turno (fin del día de negocio o duración
  máxima) dejándolas en `PENDING_REVIEW`, o impedir la marcación automática sin turno programado.
  Cambio pequeño en scheduler + prueba; sin cambio de esquema.

### 🟡 Major — Se puede aceptar un pedido (generar venta y descontar stock) con la caja cerrada
- Evidencia: regla crítica prohíbe ventas, cobros y movimientos con caja cerrada (prompt líneas
  165 y 618). La creación de pedidos sí exige caja abierta (línea 254; `orders.service.ts` líneas
  128–136), pero la aceptación solo verifica sesión y cuenta abiertas (`orders.service.ts` líneas
  284–363 y 845–855), no la caja. El cierre de caja no bloquea mesas abiertas (`ADR-008`).
- Impacto: queda un movimiento `VENTA` y stock descontado con caja cerrada; el cobro no podrá
  hacerse hasta abrir otra caja.
- Recomendación: política única aplicada en servidor. La más simple: validar caja abierta también
  en `aceptar` (`409` claro). Alternativa más estricta: impedir cerrar caja con pedidos pendientes
  o mesas abiertas. Documentar y cubrir con prueba.

### 🟡 Major — Métodos de asistencia prometidos que no existen en el modelo
- Evidencia: el prompt exige combinación configurable de QR rotativo, PIN personal, geolocalización
  opcional y manual (líneas 276–280), pero `ClockMethod` solo tiene `APP`, `QR`, `MANUAL`, `AUTO`
  (líneas 286–287) y no hay columnas para PIN ni coordenadas. El esquema real tiene
  `LocalSettings.geofenceRadiusMeters` (línea 321) sin campo de asistencia que lo use;
  `docs/permisos.md` líneas 203–204 reconoce que no se implementan.
- Impacto: el prompt promete funciones que obligarían a cambiar el esquema; `geofenceRadiusMeters`
  queda muerto y confunde la configuración de Fase 5.
- Recomendación: cerrar alcance MVP en `APP`, `QR` y `MANUAL` (+ `AUTO` del servidor). Eliminar PIN
  personal y geolocalización del prompt/hoja de ruta; marcar `geofenceRadiusMeters` como no usado
  y retirarlo en la próxima migración junto con el ajuste de la pantalla de configuración.

### 🟡 Major — Mayoría de edad registrada en dos lugares sin regla de precedencia
- Evidencia: prompt dice que la declaración «se registra en la sesión (`ageConfirmedAt`)» (línea
  182) y lista `TableSession.ageConfirmedAt` (línea 593). El esquema real también tiene
  `Guest.ageConfirmedAt` (`schema.prisma` líneas 615 y 658). No hay regla de cuál habilita a pedir
  cuando entran varios comensales.
- Impacto: riesgo de cumplimiento en venta de alcohol: un comensal podría pedir sin su propia
  aceptación si solo se revisó la sesión; la Fase 7 puede mirar el campo equivocado.
- Recomendación: `Guest.ageConfirmedAt` como fuente de verdad por persona que ordena, exigida
  antes del primer pedido; el campo de sesión solo como resumen derivado (o no escribirlo). Dejar
  regla explícita en prompt y contrato público de Fase 7.

### 🟡 Major — El sistema de guías de la Fase 5 es demasiado grande para su prioridad
- Evidencia: prompt exige registro `guides.config.ts`, `driver.js`, botón «?», Centro de ayuda,
  aviso automático en primera visita, estados vacíos con pasos, mensajes de prerrequisito, ayuda en
  campos, asistente de primeros pasos con 8 comprobaciones reales, versión por guía, ajuste por
  local y por usuario, y «ninguna pantalla se considera terminada sin su guía» (líneas 450–542,
  647, 663). El panel es un esqueleto con React y Vite (`apps/admin/package.json`); Tailwind,
  TanStack, Router, PWA y `driver.js` requieren aprobación de dependencias. Además «pausar» no
  existe en `GuideStatus` (solo `COMPLETED`/`SKIPPED`, líneas 493–504) y se pide filtrar pasos por
  permiso (línea 477) sin que el paso tenga campo de permiso (líneas 462–475).
- Impacto: Fase 5 puede consumir más tiempo en guías que en pantallas de venta, caja y pedidos, y
  suma dependencias nuevas de golpe. El criterio de terminado bloquea cada pantalla.
- Recomendación: reducir Fase 5 a la versión mínima útil: registro central de guías, botón «?» y
  recorridos para las 3 tareas críticas (marcar asistencia, abrir caja, atender pedidos). Posponer
  asistente de primeros pasos, Centro de ayuda completo, avisos automáticos y ajustes de
  versión/desactivación. Resolver «pausar» y permiso por paso o quitarlos del alcance inicial.
  Pedir aprobación conjunta de dependencias antes de empezar.

### 🟡 Major — El prompt sigue describiendo `ActivityLog` con un listener asíncrono
- Evidencia: Módulo 10 dice que los servicios emiten eventos y que «un listener los persiste», y a
  la vez exige escritura dentro de la misma transacción (línea 410). `ADR-004` y el código real ya
  decidieron lo contrario: escritura transaccional directa con `ActivityService.record(entry, tx)`
  y eventos solo después del commit. `AGENTS.md` declara el prompt como fuente de verdad.
- Impacto: un implementador nuevo puede reintroducir el patrón que la auditoría corrigió y perder
  registros si el listener falla.
- Recomendación: actualizar el Módulo 10 del prompt: historial dentro de la transacción; eventos
  de dominio solo para tiempo real, notificaciones y facturación. No requiere código.

## Nits de alineación
- 🟢 «Un pedido, un responsable» induce a error: el acceptor no es dueño exclusivo; otros pueden
  preparar y entregar (líneas 204–227). Renombrar «aceptación única» para no bloquear colaboración.
- 🟢 `TableStatus.INACTIVA` duplica `isActive`: `tables.service.ts` mantiene ambos en sincronía. Si
  se toca el esquema, dejar un solo indicador; mientras tanto documentar cuál manda.
- 🟢 Ajustes prometidos sin campo: visibilidad de pedidos de la cuenta compartida (línea 259) no
  tiene ajuste en `LocalSettings`; «zonas asignadas por mesero» (línea 359) no tiene modelo (solo
  `Table.zone` texto y `assignedWaiterId`). Quitarlos o definirlos.
- 🟢 Lista de eventos desactualizada: línea 366 omite `order.item.preparing`,
  `order.item.reassigned` y `order.item.delivery_reverted`, que el backend ya emite. Sincronizar
  antes de Fase 6.
- 🟢 Menciones prematuras: cachear dashboard «cuando convenga» (línea 442) y particionar
  `ActivityLog` por mes (línea 411) no hacen falta para el MVP; dejarlos como notas futuras.

## Cinco acciones de mayor retorno
1. Cerrar alcance de Fase 5: definir qué endpoints faltantes se adelantan y cuáles se recortan
   (historial, configuración, progreso de guías) antes de escribir pantallas.
2. Eliminar la confirmación QR separada: usar aceptación como único paso y retirar permiso/ajuste
   duplicados; actualizar árbol y documentación.
3. Fijar dos reglas pendientes: validar caja abierta al aceptar pedidos (o bloquear cierre con
   pedidos abiertos) y dar cierre de respaldo a asistencias sin turno programado.
4. Diseñar el cliente de API del panel: refresh con reintento único y generación centralizada de
   `Idempotency-Key`; definir destinatarios de notificaciones por permisos y no por nombres de rol.
5. Recortar guías y sincronizar prompt con ADRs: versión mínima en Fase 5, alcance de asistencia sin
   PIN/geolocalización, edad por comensal y `ActivityLog` transaccional.
