# ADR-020 — Cuentas con pagos parciales: operar mientras cubra lo pagado

- **Status:** Accepted
- **Date:** 2026-12-21
- **Relacionado:** C-16, ADR-008

## Context
Un pago parcial deja la cuenta `ABIERTA`. El sistema permitía agregar nuevos pedidos a esa cuenta,
pero bloqueaba anular ítems y mover ítems entre cuentas si existía cualquier pago, generando
fricción operativa en barra.

## Decision
- Se pueden agregar pedidos, anular pedidos (no entregados) y mover ítems entre cuentas abiertas
  de la misma sesión aunque la cuenta tenga pagos.
- La operación se rechaza con `409` si el nuevo total de la cuenta (origen en el caso de mover)
  quedaría **por debajo de lo ya pagado** (`Payment.amount` sumado en la misma transacción con la
  cuenta bloqueada). Mensaje: «… por debajo de lo ya pagado (S/ X)».
- La cancelación de invitado y el vencimiento automático de pedidos aplican la misma regla.
- La cuenta `PAGADA` y las sesiones cerradas siguen bloqueando operaciones como antes.

## Alternatives Considered
- Bloquear nuevos pedidos mientras haya pagos: simple pero obliga a completar o revertir pagos
  ante cualquier ajuste.
- No validar el total: permitiría saldos negativos o sobrepagos de hecho.

## Consequences
- `recalculateCheckTotal` + `paidAmountForCheck` son la base de la validación; toda operación que
  reduzca el total de una cuenta debe validarla bajo lock.
- Las pruebas de cuentas cubren mover/anular permitido y rechazado.
