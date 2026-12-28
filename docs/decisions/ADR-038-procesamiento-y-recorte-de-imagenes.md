# ADR-038: Procesamiento y recorte de imagenes con sharp y react-easy-crop

## Status

Accepted

## Date

2026-12-27

## Context

Las imagenes se subian como `dataUrl` base64 en un JSON, pero la API usaba el limite
por defecto de Express (100 KB), por lo que cualquier foto real respondia `413 Request
Entity Too Large` antes de llegar a la validacion de 2 MB. Ademas se guardaban los bytes
originales sin normalizar tamano, orientacion ni peso, y el usuario no podia encuadrar la
imagen antes de subirla.

## Decision

- **Limite de cuerpo:** `main.ts` desactiva el body parser por defecto de Nest y registra
  `express.json`/`urlencoded` con limite `4mb` (2 MB binarios en base64 ~2.8 MB; el esquema
  compartido acepta hasta 3,000,000 caracteres). `deploy/Caddyfile` aplica `max_size 8MB`
  tambien a los dominios del panel y de la carta.
  - **Actualizacion (2026-12-28):** el limite por imagen se amplio de 2 MB a 5 MB
    (`MAX_IMAGE_BYTES = 5 * 1024 * 1024` en `parseImageDataUrl` y `7,200,000` caracteres en
    los esquemas Zod); el cuerpo JSON paso a `8mb` (5 MB binarios en base64 ~6.7 MB) y Caddy a
    `max_size 12MB` en `deploy/Caddyfile` y `deploy/northflank/Caddyfile`.
- **Normalizacion en la API con `sharp`:**
  - `apps/api/src/common/image-processor.ts` valida la imagen con `sharp` (limite de 40 MP,
    `failOn: 'error'`, auto-orientacion por EXIF) y la guarda en el mismo formato
    (PNG/JPEG/WebP/GIF).
  - **Producto:** cuadrado `800×800` con recorte centrado (`cover`); si la imagen es mas
    pequena que 800 px no se amplia.
  - **Logo:** se contiene en `512×512` sin deformar ni ampliar (`inside`), conservando
    transparencia.
  - **Avatar:** cuadrado `512×512` con recorte centrado (`cover`), sin ampliar imagenes
    menores.
  - Calidad JPEG/WebP `84` (JPEG con `mozjpeg`), PNG con compresion `9`; se eliminan
    metadatos EXIF al reprocesar. Si la imagen viene corrupta, responde `400` en lugar de
    guardar un archivo invalido.
  - Se mantiene la validacion previa de magic bytes y el limite de 5 MB de
    `parseImageDataUrl`; cualquier extension/formato fuera de PNG/JPG/WebP/GIF se rechaza.
- **Recorte interactivo en el panel con `react-easy-crop`:**
  - Nuevo componente reutilizable `apps/admin/src/components/ImageCropDialog.tsx`:
    permite arrastrar, hacer zoom y recortar en aspecto cuadrado; para PNG/JPEG/WebP el
    recorte se dibuja en un canvas en el navegador y se envia como `dataUrl`. Para GIF se
    envia el GIF original mas `crop: { x, y, width, height }` en pixeles y `sharp` aplica
    el recorte sobre todos los fotogramas (`animated: true`), conservando la animacion.
  - Se usa al elegir foto de producto (`800×800`), logo del local (`512×512`) y foto de
    perfil (`512×512`). La API vuelve a validar y normalizar aunque el cliente ya haya
    recortado (el servidor es la fuente de verdad).
- **Pruebas y documentacion:** se actualiza la prueba de foto de producto para generar una
  imagen valida de 1200×600 con `sharp` y verificar que se guarda en `800×800`; se mantiene
  la prueba de body grande (>100 KB) que exige `400` y no `413`; el fixture de logo de
  `reports.test.ts` usa un PNG valido generado con `sharp`. Suite **69/69 OK**. Dependencias
  aprobadas: `sharp` en `apps/api` y `react-easy-crop` en `apps/admin`.

## Consequences

- Las fotos reales se suben sin el `413` y se guardan livianas y homogeneas; el recorte
  manual del panel no reemplaza la validacion ni el reescalado del servidor.
- Los GIF animados se conservan como GIF cuando se suben por API; si se recortan en el
  panel quedan como PNG estatico (limitacion aceptada para el recorte en canvas).
- El proceso agrega CPU al subir imagenes (sharp/libvips es rapido y asincrono) y una
  dependencia nativa con binarios precompilados; en el VPS hay que instalar dependencias
  con `pnpm install --frozen-lockfile` para obtener el binario correcto de la plataforma.
