# ADR-011: Confirmación de pedidos QR (C-04), sesión de invitado e idempotencia

## Status

Accepted

## Date

2026-12-21

## Context

El prompt exige que los pedidos creados por clientes desde el QR pasen por confirmación del
personal por defecto (`LocalSettings.requireOrderConfirmation`), existe el permiso
`mesas.pedidos.confirmar`, pero `OrderItem` no tenía estado previo a `PENDIENTE` ni campos de
confirmación (C-04). La revisión Goldfish también señaló que `IdempotencyKey.userId` era
obligatorio y el interceptor omitía a los no autenticados, dejando a los invitados sin protección
contra pedidos duplicados (C-10), y que el flujo de ingreso QR/PIN no estaba definido (C-18).
El usuario aprobó: opción A para confirmación QR, dependencias del Hito 2 y `guestId` en
`IdempotencyKey`.

## Decision

- **Estado `POR_CONFIRMAR`:** se agrega `POR_CONFIRMAR` a `OrderItemStatus` y `confirmedById`/
  `confirmedAt` a `OrderItem`. Un pedido QR nace `POR_CONFIRMAR` cuando
  `requireOrderConfirmation = true`; no notifica ni se puede aceptar. `POST /api/pedidos/:id/confirmar`
  (`mesas.pedidos.confirmar`, idempotente) hace un `updateMany WHERE status = 'POR_CONFIRMAR'`
  atómico, pasa a `PENDIENTE`, registra `order.item.confirmed` y recién emite
  `order.item.created` (dispara WebSocket/push). Con la configuración en `false`, el pedido nace
  `PENDIENTE` con `confirmedAt` automático y `confirmedById = null`. Los pedidos del personal
  nacen `PENDIENTE` con `confirmedById/At`.
- **Ingreso del cliente:** el QR (`Table.qrToken`) identifica la mesa y el local; el PIN de 4
  dígitos de la sesión abierta es la credencial de ingreso (C-18). `POST
  /api/publico/mesas/:qrToken/unirse` valida PIN (comparación en tiempo constante, 5 fallos por
  dispositivo+QR en 10 min → `429`, más throttle 20/min por IP), exige alias, `deviceId` y
  declaración de edad; crea/actualiza `Guest` por `(sessionId, deviceId)` y emite un JWT temporal
  (`JWT_GUEST_SECRET`, `JWT_GUEST_EXPIRES_IN`) acotado a sesión/mesa/local. `GuestAuthGuard`
  verifica el token y en cada petición comprueba que la sesión siga abierta y la mesa activa:
  cerrar la mesa invalida todos sus tokens.
- **Cuenta del invitado:** en modo `SHARED` todos los pedidos van a la cuenta general abierta; en
  `SPLIT` el invitado tiene su propia cuenta abierta (`Check.guestId`) que se crea al unirse o al
  pedir. Los pedidos QR validan sesión abierta, edad declarada, caja abierta, stock suficiente,
  personal disponible según `blockQrOrdersWithoutStaff` y precio/IGV del servidor (snapshot en
  `OrderItem`).
- **Idempotencia de invitados:** `IdempotencyKey.userId` pasa a nullable y se agrega `guestId`
  con unicidad `(guestId, key)`. El interceptor acepta JWT de invitado en endpoints públicos y
  exige `Idempotency-Key` en `POST /api/publico/pedidos` y `POST /api/publico/pedidos/:id/cancelar`.
  El hash incluye `branchId`. Una clave con `responseStatus = null` (en proceso o huérfana) nunca
  se borra ni se reejecuta: responde `409` para evitar duplicar una acción que pudo aplicarse.
- **Cancelación del cliente:** solo mientras el ítem está `POR_CONFIRMAR` o `PENDIENTE` y dentro
  de `LocalSettings.customerCancelWindowMinutes` (por defecto 2, `0` desactiva); registra
  `cancelReason = "Cancelado por el cliente"`, `cancelledById = null` y `ActivityLog` con
  `actorType = GUEST`. Después de aceptado solo anula el personal con motivo.
- **Bandeja:** `GET /api/pedidos` y `GET /api/pedidos/:id` aceptan cualquiera de
  `mesas.pedidos.aceptar`, `mesas.pedidos.confirmar` o `notificaciones.pedidos.recibir`
  (`@RequireAnyPermissions`); confirmar/aceptar/etc. mantienen su permiso específico.
- **Endpoints públicos:** viven bajo `/api/publico/*` con `@Public()` y `EX-01` documentado en
  `CONSTRAINTS.md`; los que exponen sesión usan `GuestAuthGuard`.

## Alternatives Considered

### Opción B: eliminar la confirmación separada

- Pros: sin migración; la aceptación era el único paso.
- Cons: contradice el comportamiento por defecto del prompt (protección contra bromas/abuso) y
  dejaba sin uso `mesas.pedidos.confirmar` y `requireOrderConfirmation`. Rechazada por el usuario.

### Opción C: flag `requiresConfirmation` sin cambiar el enum

- Pros: no toca el enum.
- Cons: el estado “sin confirmar” queda implícito en `PENDIENTE` y obliga a filtrar por
  `confirmedAt` en cada consulta/transición, con riesgo de aceptar por error. Rechazada.

### Idempotencia de invitados con una tabla nueva

- Pros: separa claves de personal e invitados.
- Cons: duplica el interceptor y la lógica de replay/conflicto. Se prefirió extender
  `IdempotencyKey` manteniendo las claves del personal intactas.

## Consequences

- Migraciones `20261221000000_hito2_qr_notificaciones` y `20261221000001_order_escalation`.
- `packages/shared` agrega `POR_CONFIRMAR`, esquemas de ingreso/pedido de invitado y suscripción
  Push; hay que compilar `@vintia/shared` tras cambios.
- El panel muestra los pedidos `POR_CONFIRMAR` con botón «Confirmar» y cuenta ambos estados en el
  contador de `/pedidos`.
- El límite de intentos de PIN y el throttle por IP son en memoria (una instancia); para varias
  instancias hará falta un almacén compartido.
- La sesión de invitado no tiene refresh: al expirar o cerrarse la mesa, la app vuelve al ingreso
  con QR/PIN.
