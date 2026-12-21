# ADR-013: Configuración del local y IGV por defecto para productos nuevos (C-12)

## Status

Accepted

## Date

2026-12-21

## Context

`LocalSettings` existía desde la Fase 1 con 15 campos, pero no había endpoints para leerlos o
editarlos y `LocalSettings.taxRate` no se usaba al crear productos (`createProductSchema` fijaba
18). Además, la UI de asistencia necesitaba conocer los métodos de marcación activos del local y
el formulario de productos necesita el IGV por defecto, sin exigir a todo el personal el permiso
`configuracion.local.editar` (C-12). El esquema ya contenía todos los campos necesarios, por lo
que no hace falta migración.

## Decision

- **Endpoints (`configuracion.local.editar`):** `GET /api/configuracion/local` y
  `PATCH /api/configuracion/local` (idempotente). Campos editables: `businessName`, `tradeName`,
  `taxId`, `fiscalAddress`, `taxRate` (0–100, 2 decimales), `requireOrderConfirmation`,
  `customerCancelWindowMinutes` (0–60; 0 desactiva), `blockQrOrdersWithoutStaff`,
  `pendingEscalationMinutes` (0–1440; 0 desactiva escalamiento), `autoCloseToleranceMinutes`
  (0–240), `attendanceQrRotationSeconds` (5–300), `activeClockMethods` (subconjunto no vacío de
  `APP`/`QR`/`MANUAL`, sin duplicados) y `autoGuidesEnabled`. `currency` y `geofenceRadiusMeters`
  no se exponen (moneda fija PEN; geolocalización fuera del MVP).
- **Respuesta:** `taxRate` se serializa como texto con 2 decimales (`"18.00"`); el resto de
  campos numéricos como enteros/booleanos; `updatedAt` ISO.
- **Auditoría:** cada `PATCH` escribe `config.local.updated` en `ActivityLog` dentro de la misma
  transacción, con `changes: { campo: { from, to } }` (tasa formateada como texto).
- **Ajustes para la UI en `/auth/me`:** `MeResponse.settings` incluye `taxRate`,
  `activeClockMethods` y `autoGuidesEnabled` del local de la petición, para que cualquier usuario
  autenticado pueda:
  - usar el IGV por defecto en el formulario de productos;
  - mostrar en `/asistencia/mi` solo los métodos activos (App / QR con código de 6 dígitos / aviso
    de que solo hay marcación manual por supervisor).
- **IGV por defecto en productos:** `createProductSchema.taxRate` pasa a ser opcional; si el
  cliente no lo envía, `ProductsService.create` usa `LocalSettings.taxRate` del local (o 18 como
  último respaldo). El formulario de productos del panel precarga el IGV de `me.settings.taxRate`.
  Los productos existentes y los pedidos ya creados conservan su snapshot; cambios futuros de la
  tasa local no alteran productos ya creados.
- **Efecto operativo inmediato:** al cambiar `activeClockMethods`, la marcación por App/QR se
  rechaza o permite en el servidor (el `AttendanceService` ya leía `activeClockMethods`); al
  cambiar `attendanceQrRotationSeconds`, el QR rotativo cambia en la siguiente lectura; los
  cambios de `requireOrderConfirmation`, ventana de cancelación y escalamiento afectan a los
  pedidos QR y al cron de escalamiento siguientes.
- **UI:** nueva pantalla `/configuracion` con cuatro tarjetas (negocio, pedidos QR, asistencia y
  turnos, datos fijos) y botones Guardar/Descartar; permiso de ruta
  `configuracion.local.editar` (la única hoja existente para configuración).

## Alternatives Considered

### Endpoint de lectura separado para todo el personal

- Pros: no mezclar lectura con edición.
- Cons: añadiría una hoja de permiso nueva y más superficie; los únicos datos que necesita el
  personal común (`taxRate`, `activeClockMethods`, `autoGuidesEnabled`) ya viajan en `/auth/me`.
  Se mantiene la lectura completa protegida por `configuracion.local.editar`.

### Mantener `taxRate` obligatorio en `createProductSchema`

- Pros: no cambia el contrato de creación.
- Cons: el IGV local seguiría sin gobernar productos nuevos vía API; hacerlo opcional con
  respaldo en el local es compatible hacia atrás (quien envía `taxRate` mantiene su valor).

## Consequences

- `packages/shared` agrega `updateLocalSettingsSchema` y `activeClockMethodSchema`; hay que
  compilar shared tras cambios.
- `GET /api/auth/me` devuelve un campo `settings` adicional; los clientes que no lo usan no se
  rompen.
- Sin migraciones ni dependencias nuevas.
- Queda pendiente el registro de guías (`UserGuideProgress`) y los recorridos con `driver.js`
  (C-08), además del resto del Hito 3.
