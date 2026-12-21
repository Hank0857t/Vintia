# ADR-021 — Bloqueo del cierre de caja con mesas abiertas

- **Status:** Accepted
- **Date:** 2026-12-21
- **Relacionado:** ADR-008, Hito 3

## Context
El cierre de caja se permitía aunque existieran sesiones de mesa abiertas (`TableSession.closedAt = null`).
En esa situación quedaban consumos pendientes sin poder cobrarse hasta reabrir la caja.

## Decision
`POST /api/caja/cierre` cuenta las sesiones abiertas del local dentro de la misma transacción
que bloquea la caja abierta. Si hay al menos una, responde `409`:
«No se puede cerrar la caja mientras haya mesas abiertas (N mesa(s)). Cierra las mesas primero.»
No se registra auditoría de cierre ni se modifica la caja.

## Consequences
- Primero deben cerrarse todas las mesas/sesiones; luego se cierra la caja.
- Se mantiene la validación de caja abierta para pedidos, aceptaciones y cobros.
- La prueba de integración de cierre final verifica el bloqueo con una sesión abierta y el
  cierre exitoso posterior.
