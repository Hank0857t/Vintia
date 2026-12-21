# ADR-010: Tiempo real autenticado, destinatarios de notificaciones y escalamiento

## Status

Accepted

## Date

2026-12-21

## Context

La Fase 4 dejó eventos de dominio (`order.item.*`, `table.session.*`, `check.paid`,
`permissions.updated`, `attendance.duty.changed`) emitidos después del commit, pero sin
consumidores. El prompt (Módulos 6 y 9) exige: avisos de pedidos nuevos solo al personal de turno
(con asistencia abierta y sin descanso, permiso `notificaciones.pedidos.recibir`, área del producto
y mesero asignado cuando exista), canales intercambiables (WebSocket y Web Push VAPID, FCM a
futuro), escalamiento de pendientes, bandeja con sonido/contador y monitor fijo con Wake Lock.
La revisión Goldfish (C-17) advirtió sobre roles fijos, dos fuentes de área y falta de
persistencia del escalamiento.

## Decision

- **Gateway autenticado (`RealtimeGateway`, socket.io):** el handshake acepta JWT del personal
  (`JWT_ACCESS_SECRET`, validando usuario activo y `tokensValidAfter`) o JWT de invitado
  (`JWT_GUEST_SECRET`, comprobando que la sesión de mesa siga abierta). Salas:
  `user:{userId}`, `branch:{branchId}:staff`, `branch:{branchId}:area:{BARRA|COCINA}`,
  `table-session:{sessionId}` y `staff:all` (solo para `permissions.updated`). Los invitados solo
  entran a la sala de su sesión.
- **Canales intercambiables:** `NotificationService` orquesta una lista de `NotificationChannel`
  (`WebSocketChannel` y `WebPushChannel`); un canal FCM futuro implementa la misma interfaz sin
  tocar los módulos de negocio. `WebPushService` usa `web-push` con claves VAPID del `.env`; si
  faltan, el canal se deshabilita con aviso y el WebSocket sigue funcionando. Las suscripciones
  404/410 se eliminan al detectarse.
- **Reglas de destinatarios (`OrderRecipientsService`):** personal con asistencia `OPEN`, sin
  descanso abierto, usuario activo, permiso `notificaciones.pedidos.recibir` y área efectiva
  `shift.area ?? user.preparationArea` igual al área del producto; si la mesa tiene
  `assignedWaiterId`, se agrega ese mesero aunque su área sea otra. Si no hay destinatarios
  directos, se avisa a responsables de turno con `mesas.pedidos.aceptar` (fallback). Si aun así
  no hay nadie y `LocalSettings.blockQrOrdersWithoutStaff = true`, los pedidos QR se rechazan con
  `409` y mensaje «Pronto te atenderemos…». No se usan nombres de rol fijos.
- **Separación bandeja/push:** los eventos de pedidos se transmiten a la sala del personal del
  local (actualiza la bandeja sin sonido) y a la sala de la sesión (cliente); la alerta con sonido
  y Web Push (`notification` en `user:{id}`) se envía solo a los destinatarios calculados.
- **Escalamiento:** `NotificationsScheduler` corre cada minuto, busca pedidos `PENDIENTE` con
  `createdAt` anterior a `LocalSettings.pendingEscalationMinutes` y `escalatedAt = null`, marca
  `escalatedAt` de forma atómica (`updateMany`) y notifica una sola vez a los responsables de
  turno.
- **Asistencia:** salir a descanso o terminar turno no borra suscripciones Push; la elegibilidad
  se evalúa al momento de enviar cada notificación.
- **Single-instance:** al igual que la caché de permisos y el rate limiting, sockets, escalamiento
  y suscripciones asumen una instancia de API en el MVP; escalar horizontalmente requerirá un
  adaptador Redis y un lock/outbox para el cron.

## Alternatives Considered

### Notificar a toda la sala del local sin calcular destinatarios

- Pros: muy simple.
- Cons: suena en dispositivos de personal en descanso o fuera de turno y no respeta áreas ni
  mesero asignado. Rechazado.

### Guardar el escalamiento solo en memoria

- Pros: sin migración.
- Cons: un reinicio reescala pedidos ya avisados y no es observable. Se eligió
  `OrderItem.escalatedAt` (migración aditiva).

### Web Push con un servicio externo en lugar de VAPID

- Pros: menos configuración local.
- Cons: acopla el MVP a un proveedor y rompe la portabilidad pedida en ADR-003. Se mantiene
  `web-push` con VAPID y canales intercambiables.

## Consequences

- Nueva migración `20261221000000_hito2_qr_notificaciones` (también usada por ADR-011) y
  `20261221000001_order_escalation` (`OrderItem.escalatedAt`).
- `apps/admin` incorpora `socket.io-client`, service worker propio (`public/sw.js`), manifest,
  pantalla `/avisos` con permiso Web Push, ayuda iOS, sonido Web Audio y Wake Lock.
- Para Web Push real en producción hay que configurar `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY` y
  `VAPID_PRIVATE_KEY`, servir el panel por HTTPS y probar en dispositivos reales; en iOS la PWA
  debe instalarse en la pantalla de inicio (iOS 16.4+).
- Si el cron falla después de marcar `escalatedAt` y antes de enviar, el aviso de escalamiento no
  se reintenta; se acepta en el MVP (single-instance) y se revisará con outbox en Hito 3.
