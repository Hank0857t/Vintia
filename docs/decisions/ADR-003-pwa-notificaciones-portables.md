# ADR-003: PWA instalable y notificaciones por canales intercambiables (sin APK en el MVP)

## Status

Accepted

## Date

2026-12-20

## Context

El panel del personal necesita recibir avisos de pedidos nuevos cuando la app está abierta y
también cuando está cerrada o en segundo plano. El equipo quiere una sola base TypeScript y
evitar el costo de publicar y mantener apps nativas en tiendas durante el MVP. Además, barra y
cocina pueden usar un monitor fijo (tablet o pantalla) con el panel abierto. En iOS, Web Push
solo funciona con la PWA instalada en la pantalla de inicio (iOS 16.4 o superior) y en algunos
Android Web Push puede ser menos confiable que FCM; el código debe quedar portable para empaquetar
más adelante con Capacitor (APK + FCM) si las pruebas reales lo justifican.

## Decision

- Tanto el panel del personal (`apps/admin`) como la app del cliente (`apps/customer`) son PWAs
  con React + Vite (PWA con Service Worker / Workbox en su fase correspondiente). No se construye
  APK nativo en el MVP.
- Se define un `NotificationService` con **canales intercambiables**: WebSocket (app abierta:
  bandeja en vivo, sonido, contador de pendientes) y Web Push con VAPID (app cerrada o en
  segundo plano). Los módulos de negocio solo piden «notificar esto a estos usuarios» y no conocen
  el canal; un canal FCM futuro implementa la misma interfaz.
- `PushSubscription` guarda `userId`, `deviceId`, `endpoint`, claves y `lastUsedAt`. Las
  suscripciones inválidas (respuestas 404/410) se eliminan; salir a descanso o terminar turno
  desactiva los avisos sin borrar la suscripción (al volver no se reinstala nada).
- Los destinatarios se calculan por reglas de negocio: asistencia abierta sin descanso, permiso
  `notificaciones.pedidos.recibir`, área de preparación del producto (`BARRA`/`COCINA`) y mesa o
  zona asignada cuando exista; si nadie cumple, se avisa a un supervisor/administrador y se
  bloquean los pedidos QR con el mensaje «Pronto te atenderemos» según configuración.
- El código del panel se mantiene portable (sin APIs exclusivas de un sistema) y la pantalla fija
  de barra/cocina usa Wake Lock para evitar que se apague.
- Se documenta una pantalla de ayuda para iOS: instalar la PWA en la pantalla de inicio (iOS
  16.4+) para que funcionen las notificaciones.

## Alternatives Considered

### APK nativo (React Native / Capacitor desde el inicio)

- Pros: FCM confiable en Android y control del ciclo de vida en segundo plano.
- Cons: dos proyectos que mantener, publicación en tiendas, tiempos de revisión y más
  complejidad para el MVP; además el panel también debe funcionar en navegador de escritorio.
- Rechazado para el MVP: se deja Capacitor como camino de empaquetado futuro sobre la misma PWA.

### Solo WebSocket mientras la app está abierta

- Pros: implementación más simple y sin claves VAPID ni suscripciones.
- Cons: no avisa cuando el celular está bloqueado o la app está en segundo plano, que es
  justamente cuando el mesero necesita el aviso.
- Rechazado.

### Integrarse directamente con FCM

- Pros: buen soporte en Android.
- Cons: no cubre iOS web y acopla los módulos de negocio al proveedor.
- Rechazado: la abstracción de canales deja FCM como implementación futura.

## Consequences

- La Fase 6 implementará el gateway WebSocket autenticado, las salas por área/sesión, el
  `NotificationService`, Web Push y el escalamiento de pedidos pendientes; los eventos de dominio
  `order.item.*`, `table.session.*` y `check.paid` ya se emiten desde la Fase 4.
- La experiencia de notificaciones en iOS depende de que el usuario instale la PWA; se mitiga con
  la pantalla de ayuda y con sonido/contador en vivo cuando la app está abierta.
- Si las pruebas reales muestran Web Push poco confiable en Android, se añade un empaquetado
  Capacitor + FCM sin reescribir los módulos de negocio.
