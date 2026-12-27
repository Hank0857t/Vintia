# ADR-037: Escalabilidad multi-instancia, outbox, indice de caja y pulido de carta/guias

## Status

Accepted

## Date

2026-12-27

## Context

Con una sola instancia de API el sistema dependia de estado en memoria (cache de permisos,
rate limit, intentos de PIN/QR, locks de cron y adaptador Socket.IO en memoria). Ademas la
invariante de una sola caja abierta por local solo estaba protegida por un lock asesor de la
API, la carta publica no mostraba el descuento por volumen antes de pedir, faltaban guias en
las rutas nuevas (`/mostrador`, `/fiados`, `/perfil`) y la suite `api.test.ts` consumia el
limite de 10 logins/min por IP (no se podia repetir dentro del mismo minuto).

## Decision

- **Redis opcional (`REDIS_URL`):** nueva capa `RedisService` global y `RedisModule`. Si
  `REDIS_URL` esta vacio todo funciona como antes (una instancia). Si esta configurado:
  - **Rate limit compartido:** `RedisThrottlerStorage` reemplaza el storage en memoria de
    `@nestjs/throttler`; si Redis falla cae al storage local para no tumbar la API.
  - **Cache de permisos:** `PermissionsService` publica/escucha invalidaciones por Redis
    (`vintia:permissions:invalidate`) para limpiar la cache local en todas las instancias.
  - **Socket.IO:** `CorsIoAdapter` instala `@socket.io/redis-adapter` con clientes dedicados
    para difundir eventos entre instancias.
  - **Intentos fallidos compartidos:** los fallos de PIN de la carta publica y los intentos
    fallidos del QR de asistencia usan contadores/llaves con TTL en Redis cuando esta activo
    (con fallback al mapa local). Las claves de PIN se derivan con SHA-256 para no exponer
    tokens/dispositivos.
  - **Cron:** los tres schedulers (`attendance-auto-close`, `pending-order-expiry`,
    `notify-escalation`) toman un lock `SET NX PX` por minuto y nombre de job; sin Redis se
    mantiene el guard local.
- **Outbox de eventos de dominio:** migracion `20261227000004_outbox_events` y modelo
  `OutboxEvent` (`eventName`, `payload` JSONB, `attempts`, `availableAt`, `lockedUntil`,
  `processedAt`, `lastError`). Todos los servicios que emitian `EventEmitter2` ahora encolan
  en el outbox; un poller cada 200 ms reclama lotes con `FOR UPDATE SKIP LOCKED`, despacha
  con `emitAsync` y reintenta con backoff si un listener falla. **Los flujos criticos**
  (pedidos, cuentas/cobros, mesas, asistencia, Mostrador y solicitud de apertura QR) usan
  `OutboxService.enqueueInTx(tx, ...)` dentro de la misma transaccion de negocio; los avisos
  de permisos de roles/usuarios siguen encolandose justo despues de confirmar la transaccion.
- **Caja unica por local en base de datos:** migracion
  `20261227000003_single_open_cash_register` crea el indice unico parcial
  `CashRegister_branchId_open_key` sobre `CashRegister(branchId) WHERE status = 'ABIERTA'`.
  La migracion falla de forma explicita si ya existen duplicados. `CashService.open` tambien
  traduce un `P2002` a `409` como red de seguridad.
- **Politica de cierre de caja:** se mantiene el bloqueo de ADR-021 (409 con mesas abiertas)
  y se corrige la documentacion desactualizada de `docs/estado-proyecto.md`.
- **Vista previa de volumen en la carta publica:** `CartaProduct` expone
  `volumeDiscountMinQuantity/Percent` por producto y presentacion; `apps/customer` replica la
  regla del servidor en `lib/volume.ts`: muestra el aviso `Desde N: -X%`, aplica el precio
  con descuento en la tarjeta cuando la cantidad en carrito alcanza el umbral y recalcula
  lineas y total del carrito antes de confirmar (el servidor sigue siendo la fuente de verdad).
- **Guias faltantes y UX:** se agregan guias para `/mostrador`, `/fiados` (Deudas) y `/perfil`
  con atributos `data-tour` en sus tarjetas/zonas principales; `guidesForUser` admite guias
  sin permisos (perfil). Total de guias registradas: 26.
- **Calidad de pruebas:** el rate limit de login ahora usa `IP + hash(correo)` para el cupo
  de 10/min (el limite general de 120/min por IP sigue activo) y `api.test.ts` usa un correo
  unico por corrida para la cuenta de bloqueo, permitiendo repetir la suite dentro del mismo
  minuto. Se agrega `apps/api/tsconfig.test.json` al `typecheck` y se corrigen los tipos de
  los tests; se agregan pruebas de outbox, indice parcial de caja, Redis desactivado, carta
  publica con volumen y procesamiento del outbox en una venta real. Suite **70/70 OK**.

## Consequences

- Sin `REDIS_URL` el comportamiento y las pruebas locales no cambian; con Redis configurado
  la API puede correr en varias instancias detras de un balanceador, manteniendo limites,
  cache, cron, intentos fallidos y WebSocket coordinados.
- Las dependencias nuevas aprobadas son `ioredis` y `@socket.io/redis-adapter` en
  `apps/api`; `docker-compose.yml`, `.env.example` y `deploy/vintia.env.example` documentan
  `REDIS_URL`.
- El outbox agrega una consulta periodica y una tabla; los eventos procesados se purgan a
  los 7 dias. Los flujos criticos ya encolan dentro de su transaccion; solo los eventos de
  permisos de roles/usuarios conservan la ventana post-commit.
- El indice parcial impide cajas abiertas duplicadas incluso con escrituras fuera de la API.
- La guia y la vista previa de volumen son cambios de UI; requieren validacion visual en
  dispositivo/navegador real en la siguiente pasada de QA.
