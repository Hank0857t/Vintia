# ADR-023: Sesión persistente del panel con cierre por inactividad a los 3 días

## Status

Accepted

## Date

2026-12-22

## Context

La sesión del panel del personal vivía solo en memoria: recargar la página o cerrar el
navegador obligaba a ingresar de nuevo. En un POS con tablets y turnos largos eso interrumpe la
operación. El usuario pidió mantener la sesión en el dispositivo, pero cerrarla automáticamente
si no se usa durante un máximo de 3 días.

## Decision

- `apps/admin/src/lib/auth-store.ts` persiste `accessToken`, `refreshToken`, `user` y
  `lastSeenAt` en `localStorage` (`vintia.admin.session`).
- Al cargar la app se rehidrata la sesión solo si `lastSeenAt` tiene menos de 3 días; si está
  vencida o corrupta se borra el almacenamiento y se exige login.
- `lastSeenAt` se actualiza al iniciar sesión, al renovar tokens, al enfocar/volver visible la
  pestaña y ante interacción del usuario (con throttle de 30 s). Un temporizador cada 60 s y los
  eventos de foco/visibilidad cierran la sesión local al superar 3 días sin uso.
- `JWT_REFRESH_EXPIRES_IN` por defecto pasa de `7d` a `3d` (fallback `259200` s) y `.env.example`
  queda en `3d`: el refresh rota en cada uso, así que una sesión activa se renueva y una inactiva
  expira en el servidor a los 3 días. Los refresh emitidos antes con 7 días siguen siendo válidos
  hasta su propia expiración, pero el cliente los descarta a los 3 días sin uso.
- Se mantiene el refresh single-flight y la revocación por `tokensValidAfter`.

## Consequences

- Recargar la página o cerrar y reabrir el navegador dentro de los 3 días mantiene la sesión.
- Pasados 3 días sin uso, la siguiente apertura pide login y el servidor rechaza el refresh.
- El refresh token queda en `localStorage`; el riesgo XSS se mitiga manteniendo React sin HTML
  crudo y access tokens de 15 min, pero un XSS exitoso podría leerlo. Si se requiere mayor
  aislamiento, migrar a cookie `HttpOnly` en una iteración futura.
