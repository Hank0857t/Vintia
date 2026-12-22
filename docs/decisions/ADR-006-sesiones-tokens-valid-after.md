# ADR-006: Sesiones con access JWT corto, refresh rotativo y `tokensValidAfter`

## Status

Accepted

## Date

2026-12-20

## Context

El backend del personal usa JWT de acceso de corta duración (15 min por defecto) y refresh tokens
de 7 días. La auditoría Ponytail encontró problemas: cerrar sesión o desactivar/cambiar la
contraseña de un usuario no invalidaba los access tokens ya emitidos; reutilizar un refresh
revocado cerraba sesiones nuevas e independientes del mismo usuario; el bloqueo por intentos
fallidos no era atómico con solicitudes concurrentes; y un usuario con permisos limitados podía
escalar privilegios al asignar roles o gestionar usuarios de mayor alcance.

## Decision

- **Contraseñas:** argon2id.
- **Access token:** JWT firmado con `JWT_ACCESS_SECRET`, corta duración, payload con `sub`,
  `email`, `type: 'staff'` e `issuedAtMs` (ms). No se guarda en base de datos.
- **Refresh token:** JWT de 3 días con `jti` (ADR-023; antes 7 días); en base se guarda solo su hash SHA-256 en
  `RefreshToken` (`tokenHash`, `expiresAt`, `revokedAt`, `replacedByTokenHash`). En cada uso rota:
  el anterior se marca revocado y `replacedByTokenHash` apunta al nuevo.
- **Reuso de refresh:** presentar un refresh ya revocado revoca únicamente su cadena descendiente
  (siguiendo `replacedByTokenHash`), no las sesiones nuevas e independientes. No se añadió
  `familyId`; la cadena se reconstruye con `replacedByTokenHash`.
- **Logout:** con `refreshToken` en el cuerpo revoca ese refresh puntual y actualiza
  `User.tokensValidAfter` (por lo que los access tokens emitidos antes dejan de valer de inmediato)
  pero las demás sesiones pueden seguir renovando con su refresh; sin `refreshToken` revoca todos
  los refresh del usuario. `logout` es idempotente en efecto y responde `{ success: true }`.
- **`User.tokensValidAfter`:** `JwtAuthGuard` recarga usuario y rol en cada petición, rechaza
  usuarios inactivos y compara la emisión del access token contra `tokensValidAfter`. Cambiar la
  contraseña o desactivar un usuario fija `tokensValidAfter` y revoca sus refresh tokens.
- **Login y bloqueo:** 5 fallos consecutivos bloquean la cuenta 15 minutos. El conteo, el
  bloqueo y el registro de auditoría son atómicos: el login bloquea la fila del usuario en
  transacción y el ingreso exitoso relee el bloqueo dentro de su propia transacción. Los errores
  no revelan si el correo existe.
- **Rate limiting:** login 10/min por IP, refresh 30/min, global 120/min; `TRUST_PROXY` acepta
  solo un entero positivo con la cantidad de proxies de confianza (p. ej. `1`) o vacío/`false`/`0`
  para desactivarlo; `true` y valores arbitrarios se rechazan al arrancar. La auditoría usa
  `request.ip` (Express aplica `trust proxy`) y nunca lee `X-Forwarded-For` en crudo. Tras 5 intentos fallidos de QR de
  asistencia hay bloqueo temporal de 5 minutos (en memoria por usuario).
- **Anti escalada y permisos:** un actor no puede asignar el rol de sistema ni un rol con
  permisos que no posee, ni editar/desactivar usuarios con un rol de mayor alcance. Los roles de
  sistema (`isSystem = true`) tienen siempre todas las hojas y no se editan ni eliminan. El último
  administrador activo se protege con `lockAdminInvariant`. La caché de permisos en memoria por
  `roleId` se invalida al crear/editar/eliminar roles o cambiar el rol de un usuario y tiene TTL
  60 s; **asume una sola instancia de la API** (con varias instancias haría falta Redis o similar).
  El evento `permissions.updated` se emite por socket.io en el mismo servidor HTTP.

## Alternatives Considered

### Revocar todos los refresh del usuario al detectar reuso

- Pros: más simple y más agresivo contra token robado.
- Cons: un atacante con un token viejo puede cerrar las sesiones legítimas nuevas del usuario
  (denegación de servicio); la auditoría pidió limitar el daño a la cadena afectada.
- Rechazado en el endurecimiento.

### Lista negra de access tokens en Redis o base de datos

- Pros: revocación instantánea por token individual.
- Cons: requiere infraestructura o escrituras en cada petición; el MVP no tiene Redis y los access
  tokens duran pocos minutos.
- Rechazado para el MVP: `tokensValidAfter` invalida por usuario todos los tokens emitidos antes
  de la marca (logout, contraseña, desactivación); una lista negra por token puede añadirse si se
  necesita revocar una sola sesión sin afectar access tokens de otras.

### `logout` solo revocaba el refresh token

- Pros: no afecta otras sesiones.
- Cons: el access token seguía siendo válido hasta 15 minutos después de cerrar sesión.
- Rechazado: con `tokensValidAfter` se corta el acceso de inmediato y las otras sesiones pueden
  renovar.

## Consequences

- Los access tokens emitidos antes de un logout/cambio de contraseña/desactivación responden
  `401`; los refresh revocados de esa sesión también.
- La revocación masiva al desactivar o cambiar contraseña invalida todas las sesiones del usuario;
  es el comportamiento esperado por seguridad.
- La caché de permisos y el throttle de QR en memoria limitan el despliegue a una instancia hasta
  migrar a un almacén compartido.
- Pruebas de integración (`test/api.test.ts`) cubren logout, reuso de refresh, login concurrente,
  anti escalada, idempotencia, QR y desactivación/cambio de contraseña.
