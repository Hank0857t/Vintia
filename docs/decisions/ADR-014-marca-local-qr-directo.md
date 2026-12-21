# ADR-014: Marca del local, logo propio y carta directa por QR de mesa

## Status

Accepted

## Date

2026-12-21

## Context

Vintia es el nombre del proyecto, no el de los locales: cada licorería/bar necesita mostrar su
propio nombre, logo y color en la carta que ven sus clientes. Además, el flujo anterior pedía
alias + PIN + edad antes de mostrar la carta, lo que añadía fricción al escanear el QR de la
mesa. Se aprobó modelar identidad visual por local (migración aditiva), abrir la carta pública
por QR y generar un QR imprimible por mesa con la marca del local.

## Decision

- **Modelo (`LocalSettings`):** columnas aditivas `logoUrl String?` y
  `primaryColor String @default("#f59e0b")` en la migración
  `20261221000002_branding_local` (sin cambios destructivos). `primaryColor` exige `#RRGGBB`;
  `logoUrl` acepta `null`, una URL `http(s)` o un archivo local bajo `/api/uploads/branding/`.
- **Logo propio:** `POST /api/configuracion/local/logo` (`configuracion.local.editar`,
  idempotente) recibe `{ dataUrl }` JSON con imagen PNG/JPEG/WebP en base64 (máximo 2 MB),
  valida la firma real del archivo y lo guarda en `apps/api/storage/branding/` (ignorado por git
  y configurable por directorio de trabajo). Se sirve público en
  `GET /api/uploads/branding/:filename` con caché inmutable; al reemplazar o quitar el logo se
  borra el archivo local anterior. Se evita añadir `multer`/`@types/multer` para una sola
  subida; si en el futuro se suben más archivos se migrará a multipart.
- **Configuración y `/auth/me`:** `GET/PATCH /api/configuracion/local` exponen y editan
  `logoUrl` y `primaryColor` (auditados en `config.local.updated`). `GET /api/auth/me` añade
  `settings.brandName` (nombre comercial → nombre del local → nombre del `Branch`),
  `settings.logoUrl` y `settings.primaryColor` para que el panel muestre la marca y la tarjeta
  imprimible use los datos sin exigir el permiso de configuración.
- **Carta pública por QR (menú directo):** `GET /api/publico/mesas/:qrToken/carta` (público,
  throttle 60/min por IP) devuelve la marca del local, la mesa, si hay sesión abierta, los
  productos activos con stock > 0 y los indicadores de pedido (`orderingEnabled`,
  `orderingMessage`, `confirmationRequired`, `customerCancelWindowMinutes`). El cliente navega
  la carta sin PIN; al enviar el primer pedido la app pide alias, PIN de 4 dígitos y declaración
  de edad (`POST /api/publico/mesas/:qrToken/unirse`) y luego crea el pedido con el JWT de
  invitado. Así el pedido sigue protegido y notificado al personal, pero se elimina la fricción
  de entrar antes de ver la carta.
- **QR imprimible por mesa:** `GET /api/mesas/:id/qr/imagen` (`mesas.qr.generar`) devuelve la
  URL más el SVG del QR generado con `qrcode` (dependencia aprobada en la API). El panel
  (`/mesas/:id`) muestra el QR y un botón que abre una tarjeta A6 imprimible con logo, nombre
  del local, color de marca, número de mesa y QR. Cada mesa conserva su `qrToken` propio y
  regenerable.
- **Marca en la app del cliente:** `apps/customer` es white-label: usa logo, nombre y color del
  local (variables CSS `--brand` / `--brand-ink` con contraste calculado) y aplica un sistema
  visual propio (Fraunces + Manrope, tarjetas cálidas, animaciones de entrada, hojas con
  transición, respeto por `prefers-reduced-motion`). El panel conserva su identidad pero muestra
  logo/nombre del local en la navegación.

## Alternatives Considered

### Subir el logo con `multipart/form-data` y `multer`

- Pros: estándar para archivos grandes.
- Cons: suma dependencias y configuración para un único caso; un logo de 2 MB en base64 es
  suficiente y permite reutilizar idempotencia JSON existente.

### Guardar el logo como base64 en la base de datos

- Pros: sin sistema de archivos.
- Cons: hincha la base y las respuestas de settings; servirlo como archivo estático es más
  simple y cacheable.

### Mantener el PIN como paso obligatorio antes de la carta

- Pros: menos cambios en la app.
- Cons: fricción innecesaria al escanear; el cliente quiere ver la carta primero. El pedido
  sigue exigiendo PIN, alias y edad, de modo que no se debilita el control.

## Consequences

- Migración aplicada `20261221000002_branding_local`; no modifica datos existentes (color por
  defecto ámbar para locales previos).
- Nueva dependencia aprobada: `qrcode` (+ `@types/qrcode` en dev) en `@vintia/api`.
- `apps/api/storage/` debe existir/poder crearse en el servidor; en despliegue conviene un
  volumen persistente o almacenamiento de objetos para los logos.
- El bucket de logos es público por diseño (se muestra a clientes); no guardar información
  sensible en los archivos.
- Pruebas de integración cubren color, validación de logo, borrado del archivo, carta pública
  por QR, `/auth/me` e imagen QR. Falta comprobar en un dispositivo móvil real la impresión de
  la tarjeta desde el diálogo del navegador.
