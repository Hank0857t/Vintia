# ADR-016: Solicitud de apertura de mesa desde el QR y app del cliente en tema claro cálido

## Status

Accepted

## Date

2026-12-21

## Context

El cliente que escanea el QR de una mesa libre no podía pedir hasta que el personal abriera la
mesa manualmente. Se descartó la apertura automática al primer pedido para mantener control del
salón y se eligió un flujo de **solicitud con aprobación del personal**. En paralelo se rediseñó
`apps/customer` con una paleta clara/cálida en lugar del tema oscuro anterior.

## Decision

- **Modelo (`TableOpenRequest`):** migración aditiva
  `20261221000003_table_open_requests`. Guarda `branchId`, `tableId`, `alias`, `deviceId`,
  `ageConfirmedAt`, `items` (JSON con snapshot de nombre/cantidad/notas/precio de línea),
  `estimatedTotal`, `status` (`PENDIENTE`/`ACEPTADA`/`RECHAZADA`/`CANCELADA`), `resolvedAt`,
  `resolvedById`, `sessionId` y `createdAt`.
- **Cliente libre:** `GET /api/publico/mesas/:qrToken/carta?deviceId=...` informa
  `requestOpenEnabled` (mesa libre + caja abierta), `requestOpenMessage` y la última
  `openRequest` de ese dispositivo. El cliente puede armar el carrito y confirmar alias + 18+;
  `POST /api/publico/mesas/:qrToken/solicitud-apertura` (throttle 20/min) valida mesa activa,
  sin sesión abierta, caja abierta, productos activos y stock, crea/actualiza la solicitud
  pendiente del dispositivo y audita `table.open_requested`. Emite `table.open_requested`.
- **Aviso al personal:** `NotificationService` resuelve personal de turno con permiso
  `mesas.sesiones.abrir` (fallback responsables) y envía WebSocket + Web Push con título
  «Mesa N solicita abrir» y el resumen del pedido. El panel refresca `/mesas` al recibir el aviso.
- **Aceptar con un clic:** `POST /api/mesas/:id/solicitudes/:requestId/aceptar`
  (`mesas.sesiones.abrir`, idempotente) bloquea la mesa, abre sesión `SHARED` con cuenta
  general, marca la solicitud `ACEPTADA` (y cancela las demás pendientes de la mesa), audita
  `table.session.opened` (origen `open_request`) y `table.open_request.accepted`, y emite
  `table.session.opened`. `POST .../rechazar` marca `RECHAZADA` y audita
  `table.open_request.rejected`. Abrir la mesa manualmente cancela las solicitudes pendientes.
- **Cliente tras aceptar:** la app hace polling de la carta cada 2,5 s mientras la solicitud está
  pendiente; al ver la sesión abierta se une automáticamente (alias + edad, sin PIN) con los
  endpoints existentes y envía el carrito con `POST /api/publico/pedidos`. Si la caja/personal
  aún no permite pedidos, conserva el carrito y muestra el aviso correspondiente.
- **UI del personal:** en `/mesas` la mesa con solicitud se muestra como `Solicita abrir` (tono
  azul) con alias, ítems y total estimado; al tocarla se abre un diálogo con el detalle y los
  botones **Aceptar y abrir** / **Rechazar**. `/mesas/:id` muestra la misma solicitud en mesas
  libres.
- **Rediseño cliente:** paleta clara/cálida (`#fbf6ef` crema, superficies `#fffdf9`, tinta
  `#2b211b`, bordes `#eadccd`) manteniendo el `primaryColor` del local como acento dinámico,
  tarjetas blancas con sombras suaves, tipografía Fraunces + Manrope, hojas y avisos en claro y
  estados de solicitud (esperando / rechazada). Se conserva el sistema de animaciones y
  `prefers-reduced-motion`.

## Alternatives Considered

### Abrir la mesa automáticamente al confirmar el primer pedido

- Pros: cero espera.
- Cons: cualquiera con una foto del QR podría llenar el salón de mesas abiertas sin control del
  personal; requiere hacer nullable `TableSession.openedById` y un endpoint atómico más grande.

### Solo mostrar «pide al personal»

- Pros: cero cambios.
- Cons: el cliente no puede adelantar su pedido; el personal abre la mesa sin saber qué quiere
  el cliente.

## Consequences

- El personal debe estar de turno al aceptar si `blockQrOrdersWithoutStaff=true` para que el
  envío automático del pedido no se bloquee; si no, el cliente conserva su carrito y podrá
  enviarlo cuando se habilite.
- Las solicitudes se guardan hasta que se resuelven; no hay expiración automática todavía.
- Si el cliente cierra la app tras solicitar, la mesa queda abierta por el personal y puede
  cerrarse manualmente si no llega el pedido.
- Sin cambios en `TableSession`; el PIN sigue siendo interno y no se usa en el flujo del cliente.
