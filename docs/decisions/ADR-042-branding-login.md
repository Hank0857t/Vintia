# ADR-042: Marca configurable en el login e imagen de portada

## Status

Accepted

## Date

2026-12-28

## Context

El login rediseñado mostraba la marca "Vintia" fija (logo SVG, nombre, título e ícono de
pestaña) aunque el local ya configurara `businessName`/`tradeName` y `logoUrl` en Configuración.
Además, el panel izquierdo de la pantalla de inicio de sesión era una ilustración fija que el
local no podía reemplazar por su propia imagen.

## Decision

- `LocalSettings.loginImageUrl` (nullable) guarda una imagen opcional para el panel izquierdo
  del login. Se sube con `POST /api/configuracion/local/login-image` (idempotente, permiso
  `configuracion.local.editar`), se recorta en cuadrado con `ImageCropDialog` (react-easy-crop)
  para que el usuario elija posición y zoom, y el panel envía el archivo original + `crop` en
  píxeles para que `sharp` recorte sin recodificar de más ni ampliar (máximo 1600×1600, calidad
  90 en JPEG/WebP). Se sirve por `GET /api/uploads/branding/:filename`. Reemplazarla o quitarla
  borra el archivo anterior.
- `GET /api/publico/marca` (público) expone solo la marca del local activo por defecto:
  `name` (`tradeName` → `businessName` → nombre del local), `logoUrl`, `primaryColor` y
  `loginImageUrl`. El login la consume para el logo/nombre del panel derecho y del panel
  izquierdo, y para el título e ícono de la pestaña (con `Vintia` como respaldo si la API no
  responde).
- Si `loginImageUrl` está definida, el panel izquierdo muestra esa imagen a pantalla completa
  (`object-fit: cover`) en lugar de la ilustración por defecto. El logo configurado (`logoUrl`)
  se usa en el login, el panel, la carta y como favicon del panel y de la carta.

## Alternatives Considered

- **Reusar `logoUrl` como imagen de fondo del login:** el logo es una marca cuadrada pequeña;
  forzarla de fondo deforma o pixela la pantalla.
- **Guardar la imagen fuera de `LocalSettings`:** agrega otra tabla para un único archivo por
  local; un campo opcional mantiene el patrón de `logoUrl`.
- **Incluir marca en `/api/health` o `/api/auth/me`:** `/auth/me` exige sesión y el login ocurre
  antes; un endpoint público dedicado evita filtrar ajustes internos.

## Consequences

- Migración aditiva `20261228000001_login_branding` (`LocalSettings.loginImageUrl TEXT`).
- La imagen del login no se muestra en pantallas menores a 1024 px (el diseño móvil oculta el
  panel ilustrado); el logo y el nombre sí aparecen siempre en el formulario.
- El cambio de marca se refleja en el login al recargar; el login consulta la marca pública en
  cada montaje (sin caché persistente).
