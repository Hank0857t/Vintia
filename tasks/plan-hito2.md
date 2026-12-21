# Plan de implementación: Hito 2 — Tiempo real, notificaciones y app del cliente (Fases 6 y 7)

## Resumen

Implementar notificaciones en tiempo real al personal de turno y la app del cliente por QR:
gateway socket.io autenticado, `NotificationService` con canales intercambiables (WebSocket + Web
Push VAPID), reglas de destinatarios y escalamiento; app `apps/customer` con ingreso QR+PIN, carta,
carrito, pedidos QR con confirmación `POR_CONFIRMAR` e idempotencia de invitados.

## Decisiones aprobadas por el usuario

- **C-04 opción A:** `POR_CONFIRMAR` + `confirmedById/confirmedAt`; el pedido QR no notifica hasta
  ser confirmado; con `requireOrderConfirmation=false` nace `PENDIENTE`.
- **Dependencias:** API `web-push` (+ `@types/web-push`); admin `socket.io-client`; customer
  `react-router-dom`, `@tanstack/react-query`, `zustand`, `socket.io-client`, `tailwindcss`,
  `@tailwindcss/vite`. PWA con manifest y service worker propios.
- **C-10:** `IdempotencyKey.guestId` + `userId` nullable, unicidad por invitado+clave, hash con
  `branchId`, claves en proceso sin borrar/reejecutar.
- **C-18 (MVP):** QR identifica mesa/local; PIN de 4 dígitos de la sesión es la credencial de
  ingreso; JWT temporal de invitado invalidado al cerrar la mesa.

## Tareas

- [x] T1 Migraciones y shared: `POR_CONFIRMAR`, `confirmedById/At`, `IdempotencyKey.guestId`,
  `OrderItem.escalatedAt`, enums/esquemas Zod/constantes de salas.
- [x] T2 Backend pedidos: confirmar atómico, creación/listado/cancelación de invitados, cuenta
  `SHARED`/`SPLIT`, ventana de cancelación, idempotencia de invitados y `@RequireAnyPermissions`
  en bandeja.
- [x] T3 Backend tiempo real y notificaciones: `RealtimeGateway`, `NotificationService`,
  `OrderRecipientsService`, `WebPushService`, `NotificationsScheduler` y endpoints de
  suscripción.
- [x] T4 Backend app del cliente: `/api/publico/*`, `GuestAuthGuard`, ingreso QR+PIN, carta,
  pedidos, cancelación y auditoría GUEST.
- [x] T5 Panel: contador y alertas en vivo, sonido, `/avisos` (Web Push, ayuda iOS, Wake Lock),
  PWA/service worker y botón Confirmar para `POR_CONFIRMAR`.
- [x] T6 App del cliente: landing, ingreso guiado, carta con búsqueda, carrito Zustand,
  seguimiento en vivo, cancelación, PWA con shell offline.
- [x] T7 Pruebas de integración `test/guest.test.ts` y verificación e2e en navegador.
- [x] Checkpoint: `pnpm check:fast`, builds (API/admin/customer), suite 30/30 y e2e admin↔cliente.

## Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Web Push sin HTTPS/dispositivo real | Canal deshabilitado con aviso si faltan claves; WebSocket + sonido funcionan siempre; ayuda iOS documentada |
| Sockets/rate limit/cron en una instancia | Documentado en ADR-010; Redis/outbox para Hito 3 |
| Confirmación duplicada o pedido duplicado por reintento | `updateMany` condicional + idempotencia por `guestId` + claves en proceso responden 409 |
| Cliente con sesión cerrada | `GuestAuthGuard` valida sesión abierta en cada petición y el socket se rechaza/desconecta |
