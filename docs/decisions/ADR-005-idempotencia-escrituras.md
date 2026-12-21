# ADR-005: Idempotencia obligatoria en las escrituras del personal

## Status

Accepted

## Date

2026-12-20

## Context

En un bar o licorería el personal toca botones desde tablets o celulares con conexión irregular:
doble toque, reintento tras timeout o reconexión pueden duplicar pedidos, cobros, movimientos de
caja, compras, ajustes de stock o acciones de estado (aceptar, entregar, anular). El prompt exige
que todas las acciones del personal envíen una clave de idempotencia y que un reintento devuelva
la misma respuesta sin ejecutar dos veces la operación. El endurecimiento de auditoría además
señaló que liberar la clave cuando falla el guardado de la respuesta permitía reejecutar una
acción ya completada.

## Decision

- Existe un `IdempotencyInterceptor` global que solo actúa en endpoints decorados con
  `@Idempotent()`. Exige la cabecera `Idempotency-Key` (8–128 caracteres) y responde `400` si
  falta o es inválida.
- Todas las escrituras del personal (`POST`, `PATCH`, `PUT`, `DELETE`) llevan `@Idempotent()`,
  incluidas las de usuarios, roles, turnos, asistencia, inventario, caja, mesas, sesiones,
  cuentas y pedidos. Las únicas excepciones son las rutas públicas de `AuthController`
  (`login`, `refresh`); `logout` y `me` no son escrituras de negocio idempotentes por clave.
- La tabla `IdempotencyKey` tiene clave única `(userId, key)` y guarda `action`, `requestHash`,
  `responseStatus`, `responseBody`, `createdAt` y `expiresAt` (24 h).
- `action` se deriva del método HTTP y de la ruta del endpoint (`request.route.path`); el hash
  de la solicitud es un SHA-256 de una serialización canónica de `body`, `params` y `query`
  (orden de llaves estable).
- Ciclo de vida:
  1. `claim` reserva la clave. Si ya existe completada con la misma acción y hash, devuelve la
     respuesta guardada (`replay`) con su código HTTP original. Si existe con otra acción u otra
     solicitud, responde `409`. Si otra solicitud simultánea tiene la misma clave en curso,
     responde `409` hasta que termine o venza.
  2. Si el handler lanza una excepción, `release` borra la reserva para permitir reintentar.
  3. Si el handler termina, `complete` guarda estado y cuerpo de la respuesta. Si `complete`
     falla, la clave queda «en proceso» y se libera por vencimiento (`STALE_PROCESSING_MS`, 2 min)
     en lugar de borrarse, para no permitir reejecutar una acción que ya se completó.
- Los servicios de negocio no implementan idempotencia propia; confían en la clave del
  interceptor y en sus propias transacciones y restricciones de estado.

## Alternatives Considered

### Generar un UUID de recurso en el cliente y hacer upsert

- Pros: no necesita tabla de idempotencia para creaciones.
- Cons: no cubre acciones sobre recursos existentes (`aceptar`, `entregar`, `anular`, `cobrar`,
  `cerrar caja`), que son la mayoría de las operaciones críticas.
- Rechazado.

### Resolver duplicados solo en el frontend (deshabilitar botón)

- Pros: cero trabajo en backend.
- Cons: no protege contra reintentos de red, doble dispositivo ni llamadas directas; el frontend
  no es una fuente de verdad.
- Rechazado.

### Guardar claves para siempre

- Pros: nunca se reutiliza una clave antigua.
- Cons: crecimiento sin límite de la tabla.
- Rechazado: vencimiento a 24 h; una clave vencida se purga al volver a usarse.

## Consequences

- Los clientes del personal (Fase 5 en adelante) deben generar una clave nueva por acción
  intencional y reutilizarla al reintentar; los tests de integración lo verifican.
- Reintentar después de un error de validación o de negocio usa la misma clave sin problema
  porque la reserva se liberó.
- La tabla se limpia perezosamente por vencimiento al consultar una clave; puede añadirse un cron
  de purga si crece.
- Los endpoints públicos de invitados (Fase 7) no usan esta cabecera de usuario del personal; su
  estrategia anti-duplicados se definirá con la app del cliente.
