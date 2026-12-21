# ADR-015: Ingreso por QR sin PIN; alias y declaración de edad al confirmar

## Status

Accepted

## Date

2026-12-21

## Context

El PIN de 4 dígitos (`TableSession.pin`) se genera al azar al abrir cada mesa y cambia en cada
nueva sesión; no se puede grabar en el QR impreso. Pedirlo en la app del cliente confundía porque
el cliente ya escaneó el QR físico de su mesa y el QR identifica la mesa y su sesión abierta. Se
pidió que al escanear se abra la carta y que, al confirmar y enviar el primer pedido, solo se
pida el alias o nombre y la confirmación de mayoría de edad.

## Decision

- **Cliente:** el flujo es QR → carta directa → carrito → hoja de confirmación con **alias** y
  **declaración de 18+** (sin campo PIN) → pedido `POR_CONFIRMAR`/`PENDIENTE` según
  `requireOrderConfirmation`. El JWT de invitado sigue emitiéndose en
  `POST /api/publico/mesas/:qrToken/unirse` y la sesión debe estar abierta.
- **Contrato:** `guestJoinSchema.pin` pasa a ser **opcional**. Si el cliente lo envía, el servidor
  lo valida contra la sesión abierta igual que antes (mantiene los límites de intentos y la
  compatibilidad con clientes existentes). Si se omite, el `qrToken` de la mesa es la credencial
  de ingreso.
- **PIN:** sigue existiendo en `TableSession` y se muestra al personal en el panel de la mesa
  (útil como referencia interna/entrega), pero ya no es requisito para que el cliente pida.

## Alternatives Considered

### Devolver el PIN actual en la carta pública y autocompletarlo

- Pros: conserva el campo en el contrato.
- Cons: expone el PIN a cualquiera con el enlace del QR (misma seguridad que omitirlo) y mantiene
  fricción/campos innecesarios.

### Mantener el PIN obligatorio

- Pros: un control extra frente a alguien que comparte una foto del QR.
- Cons: el cliente debe pedir un código al personal para ver/pedir desde su propia mesa; fricción
  alta y confusión porque el PIN cambia cada sesión.

## Consequences

- Riesgo aceptado: quien tenga una foto del enlace del QR de una mesa con sesión abierta puede
  unirse y pedir sin estar físicamente en el local; el personal sigue confirmando/aceptando cada
  pedido antes de prepararlo (si `requireOrderConfirmation=true`) y cobra en caja/mesa.
- Pruebas: `test/guest.test.ts` cubre ingreso sin `pin` y mantiene las pruebas de PIN incorrecto
  y bloqueo cuando el cliente decide enviarlo.
- Sin cambios de esquema ni migraciones.
