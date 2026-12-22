# Permisos de Vintia — árbol y correspondencia

Este documento es la referencia de la **Fase 2** (árbol de permisos y correspondencia) y del
contrato de endpoints que implementa la **Fase 3**. Las claves viven en
`packages/shared/src/permissions.ts` (`PERMISSIONS`, `PERMISSION_TREE`), que es la
fuente de verdad tanto para el seed como para el backend y el frontend.

- Los nodos **padre** son agrupadores visuales del árbol de roles.
- Las **hojas** son acciones y son las únicas que se guardan en `RolePermission`.
- El rol de sistema **Administrador** (`isSystem = true`) tiene siempre todas las hojas.
- En el backend cada endpoint del personal exige su permiso con `@RequirePermissions(...)`
  y responde `403` si falta. En el frontend las rutas y botones se ocultan con las mismas
  claves, pero la seguridad real está en el backend.

> Ya están implementados los endpoints de autenticación, usuarios, roles, asistencia y turnos
> (Fase 3), inventario, caja, mesas/sesiones/cuentas y pedidos del personal (Fase 4),
> notificaciones/tiempo real + app del cliente por QR (Hito 2: Fases 6 y 7) y dashboard +
> historial + exportación CSV (backend Fase 8, 2026-12-21). Los de configuración local y guías
> siguen siendo el contrato previsto para fases posteriores. Si alguno cambia al implementarlo, se
> actualiza este documento; `apps/api/prisma/seed.ts` no requiere cambios mientras las claves
> hoja se mantengan.

## Rutas del panel (planificadas para la Fase 5)

| Ruta | Pantalla | Permiso de la ruta (`.ver` / vista) |
|---|---|---|
| `/dashboard` | Dashboard | `dashboard.estadisticas.ver` |
| `/inventario/productos` | Productos | `inventario.productos.ver` |
| `/inventario/catalogo/categorias` | Catálogo · Categorías | `inventario.categorias.ver` |
| `/inventario/catalogo/marcas` | Catálogo · Marcas | `inventario.marcas.ver` |
| `/inventario/catalogo/proveedores` | Catálogo · Proveedores | `inventario.proveedores.ver` |
| `/inventario/catalogo/areas` | Catálogo · Áreas de preparación | `inventario.areas.ver` |
| `/inventario/compras` | Compras | `inventario.compras.ver` |
| `/inventario/stock` | Stock | `inventario.stock.ver` |
| `/inventario/ajustes` | Ajustes de stock | `inventario.ajustes.ver` |
| `/caja` | Caja | `caja.movimientos.ver` |
| `/mesas` | Mesas | `mesas.ver` |
| `/mesas/:mesaId` | Detalle de mesa, cuenta y pedidos | `mesas.ver` |
| `/pedidos` | Bandeja de pedidos | `mesas.pedidos.aceptar` |
| `/asistencia/mi` | Mi asistencia | `asistencia.ver_propia` |
| `/asistencia` | Asistencia del personal / en turno | `asistencia.ver_todos` |
| `/turnos` | Programación de turnos | `turnos.gestionar` |
| `/personal/areas-trabajo` | Personal · Áreas de trabajo | `usuarios.areas_trabajo.ver` |
| `/historial` | Historial general | `historial.ver` |
| `/historial/mio` | Mi historial | `historial.ver_propio` |
| `/usuarios` | Usuarios | `usuarios.ver` |
| `/roles` | Roles y árbol de permisos | `roles.ver` |
| `/configuracion` | Configuración del local | `configuracion.local.editar` |
| `/login`, `/403` | Públicas | — |

Las pantallas con permisos de acción (crear, editar, anular, cobrar, etc.) muestran u
ocultan cada botón con `<Can permission="...">` / `usePermissions().can(...)`.

## Correspondencia permiso ↔ frontend ↔ backend

### Dashboard

| Permiso | Dónde se usa en el frontend | Endpoints protegidos |
|---|---|---|
| `dashboard.estadisticas.ver` | Ruta `/dashboard` y todos sus gráficos y filtros | `GET /api/dashboard/resumen`, `/ventas?groupBy=day\|week\|month\|hour\|table`, `/productos-top?limit=`, `/compras?groupBy=day\|week\|month`, `/caja`, `/stock-bajo`, `/tiempos` (todos con `from`/`to` opcionales en días del local) |

### Inventario

| Permiso | Dónde se usa en el frontend | Endpoints protegidos |
|---|---|---|
| `inventario.productos.ver` | Ruta `/inventario/productos` | `GET /api/productos`, `GET /api/productos/:id` |
| `inventario.productos.crear` | Botón «Nuevo producto» en `/inventario/productos` | `POST /api/productos` |
| `inventario.productos.editar` | Botón «Editar» en `/inventario/productos` | `PATCH /api/productos/:id` |
| `inventario.productos.eliminar` | Botón «Eliminar/desactivar» en `/inventario/productos` | `DELETE /api/productos/:id` |
| `inventario.categorias.ver` | Ruta `/inventario/catalogo/categorias` | `GET /api/categorias` |
| `inventario.categorias.gestionar` | Crear/editar/desactivar en `/inventario/catalogo/categorias` | `POST /api/categorias`, `PATCH /api/categorias/:id`, `DELETE /api/categorias/:id` |
| `inventario.marcas.ver` | Ruta `/inventario/catalogo/marcas` y selector de marca en productos | `GET /api/marcas` |
| `inventario.marcas.gestionar` | Crear/editar/desactivar en `/inventario/catalogo/marcas` | `POST /api/marcas`, `PATCH /api/marcas/:id`, `DELETE /api/marcas/:id` |
| `inventario.proveedores.ver` | Ruta `/inventario/catalogo/proveedores` | `GET /api/proveedores` |
| `inventario.proveedores.gestionar` | Crear/editar/desactivar en `/inventario/catalogo/proveedores` | `POST /api/proveedores`, `PATCH /api/proveedores/:id`, `DELETE /api/proveedores/:id` |
| `inventario.areas.ver` | Ruta `/inventario/catalogo/areas`, filtros de productos/stock y selector de área de preparación en productos | `GET /api/areas` (también permitido con `inventario.productos.ver` porque alimenta su selector) |
| `inventario.areas.gestionar` | Crear, editar, desactivar y reactivar áreas de preparación en `/inventario/catalogo/areas` | `POST /api/areas`, `PATCH /api/areas/:id`, `DELETE /api/areas/:id` |
| `inventario.compras.ver` | Ruta `/inventario/compras` | `GET /api/compras`, `GET /api/compras/:id` |
| `inventario.compras.crear` | Botón «Registrar compra» en `/inventario/compras` | `POST /api/compras` |
| `inventario.compras.anular` | Botón «Anular» en `/inventario/compras` | `POST /api/compras/:id/anular` |
| `inventario.stock.ver` | Ruta `/inventario/stock` y alertas de stock mínimo | `GET /api/stock` (stock físico; las reservas se descuentan en la carta pública y validaciones de pedido), `GET /api/stock/alertas` |
| `inventario.ajustes.ver` | Ruta `/inventario/ajustes` | `GET /api/ajustes-stock` |
| `inventario.ajustes.crear` | Botón «Nuevo ajuste» en `/inventario/ajustes` | `POST /api/ajustes-stock` |

### Caja

| Permiso | Dónde se usa en el frontend | Endpoints protegidos |
|---|---|---|
| `caja.apertura.ejecutar` | Botón «Abrir caja» en `/caja` | `POST /api/caja/apertura` |
| `caja.cierre.ejecutar` | Botón «Cerrar caja» en `/caja` | `POST /api/caja/cierre` |
| `caja.movimientos.ver` | Ruta `/caja` (estado de caja e historial de movimientos) | `GET /api/caja/actual`, `GET /api/caja/movimientos` |
| `caja.movimientos.crear` | Botones «Registrar ingreso» y «Registrar egreso» en `/caja` | `POST /api/caja/movimientos` |

### Mesas, pedidos y cuentas

| Permiso | Dónde se usa en el frontend | Endpoints protegidos |
|---|---|---|
| `mesas.ver` | Rutas `/mesas` y `/mesas/:mesaId` | `GET /api/mesas`, `GET /api/mesas/:id`, `GET /api/sesiones/:id` |
| `mesas.gestionar` | Crear/editar/desactivar mesas en `/mesas` | `POST /api/mesas`, `PATCH /api/mesas/:id`, `DELETE /api/mesas/:id` |
| `mesas.sesiones.abrir` | Botón «Abrir mesa» en `/mesas`, aceptar/rechazar solicitudes QR y cambio de modo de cuenta en `/mesas/:mesaId` | `POST /api/mesas/:id/sesiones`, `POST /api/mesas/:id/solicitudes/:requestId/aceptar`, `POST /api/mesas/:id/solicitudes/:requestId/rechazar`, `PATCH /api/sesiones/:id` (cuerpo `{ accountMode: "SHARED" \| "SPLIT" }`) |
| `mesas.sesiones.cerrar` | Botón «Cerrar mesa» en `/mesas/:mesaId` | `POST /api/sesiones/:id/cerrar` |
| `mesas.qr.generar` | Botón «QR de la mesa», «Regenerar» e «Imprimir tarjeta» en `/mesas` y `/mesas/:mesaId` | `GET /api/mesas/:id/qr`, `GET /api/mesas/:id/qr/imagen`, `POST /api/mesas/:id/qr/regenerar` |
| `mesas.pedidos.registrar` | Carrito de pedido del personal en `/mesas/:mesaId` | `POST /api/sesiones/:id/pedidos` |
| `mesas.pedidos.confirmar` | Botón «Confirmar» en `/pedidos` para pedidos QR `POR_CONFIRMAR` | `POST /api/pedidos/:id/confirmar` (pasa `POR_CONFIRMAR → PENDIENTE` y recién emite la notificación) |
| `mesas.pedidos.aceptar` | Bandeja `/pedidos` (junto con `confirmar` o `notificaciones.pedidos.recibir`, por OR) y botones «Aceptar», «En preparación» y «Listo» | `GET /api/pedidos`, `GET /api/pedidos/:id` (`@RequireAnyPermissions`: aceptar / confirmar / recibir), `POST /api/pedidos/:id/aceptar`, `POST /api/pedidos/:id/preparar`, `POST /api/pedidos/:id/listo` |
| `mesas.pedidos.liberar` | Botón «Liberar» en `/pedidos` | `POST /api/pedidos/:id/liberar` |
| `mesas.pedidos.reasignar` | Acción «Reasignar» en `/pedidos` | `POST /api/pedidos/:id/reasignar` |
| `mesas.pedidos.entregar` | Botón «Entregar» en `/pedidos` y `/mesas/:mesaId` | `POST /api/pedidos/:id/entregar` |
| `mesas.pedidos.revertir_entrega` | Acción «Revertir entrega» (con motivo) en `/pedidos` | `POST /api/pedidos/:id/revertir-entrega` |
| `mesas.pedidos.anular` | Acción «Anular» (con motivo) en `/pedidos` y `/mesas/:mesaId` | `POST /api/pedidos/:id/anular` |
| `mesas.cuentas.dividir` | Botón «Dividir cuenta» en `/mesas/:mesaId` | `POST /api/cuentas/:id/dividir` |
| `mesas.cuentas.mover_items` | Acción «Mover ítems» entre cuentas en `/mesas/:mesaId` | `POST /api/cuentas/mover-items` |
| `mesas.cuentas.cobrar` | Botón «Cobrar» en `/mesas/:mesaId` | `POST /api/cuentas/:id/cobrar` |

> Los endpoints públicos de la app del cliente (`/api/publico/...`) no usan permisos del
> personal: se autentican con el JWT temporal de sesión de mesa y tienen rate limiting.

### Notificaciones

| Permiso | Dónde se usa en el frontend | Endpoints / reglas |
|---|---|---|
| `notificaciones.pedidos.recibir` | Bandeja `/pedidos` (OR con aceptar/confirmar), ruta `/avisos`, sonido/contador y suscripción Web Push | `GET /api/notificaciones/estado`, `POST/DELETE /api/notificaciones/suscripciones`; además es criterio de destinatario en `NotificationService` (asistencia abierta, sin descanso, área del producto y este permiso) |

### Asistencia y turnos

| Permiso | Dónde se usa en el frontend | Endpoints protegidos |
|---|---|---|
| `asistencia.marcar` | Botones «Iniciar turno», «Salir a descanso», «Volver» y «Terminar turno» en `/asistencia/mi` | `POST /api/asistencia/entrada`, `/descanso/iniciar`, `/descanso/terminar`, `/salida` (idempotentes; cuerpo opcional, método `APP` por defecto) |
| `asistencia.ver_propia` | Ruta `/asistencia/mi` e historial propio | `GET /api/asistencia/mia` |
| `asistencia.ver_todos` | Ruta `/asistencia` (en vivo, reporte y pendientes de revisión) | `GET /api/asistencia`, `GET /api/asistencia/en-turno`, `GET /api/asistencia/reporte` |
| `asistencia.qr_pantalla` | Tarjeta «QR del local» en `/asistencia` (monitor fijo) | `GET /api/asistencia/qr` |
| `asistencia.corregir` | Acción «Corregir» (con motivo) en `/asistencia` y marcación manual por un supervisor | `PATCH /api/asistencia/:id/corregir`; `POST /api/asistencia/{entrada,salida}` con `method: "MANUAL"` + `userId` + `note` |
| `asistencia.exportar` | Botón «Exportar» en `/asistencia` | `GET /api/asistencia/exportar` (CSV UTF-8 con BOM) |
| `turnos.gestionar` | Rutas `/personal/turnos` (calendario semanal) | `GET /api/turnos`, `GET /api/turnos/:id`, `POST /api/turnos`, `POST /api/turnos/recurrentes`, `PATCH /api/turnos/:id`, `DELETE /api/turnos/:id` |

### Historial

| Permiso | Dónde se usa en el frontend | Endpoints protegidos |
|---|---|---|
| `historial.ver` | Ruta `/historial` (filtros y línea de tiempo de cualquier mesa/caja/usuario) | `GET /api/historial` (filtros: `from`, `to`, `userId`, `actorType`, `action`, `entityType`, `tableId`, `sessionId`, `cashRegisterId`, `search`, `page`, `pageSize`) |
| `historial.ver_propio` | Ruta `/historial/mio` | `GET /api/historial/mio` (mismos filtros, forzado a `actorId = usuario actual`) |
| `historial.exportar` | Botón «Exportar» en `/historial` y `/historial/mio` | `GET /api/historial/exportar` (CSV UTF-8 BOM, máx. 5000 filas; sin `historial.ver` o con `scope=mine` se limita a lo propio) |

### Usuarios, roles y configuración

| Permiso | Dónde se usa en el frontend | Endpoints protegidos |
|---|---|---|
| `usuarios.ver` | Ruta `/usuarios` | `GET /api/usuarios`, `GET /api/usuarios/:id` |
| `usuarios.crear` | Botón «Nuevo usuario» en `/usuarios` | `POST /api/usuarios` |
| `usuarios.editar` | Botón «Editar» en `/usuarios` | `PATCH /api/usuarios/:id` |
| `usuarios.desactivar` | Acción «Desactivar» en `/usuarios` | `PATCH /api/usuarios/:id/desactivar` |
| `usuarios.areas_trabajo.ver` | Ruta `/personal/areas-trabajo`, selector de área de trabajo en usuarios y turnos | `GET /api/areas-trabajo` (también permitido con `usuarios.ver`, `turnos.gestionar` o `asistencia.verTodos` porque alimenta sus selectores) |
| `usuarios.areas_trabajo.gestionar` | Crear, editar, desactivar y reactivar áreas de trabajo en `/personal/areas-trabajo` | `POST /api/areas-trabajo`, `PATCH /api/areas-trabajo/:id`, `DELETE /api/areas-trabajo/:id` |
| `roles.ver` | Ruta `/roles` y árbol de permisos | `GET /api/roles`, `GET /api/permisos` |
| `roles.crear` | Botón «Nuevo rol» en `/roles` | `POST /api/roles` |
| `roles.editar` | Edición del rol y su árbol en `/roles` | `PATCH /api/roles/:id` |
| `roles.eliminar` | Acción «Eliminar» en `/roles` | `DELETE /api/roles/:id` |
| `configuracion.local.editar` | Ruta `/configuracion`, marca del local (logo y color) y lectura/edición de ajustes | `GET /api/configuracion/local`, `PATCH /api/configuracion/local` (idempotente), `POST /api/configuracion/local/logo` (idempotente) |

### Endpoints sin permiso específico (autenticados)

- `GET /api/health` — público.
- `POST /api/auth/login` (10 intentos/min por IP; 5 fallos bloquean la cuenta 15 min),
  `POST /api/auth/refresh` (30/min; rota el refresh token y detecta reutilización) — públicos.
- `POST /api/auth/logout`, `GET /api/auth/me` — requieren JWT del personal.
- `GET/PUT /api/guias/progreso` — cada usuario gestiona su propio avance de guías (fases posteriores).

### Endpoints públicos de la app del cliente (`/api/publico/*`, Hito 2)

No usan permisos del personal; están marcados `@Public()` (excepción `EX-01` de `CONSTRAINTS.md`)
y tienen rate limiting. Los que exponen sesión usan `GuestAuthGuard` con el JWT temporal de
sesión de mesa (`Authorization: Bearer <guestToken>`, `JWT_GUEST_SECRET`); cerrar la mesa invalida
esos tokens.

| Método y ruta | Auth | Descripción |
|---|---|---|
| `GET /api/publico/mesas/:qrToken` | Público | Datos mínimos de mesa/local (marca: nombre, logo, color) y si la sesión está abierta |
| `GET /api/publico/mesas/:qrToken/carta` | Público (throttle 120/min IP) | Carta directa sin PIN: marca del local, mesa, productos activos con stock > 0, indicadores de pedido y solicitud de apertura (`requestOpenEnabled`, `requestOpenMessage`, `openRequest` del `deviceId` consultado) |
| `POST /api/publico/mesas/:qrToken/solicitud-apertura` | Público (throttle 20/min IP) | Mesa libre + caja abierta: crea/actualiza la solicitud `PENDIENTE` del dispositivo con alias, 18+ e ítems (valida productos y stock disponible con reserva blanda), audita `table.open_requested` y avisa al personal |
| `POST /api/publico/mesas/:qrToken/unirse` | Público (throttle 20/min IP + 5 fallos PIN/10 min por dispositivo+QR si se envía `pin`) | Valida sesión abierta, alias, `deviceId` y declaración de edad; `pin` es opcional (el QR identifica la mesa; si llega se valida); crea `Guest`, cuenta propia si `SPLIT` y emite JWT de invitado |
| `GET /api/publico/carta` | Invitado | Productos activos con stock disponible (físico − reserva de pedidos activos) > 0 en el local, precio vigente, `orderingEnabled`/mensaje y `confirmationRequired` |
| `GET /api/publico/pedidos` | Invitado | Pedidos del invitado en la sesión, estado y `canCancel` según ventana |
| `POST /api/publico/pedidos` | Invitado + `@Idempotent()` | Crea pedido con ítems del invitado; nace `POR_CONFIRMAR` si `requireOrderConfirmation=true` o `PENDIENTE` si es `false`; valida caja abierta, stock disponible con reserva blanda y personal disponible |
| `POST /api/publico/pedidos/:id/cancelar` | Invitado + `@Idempotent()` | Cancela mientras esté `POR_CONFIRMAR`/`PENDIENTE` dentro de `customerCancelWindowMinutes` (motivo «Cancelado por el cliente») |
| `GET /api/uploads/branding/:filename` | Público | Sirve el logo del local (PNG/JPG/WebP, caché inmutable); solo nombres válidos del directorio de logos |

### Endpoints de notificaciones (personal autenticado)

| Método y ruta | Permiso | Descripción |
|---|---|---|
| `GET /api/notificaciones/estado` | `notificaciones.pedidos.recibir` | `{ enabled, publicKey, subscriptions }`; `enabled=false` si faltan claves VAPID |
| `POST /api/notificaciones/suscripciones` | `notificaciones.pedidos.recibir` + `@Idempotent()` | Upsert de `PushSubscription` por `endpoint` con claves `p256dh`/`auth` y `deviceId` |
| `DELETE /api/notificaciones/suscripciones` | `notificaciones.pedidos.recibir` + `@Idempotent()` | Baja de la suscripción del usuario actual |

WebSocket (socket.io, mismo origen): `auth.token` acepta el access JWT del personal o el JWT de
invitado. Salas: `user:{id}`, `branch:{branchId}:staff`, `branch:{branchId}:area:{area}`,
`table-session:{sessionId}`. Eventos: `order.item.*`, `table.session.*`, `check.paid`,
`permissions.updated`, `notification` (alerta para destinatarios) y `connected`.

## Convenciones de la API implementadas en la Fase 3

- **Autenticación:** `Authorization: Bearer <accessToken>` (JWT de 15 min por defecto).
  `JwtAuthGuard` global verifica el token y recarga usuario y rol desde la base en cada
  petición: una desactivación o cambio de rol surte efecto inmediato. `refreshToken`
  (3 días por defecto, ADR-023) se guarda hasheado (SHA-256) en `RefreshToken` y rota en cada uso.
- **Local de la petición:** cabecera opcional `X-Branch-Id`; si no se envía se usa el local
  por defecto del usuario. Un local no asignado responde `403`.
- **Permisos:** `PermissionsGuard` global compara `@RequirePermissions(...)` con los permisos
  efectivos del rol. La caché en memoria por `roleId` se invalida al crear, editar o eliminar
  roles; el rol de sistema (`isSystem`) siempre tiene todas las hojas. La caché es local a
  cada proceso: el diseño asume una sola instancia de la API (con varias instancias, la
  invalidación no cruza procesos y el TTL de 60 s acota el desfase; requeriría Redis o similar).
- **Anti escalada y auditoría transaccional:** un actor solo puede asignar roles con permisos
  que él posee (y solo el rol de sistema gestiona administradores). Los cambios de roles,
  usuarios y turnos escriben su `ActivityLog` dentro de la misma transacción que el cambio,
  igual que asistencia; el último administrador activo se protege con un lock en transacción.
- **Sesiones:** `logout` (con o sin refresh token), cambio de contraseña y desactivación
  actualizan `User.tokensValidAfter` e invalidan de inmediato los access tokens emitidos antes;
  el reuso de un refresh token revocado solo revoca su cadena descendiente, no las sesiones
  nuevas e independientes del mismo usuario.
- **Límite de QR:** 5 códigos QR incorrectos en 10 minutos bloquean la marcación QR del
  usuario 5 minutos (contador en memoria por instancia, responde `429`).
- **Tiempo real:** `RealtimeGateway` autentica sockets del personal (access JWT, `tokensValidAfter`,
  usuario activo) e invitados (JWT de sesión de mesa abierta); emite `permissions.updated` a
  `staff:all` o al `user:{id}` afectado, los eventos de pedidos/mesas a la sala del personal del
  local y a la sesión de mesa, y `notification` solo a los destinatarios calculados. Ver ADR-010.
- **Idempotencia:** toda acción de escritura del personal y de invitados autenticados
  (`POST`/`PATCH`/`DELETE`) exige `Idempotency-Key` (8–128 caracteres). La primera solicitud guarda
  estado y cuerpo; un reintento con la misma clave y misma solicitud devuelve la misma respuesta
  sin reejecutar; misma clave con otra solicitud responde `409`. Hay claves por usuario
  (`userId, key`) y por invitado (`guestId, key`); el hash incluye `branchId`. Las claves vencen a
  las 24 h y una clave que quedó en proceso nunca se borra ni se reejecuta (responde `409`).
- **Validación:** Zod con `ZodValidationPipe` usando los esquemas de `@vintia/shared`. Un
  cuerpo/query inválido responde `400` con `details: [{ path, message }]`.
- **Asistencia:** `workDate` es el día de negocio en la zona horaria del local
  (`America/Lima`). Métodos: `APP` y `QR` (código rotativo de 6 dígitos derivado con HMAC
  de `ATTENDANCE_QR_SECRET`, mostrado por `GET /api/asistencia/qr` y validado contra la
  franja actual y la anterior) solo para el propio usuario y si el método está en
  `LocalSettings.activeClockMethods`; `MANUAL` requiere `asistencia.corregir`, `userId` y
  motivo. `AUTO` solo lo asigna el cierre automático. Al iniciar turno, descansar, volver o
  salir se emite `attendance.duty.changed` (lo consumirá notificaciones en la Fase 6).
  El cron de cada minuto cierra a la hora de fin programada las asistencias abiertas cuyo
  turno ya venció más `autoCloseToleranceMinutes` y las deja en `PENDING_REVIEW` con
  `outMethod = AUTO`. Las asistencias sin turno programado (`shiftId = null`) se cierran de
  respaldo al final del día de negocio del local + `autoCloseToleranceMinutes` con el mismo
  estado `PENDING_REVIEW` y auditoría `shiftId: null`. PIN personal y geolocalización quedan
  fuera del MVP porque no existen columnas para ellos en el esquema aprobado (ADR-018).
- **Sesiones y login:** 5 fallos consecutivos bloquean la cuenta 15 minutos. El conteo y el
  bloqueo son atómicos (fila del usuario bloqueada en transacción), y un login exitoso relee
  el bloqueo dentro de su propia transacción. `refreshToken` rota en cada uso; presentar un
  token ya rotado revoca solo su cadena descendiente.
- **Historial:** las operaciones de asistencia (entrada, salida, descansos, corrección y
  cierre automático), login/logout, roles, usuarios y turnos escriben `ActivityLog` en la misma
  transacción que el cambio. `ActivityLog` es solo de inserción y su consulta/exportación llega
  con el módulo de Historial.
- **Exportación CSV:** neutraliza celdas que empiezan con `=`, `+`, `-`, `@` (inyección de
  fórmulas) y devuelve la cabecera `X-Export-Truncated: true` si superó 5000 filas.
- **Límite general:** 120 peticiones por minuto y por IP (además de los límites propios de
  login y refresh). Cabeceras de seguridad con `helmet` y CORS restringido a `CORS_ORIGINS`.
  Si la API está detrás de un proxy inverso, configura `TRUST_PROXY` con la cantidad de saltos
  de confianza (p. ej. `1` para nginx/Caddy) para que el rate limit y la auditoría usen la IP
  real de `X-Forwarded-For`; vacío/`false`/`0` lo desactiva por defecto y `true` o valores
  arbitrarios se rechazan al arrancar (evita confiar en saltos no verificados). La auditoría toma
  la IP de `request.ip` (Express aplica `trust proxy`); nunca lee `X-Forwarded-For` en crudo.
  `deviceInfo` guarda el `User-Agent` declarado por el cliente con fines informativos.

## Convenciones de negocio implementadas en la Fase 4

- **Importes y cantidades:** los cálculos se hacen en base de datos/servidor con `Decimal`; la
  API los devuelve como texto: dinero y precios con 2 decimales (`"118.00"`), tasas con 2
  (`"18.00"`) y cantidades de stock con 3 (`"10.000"`). Entradas aceptan números con hasta 2
  decimales (dinero) o 3 (stock).
- **Catálogo e inventario:** categorías, marcas, proveedores y áreas desactivan con `DELETE`
  (no se borran) y su nombre es único sin distinguir mayúsculas/minúsculas. Productos: `POST` acepta
  `minStock`, `initialStock` e `initialStockReason` para el local de la petición; `PATCH` acepta
  `minStock` y `priceChangeReason`. Cambios de `salePrice` o `cost` se registran en
  `ProductPriceHistory` (anterior/nuevo); el stock se actualiza siempre junto a un
  `InventoryMovement` inmutable (`COMPRA`, `AJUSTE`, `MERMA`, `VENTA`, `REVERSA`). `GET /api/stock`
  y `GET /api/stock/alertas` calculan `lowStock = quantity <= minStock`; `GET /api/ajustes-stock`
  lista ajustes y mermas. Cada producto nuevo crea su `StockLevel` en el local.
- **Compras:** al registrarse suman stock por local y crean movimientos `COMPRA`; anular exige
  motivo, revierte con movimientos `REVERSA` y falla con `409` si el stock ya no alcanza.
- **Caja:** abrir exige asistencia abierta del usuario en el local y que no exista otra caja
  abierta (lock por local). Ingresos/egresos exigen monto, concepto y motivo y solo se aceptan
  con caja abierta. El **efectivo esperado** del cierre es
  `inicial + ingresos manuales + cobros EFECTIVO − egresos`; los cobros con `TARJETA`, `YAPE_PLIN`
  u `OTRO` no alteran el efectivo físico y se informan por separado en `totals.byPaymentMethod`.
  El cierre guarda `expectedAmount` (efectivo esperado), `countedAmount` y
  `difference = countedAmount − expectedAmount` (positiva = sobrante, negativa = faltante), y
  audita `income` (todos los ingresos), `manualIncome`, `cashIncome` y `byPaymentMethod`. Con la
  caja cerrada no se registran movimientos, pedidos, aceptaciones de pedidos ni cobros (`409`).
  `GET /api/caja/actual` devuelve `{ open, register, movements }` con totales
  `{ income, expense, expectedNow, manualIncome, cashIncome, byPaymentMethod }`;
  `GET /api/caja/movimientos` pagina el historial por local.
- **Mesas, QR y sesiones:** el `qrToken` solo se expone en `GET /api/mesas/:id/qr` y al
  regenerarlo (`mesas.qr.generar`); `qrUrl` usa `PUBLIC_APP_URL` + `/m/{qrToken}`. Abrir una mesa
  crea la sesión con PIN de 4 dígitos libre en el local y la primera cuenta (`Cuenta general` en
  `SHARED`, `Cuenta 1` en `SPLIT`); la mesa pasa a `OCUPADA`. El modo de cuenta puede cambiarse
  mientras no haya cuentas pagadas (y a `SHARED` solo si hay una cuenta abierta). Al cerrar la
  mesa se rechaza con `409` si alguna cuenta abierta conserva consumos; las cuentas abiertas sin
  consumos se anulan automáticamente y la mesa vuelve a `LIBRE`. Las mesas con sesión abierta no
  se pueden desactivar.
- **Pedidos (personal):** `POST /api/sesiones/:id/pedidos` recibe `{ checkId?, items: [{ productId,
  quantity, notes? }] }`; si hay varias cuentas abiertas exige `checkId`. Exige sesión abierta,
  caja abierta (bloquea la fila de la caja para serializarse con el cierre), productos activos y
  stock disponible; el disponible es `StockLevel.quantity` − reserva blanda de pedidos
  `POR_CONFIRMAR`/`PENDIENTE` del local (locks de stock en orden ascendente, ADR-019).
  Los pedidos activos que superan `LocalSettings.pendingOrderTtlMinutes` (por local, 0 desactiva)
  se anulan automáticamente con motivo y liberan su reserva. Copia `unitPrice`, `taxRate`, `priceIncludesIgv` y el desglose
  `taxableBase`/`igvAmount`/`lineTotal` del producto (si el precio incluye IGV:
  `total = precio × cantidad`, `base = total / (1 + tasa)`, `IGV = total − base`).
  Los ítems nacen `PENDIENTE`; **aceptar** es atómico (`UPDATE ... WHERE status = 'PENDIENTE'`),
  exige caja abierta (lock de la caja), descuenta stock con lock y crea el movimiento `VENTA`; si
  falta stock o la caja está cerrada responde `409` y el ítem sigue pendiente sin descontar stock. **Liberar** solo aplica a `ACEPTADO`, devuelve el pedido a `PENDIENTE` y revierte
  el stock con `REVERSA`. **Preparar** (`ACEPTADO → EN_PREPARACION`), **Listo**
  (`EN_PREPARACION → LISTO`, opcional) y **Entregar** (`ACEPTADO`/`EN_PREPARACION`/`LISTO →
  ENTREGADO`) usan actualizaciones condicionales; un ítem entregado no se entrega dos veces.
  **Revertir entrega** exige motivo y vuelve al estado previo (`LISTO`, `EN_PREPARACION` o
  `ACEPTADO` según sus marcas). **Anular** exige motivo, no aplica a `ENTREGADO`, revierte stock
  con `REVERSA` si ya se descontó, recalcula el total y rechaza con `409` si el nuevo total queda
  por debajo de lo ya pagado (aplica igual a cuentas con pagos parciales; ADR-020).
- **Cuentas y cobro:** `dividir` crea una nueva cuenta abierta en la misma sesión; `mover-items`
  mueve ítems no anulados entre cuentas abiertas de la misma sesión, recalcula ambos totales y
  rechaza con `409` si el total de la cuenta de origen quedaría por debajo de lo ya pagado
  (ADR-020). Se pueden agregar pedidos a cuentas con pagos parciales. `cobrar` recibe `{ method, amount?, reference? }`: sin `amount` cobra
  todo el saldo y con `amount` permite pagos parciales (rechaza sobrepago con `400`). Solo se
  cobra cuando todos los ítems están entregados o anulados; el pago crea `Payment` y
  `CashMovement` `INGRESO` en la caja abierta dentro de la misma transacción, y al llegar a saldo
  cero la cuenta pasa a `PAGADA` (si no quedan cuentas abiertas la mesa pasa a `POR_COBRAR`).
- **Idempotencia:** todas las escrituras (`POST`, `PATCH`, `DELETE`) de inventario, caja, mesas,
  sesiones, cuentas y pedidos exigen `Idempotency-Key`, igual que usuarios, roles, turnos y
  asistencia. Las acciones que devuelven un recurso actualizado responden `200`; las creaciones
  (`POST` de catálogo, productos, compras, apertura de caja, movimientos de caja, mesas,
  apertura de sesión, división de cuenta, registro de pedidos) responden `201`.
- **Eventos de dominio (posteriores al commit):** `order.item.created`, `order.item.accepted`,
  `order.item.released`, `order.item.reassigned`, `order.item.preparing`, `order.item.ready`,
  `order.item.delivered`, `order.item.delivery_reverted`, `order.item.cancelled`,
  `table.session.opened`, `table.session.closed` y `check.paid`. Los consumirán las
  notificaciones/tiempo real (Fase 6) y el módulo de facturación futura.
- **Auditoría e inmutabilidad en BD:** `ActivityLog`, `InventoryMovement`, `CashMovement` y
  `Payment` tienen triggers `BEFORE UPDATE OR DELETE` (migraciones
  `20261221000004_db_immutability` y `20261221000005_payment_immutable`, ADR-017) que rechazan
  cualquier modificación o borrado. Todas las operaciones de la Fase 4 escriben en `ActivityLog` dentro de la misma
  transacción (`area.*`, `work_area.*`, `category.*`, `brand.*`, `supplier.*`, `product.*`, `purchase.created`,
  `purchase.annulled`, `stock.adjusted`, `cash.register.opened`, `cash.register.closed`,
  `cash.movement.created`, `table.created`, `table.updated`, `table.deactivated`,
  `table.qr.regenerated`, `table.session.opened`, `table.session.mode_changed`,
  `table.session.closed`, `check.split`, `check.items_moved`, `check.payment`, `check.paid`,
  `order.item.*`).
- **Fuera de la Fase 4:** no hubo cambios en `schema.prisma` ni migraciones nuevas; la
  confirmación de pedidos QR (`mesas.pedidos.confirmar`) y los pedidos de invitados llegan con la
  app del cliente (Fase 7).

## Convenciones del Hito 2 (Fases 6 y 7, implementadas)

- **Pedidos QR y confirmación (C-04):** los pedidos del personal nacen `PENDIENTE` con
  `confirmedById/At`; los pedidos de invitados nacen `POR_CONFIRMAR` si
  `LocalSettings.requireOrderConfirmation=true` (no notifican ni se pueden aceptar) y
  `POST /api/pedidos/:id/confirmar` (`mesas.pedidos.confirmar`, idempotente) los pasa a
  `PENDIENTE` de forma atómica y recién entonces emite `order.item.created`. Si la configuración
  es `false`, el pedido nace `PENDIENTE` con `confirmedAt` automático.
- **Cancelación de invitado:** permitida solo en `POR_CONFIRMAR`/`PENDIENTE` dentro de
  `customerCancelWindowMinutes` (por defecto 2; `0` desactiva). Guarda `cancelReason =
  "Cancelado por el cliente"` y auditoría `actorType=GUEST`; tras aceptar, solo anula el personal.
- **Cuenta del invitado:** `SHARED` usa la cuenta general abierta; `SPLIT` crea una cuenta por
  invitado (`Check.guestId`, etiqueta = alias) al unirse/pedir. El cliente nunca envía precios ni
  totales; se copian del producto en el servidor con el mismo snapshot fiscal.
- **Notificaciones y escalamiento:** destinatarios = personal con asistencia abierta, sin
  descanso, activo, permiso `notificaciones.pedidos.recibir`, área de trabajo efectiva
  (`shift.workArea.name ?? user.workArea.name`) cuyo nombre coincida con el área de preparación
  del producto y mesero asignado si existe; fallback a responsables de turno con
  `mesas.pedidos.aceptar`. WebSocket (bandeja/contador/sonido)
  + Web Push VAPID si hay claves. `NotificationsScheduler` escala una vez los pedidos `PENDIENTE`
  que superan `pendingEscalationMinutes` (`OrderItem.escalatedAt`). Ver ADR-010, ADR-024 y ADR-025.
- **Rate limiting público:** throttle global 120/min por IP; ingreso por QR/PIN 20/min por IP y
  bloqueo de 5 fallos por dispositivo+QR durante 10 min (memoria, una instancia).
- **Migraciones del Hito 2:** `20261221000000_hito2_qr_notificaciones` (`POR_CONFIRMAR`,
  `confirmedById/At`, `IdempotencyKey.guestId` y `userId` nullable) y
  `20261221000001_order_escalation` (`OrderItem.escalatedAt`).

## Áreas de preparación y áreas de trabajo (implementado 2026-12-22)

- **Dos catálogos independientes:** `Area` es el **área de preparación** de productos (Barra,
  Cocina, Parrilla, Postres…; `name` único, `color` hexadecimal, `isActive`); `WorkArea` es el
  **área de trabajo** del personal (Salón, Barra, Cocina, Caja…; `name` único, `isActive`).
- La migración `20261222000000_dynamic_areas` crea `Area`, siembra Barra/Cocina y migra
  `Product.areaId` (obligatorio) desde el enum `PreparationArea`. La migración
  `20261222000001_work_areas` crea `WorkArea`, siembra Salón/Barra/Cocina/Caja, agrega
  `User.workAreaId` y `WorkShift.workAreaId` (opcionales), migra las coincidencias por nombre
  (Barra/Cocina) y elimina `User.areaId`/`WorkShift.areaId`.
- `GET /api/areas` responde `{ id, name, color, isActive, productCount, createdAt, updatedAt }`;
  `GET /api/areas-trabajo` responde `{ id, name, isActive, userCount, shiftCount, createdAt,
  updatedAt }`. Ambos aceptan `isActive`/`search`. Las escrituras usan
  `inventario.areas.gestionar` / `usuarios.areas_trabajo.gestionar`, `@Idempotent()` y auditoría
  `area.*` / `work_area.*` (`PATCH` permite reactivar con `isActive: true`).
- Un área inactiva no se puede asignar en productos nuevos, usuarios ni turnos, pero los registros
  existentes la conservan y siguen operando. Productos responden `area: { id, name, color }` y
  `areaId`; usuarios, turnos, asistencia y `/auth/me` exponen `workArea: { id, name }` (o `null`) y
  aceptan `workAreaId`. La carta pública y la app del cliente siguen usando el área de preparación.
- Los eventos de pedido llevan `area` (preparación) y las salas WebSocket son
  `branch:{branchId}:area:{areaId}`; el personal entra a las salas cuyo nombre de área de
  preparación coincide con su área de trabajo. La resolución de destinatarios compara nombres
  (`normalize`: sin distinguir mayúsculas/minúsculas) entre `workArea` efectiva del empleado/turno
  y `Area.name` del producto. Ver ADR-024 y ADR-025.

## Convenciones de la Fase 8 (backend, implementado 2026-12-21)

- **Dashboard (`GET /api/dashboard/*`):** requiere `dashboard.estadisticas.ver`; los cálculos se
  hacen con agregaciones SQL parametrizadas y siempre por `actor.branchId`. `from`/`to` son días
  de negocio del local (por defecto últimos 7 días; rango máximo 366 días). Definiciones:
  venta = `OrderItem.lineTotal` de ítems `ENTREGADO` por `deliveredAt`; ticket promedio = ventas /
  `checkId` distintos; compra = `Purchase.total` `RECIBIDA` por `receivedAt`; caja =
  `CashMovement` y `Payment` por `createdAt`; stock bajo = `quantity <= minStock` de productos
  activos; tiempos = promedios en segundos `acceptedAt - createdAt`, `deliveredAt - createdAt` y
  `deliveredAt - acceptedAt`. La respuesta `resumen` incluye `salesTotal`, `deliveredItems`,
  `tickets`, `averageTicket`, `cancelledCount`, `cancelledTotal`, `cashIncome`, `cashExpense`,
  `lowStockCount`, `openTables`, `averageAcceptSeconds`, `averageServiceSeconds`.
- **Historial (`GET /api/historial*`):** solo lectura de `ActivityLog`, filtrado por local y por
  rango (por defecto últimos 30 días). `id` viaja como string (BigInt) y `occurredAt` como ISO;
  `metadata` es JSON sin transformar. `GET /historial/mio` fuerza `actorId` del usuario.
  `GET /historial/exportar` reutiliza `common/csv.ts` (BOM, neutralización de fórmulas, 5000
  filas máx. y `X-Export-Truncated`); si el actor no tiene `historial.ver` o envía `scope=mine`
  (pantalla `/historial/mio`), exporta solo lo suyo.
- **Migraciones:** ninguna en esta fase; ver ADR-012 para definiciones y posible plan de índices
  futuro.

## Convenciones de configuración local (C-12, implementado 2026-12-21)

- `GET /api/configuracion/local` y `PATCH /api/configuracion/local` requieren
  `configuracion.local.editar`; `PATCH` es idempotente. Campos editables: `businessName`,
  `tradeName`, `taxId`, `fiscalAddress`, `logoUrl`, `primaryColor` (`#RRGGBB`), `taxRate`
  (texto con 2 decimales en respuesta), `requireOrderConfirmation`,
  `customerCancelWindowMinutes` (0–60), `blockQrOrdersWithoutStaff`,
  `pendingEscalationMinutes` (0-1440), `pendingOrderTtlMinutes` (0-1440, 0 desactiva el
  vencimiento de pedidos activos), `autoCloseToleranceMinutes` (0-240),
  `attendanceQrRotationSeconds` (5–300), `activeClockMethods` (`APP`/`QR`/`MANUAL`, al menos uno)
  y `autoGuidesEnabled`. `currency` y `geofenceRadiusMeters` no se editan.
- `POST /api/configuracion/local/logo` (idempotente) sube el logo del local como `dataUrl`
  PNG/JPEG/WebP (máx. 2 MB, valida firma), lo guarda en `apps/api/storage/branding/` y lo expone
  en `GET /api/uploads/branding/:filename`. Al reemplazarlo o quitarlo (`logoUrl: null`) se borra
  el archivo anterior.
- Cada cambio guarda `config.local.updated` en `ActivityLog` con `changes` antes/después.
- `GET /api/auth/me` expone `settings: { brandName, logoUrl, primaryColor, taxRate,
  activeClockMethods, autoGuidesEnabled }` del local de la petición para que el panel muestre la
  marca, precargue IGV y métodos de marcación y arme la tarjeta imprimible del QR sin exigir el
  permiso de configuración.
- **Carta directa por QR:** `GET /api/publico/mesas/:qrToken/carta` permite al cliente ver la
  carta con la marca del local; al enviar el primer pedido solo se piden alias y declaración de
  edad (`POST /api/publico/mesas/:qrToken/unirse`, `pin` opcional). El QR SVG por mesa se obtiene
  en `GET /api/mesas/:id/qr/imagen`. Ver ADR-014 y ADR-015.
- Al crear un producto, `taxRate` es opcional en el cuerpo: si se omite se usa
  `LocalSettings.taxRate` del local (respaldo 18). Ver ADR-013.
- **Cierre de caja (ADR-021):** `POST /api/caja/cierre` responde `409` si el local tiene mesas o
  sesiones abiertas (`TableSession.closedAt = null`); primero deben cerrarse las mesas.
- **Exportación Dashboard:** `GET /api/dashboard/exportar/excel?from&to` exige
  `dashboard.estadisticas.ver`, responde `.xlsx` (`Content-Type` OpenXML) con las hojas Resumen,
  Ventas por día, Top productos, Compras, Caja, Caja por día, Stock bajo y Tiempos. El PDF del
  Dashboard se genera desde el panel con `window.print()` y estilos `@media print`.
- **Guías del panel (Módulo 12, ADR-022):** `GET /api/guias/progreso` y
  `PUT /api/guias/progreso` (`{ guideId, version, status }`, idempotente) leen y guardan solo el
  progreso `UserGuideProgress` del usuario autenticado. Solo exigen JWT del personal
  (excepción EX-02); las guías visibles se filtran en el frontend por los permisos de las rutas.
