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

> Los endpoints de asistencia, turnos, usuarios, roles y autenticación ya están implementados
> (Fase 3). Los del resto de módulos son el contrato previsto para fases posteriores. Si alguno
> cambia al implementarlo, se actualiza este documento; `apps/api/prisma/seed.ts` no requiere
> cambios mientras las claves hoja se mantengan.

## Rutas del panel (planificadas para la Fase 5)

| Ruta | Pantalla | Permiso de la ruta (`.ver` / vista) |
|---|---|---|
| `/dashboard` | Dashboard | `dashboard.estadisticas.ver` |
| `/inventario/productos` | Productos | `inventario.productos.ver` |
| `/inventario/categorias` | Categorías | `inventario.categorias.ver` |
| `/inventario/marcas` | Marcas | `inventario.marcas.ver` |
| `/inventario/proveedores` | Proveedores | `inventario.proveedores.ver` |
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
| `dashboard.estadisticas.ver` | Ruta `/dashboard` y todos sus gráficos y filtros | `GET /api/dashboard/resumen`, `/ventas`, `/productos-top`, `/compras`, `/caja`, `/stock-bajo`, `/tiempos` |

### Inventario

| Permiso | Dónde se usa en el frontend | Endpoints protegidos |
|---|---|---|
| `inventario.productos.ver` | Ruta `/inventario/productos` | `GET /api/productos`, `GET /api/productos/:id` |
| `inventario.productos.crear` | Botón «Nuevo producto» en `/inventario/productos` | `POST /api/productos` |
| `inventario.productos.editar` | Botón «Editar» en `/inventario/productos` | `PATCH /api/productos/:id` |
| `inventario.productos.eliminar` | Botón «Eliminar/desactivar» en `/inventario/productos` | `DELETE /api/productos/:id` |
| `inventario.categorias.ver` | Ruta `/inventario/categorias` | `GET /api/categorias` |
| `inventario.categorias.gestionar` | Crear/editar/desactivar en `/inventario/categorias` | `POST /api/categorias`, `PATCH /api/categorias/:id`, `DELETE /api/categorias/:id` |
| `inventario.marcas.ver` | Ruta `/inventario/marcas` y selector de marca en productos | `GET /api/marcas` |
| `inventario.marcas.gestionar` | Crear/editar/desactivar en `/inventario/marcas` | `POST /api/marcas`, `PATCH /api/marcas/:id`, `DELETE /api/marcas/:id` |
| `inventario.proveedores.ver` | Ruta `/inventario/proveedores` | `GET /api/proveedores` |
| `inventario.proveedores.gestionar` | Crear/editar/desactivar en `/inventario/proveedores` | `POST /api/proveedores`, `PATCH /api/proveedores/:id`, `DELETE /api/proveedores/:id` |
| `inventario.compras.ver` | Ruta `/inventario/compras` | `GET /api/compras`, `GET /api/compras/:id` |
| `inventario.compras.crear` | Botón «Registrar compra» en `/inventario/compras` | `POST /api/compras` |
| `inventario.compras.anular` | Botón «Anular» en `/inventario/compras` | `POST /api/compras/:id/anular` |
| `inventario.stock.ver` | Ruta `/inventario/stock` y alertas de stock mínimo | `GET /api/stock`, `GET /api/stock/alertas` |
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
| `mesas.sesiones.abrir` | Botón «Abrir mesa» en `/mesas` | `POST /api/mesas/:id/sesiones` |
| `mesas.sesiones.cerrar` | Botón «Cerrar mesa» en `/mesas/:mesaId` | `POST /api/sesiones/:id/cerrar` |
| `mesas.qr.generar` | Botón «Generar/regenerar QR» en `/mesas` | `GET /api/mesas/:id/qr`, `POST /api/mesas/:id/qr/regenerar` |
| `mesas.pedidos.registrar` | Carrito de pedido del personal en `/mesas/:mesaId` | `POST /api/sesiones/:id/pedidos` |
| `mesas.pedidos.confirmar` | Aceptar pedidos QR que requieren confirmación, en `/pedidos` | `POST /api/pedidos/:id/confirmar` |
| `mesas.pedidos.aceptar` | Ruta `/pedidos` y botón «Aceptar» | `POST /api/pedidos/:id/aceptar` |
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
| `notificaciones.pedidos.recibir` | Bandeja `/pedidos`, sonido y contador de pendientes para el personal de turno | No protege un endpoint: es criterio de destinatario en `NotificationService` (asistencia abierta, sin descanso, área del producto y este permiso) |

### Asistencia y turnos

| Permiso | Dónde se usa en el frontend | Endpoints protegidos |
|---|---|---|
| `asistencia.marcar` | Botones «Iniciar turno», «Salir a descanso», «Volver» y «Terminar turno» en `/asistencia/mi` | `POST /api/asistencia/entrada`, `/descanso/iniciar`, `/descanso/terminar`, `/salida` (idempotentes; cuerpo opcional, método `APP` por defecto) |
| `asistencia.ver_propia` | Ruta `/asistencia/mi` e historial propio | `GET /api/asistencia/mia` |
| `asistencia.ver_todos` | Ruta `/asistencia` (en vivo, reporte y pendientes de revisión) y pantalla del local del QR | `GET /api/asistencia`, `GET /api/asistencia/en-turno`, `GET /api/asistencia/reporte`, `GET /api/asistencia/qr` |
| `asistencia.corregir` | Acción «Corregir» (con motivo) en `/asistencia` y marcación manual por un supervisor | `PATCH /api/asistencia/:id/corregir`; `POST /api/asistencia/{entrada,salida}` con `method: "MANUAL"` + `userId` + `note` |
| `asistencia.exportar` | Botón «Exportar» en `/asistencia` | `GET /api/asistencia/exportar` (CSV UTF-8 con BOM) |
| `turnos.gestionar` | Ruta `/turnos` (calendario semanal) | `GET /api/turnos`, `GET /api/turnos/:id`, `POST /api/turnos`, `PATCH /api/turnos/:id`, `DELETE /api/turnos/:id` |

### Historial

| Permiso | Dónde se usa en el frontend | Endpoints protegidos |
|---|---|---|
| `historial.ver` | Ruta `/historial` (filtros y línea de tiempo de cualquier mesa/caja/usuario) | `GET /api/historial` |
| `historial.ver_propio` | Ruta `/historial/mio` | `GET /api/historial/mio` |
| `historial.exportar` | Botón «Exportar» en `/historial` y `/historial/mio` | `GET /api/historial/exportar` |

### Usuarios, roles y configuración

| Permiso | Dónde se usa en el frontend | Endpoints protegidos |
|---|---|---|
| `usuarios.ver` | Ruta `/usuarios` | `GET /api/usuarios`, `GET /api/usuarios/:id` |
| `usuarios.crear` | Botón «Nuevo usuario» en `/usuarios` | `POST /api/usuarios` |
| `usuarios.editar` | Botón «Editar» en `/usuarios` | `PATCH /api/usuarios/:id` |
| `usuarios.desactivar` | Acción «Desactivar» en `/usuarios` | `PATCH /api/usuarios/:id/desactivar` |
| `roles.ver` | Ruta `/roles` y árbol de permisos | `GET /api/roles`, `GET /api/permisos` |
| `roles.crear` | Botón «Nuevo rol» en `/roles` | `POST /api/roles` |
| `roles.editar` | Edición del rol y su árbol en `/roles` | `PATCH /api/roles/:id` |
| `roles.eliminar` | Acción «Eliminar» en `/roles` | `DELETE /api/roles/:id` |
| `configuracion.local.editar` | Ruta `/configuracion` | `GET /api/configuracion/local`, `PATCH /api/configuracion/local` |

### Endpoints sin permiso específico (autenticados)

- `GET /api/health` — público.
- `POST /api/auth/login` (10 intentos/min por IP; 5 fallos bloquean la cuenta 15 min),
  `POST /api/auth/refresh` (30/min; rota el refresh token y detecta reutilización) — públicos.
- `POST /api/auth/logout`, `GET /api/auth/me` — requieren JWT del personal.
- `GET/PUT /api/guias/progreso` — cada usuario gestiona su propio avance de guías (fases posteriores).
- `GET /api/notificaciones/estado` y suscripción Web Push — requieren JWT del personal (fases posteriores).

## Convenciones de la API implementadas en la Fase 3

- **Autenticación:** `Authorization: Bearer <accessToken>` (JWT de 15 min por defecto).
  `JwtAuthGuard` global verifica el token y recarga usuario y rol desde la base en cada
  petición: una desactivación o cambio de rol surte efecto inmediato. `refreshToken`
  (7 días por defecto) se guarda hasheado (SHA-256) en `RefreshToken` y rota en cada uso.
- **Local de la petición:** cabecera opcional `X-Branch-Id`; si no se envía se usa el local
  por defecto del usuario. Un local no asignado responde `403`.
- **Permisos:** `PermissionsGuard` global compara `@RequirePermissions(...)` con los permisos
  efectivos del rol. La caché en memoria por `roleId` se invalida al crear, editar o eliminar
  roles; el rol de sistema (`isSystem`) siempre tiene todas las hojas.
- **Tiempo real:** al editar/eliminar un rol o cambiar el rol de un usuario se emite
  `permissions.updated` por socket.io en el mismo servidor HTTP (`{ roleId?, userId?, reason, updatedAt }`).
  La autenticación de sockets y las salas por área llegan en la Fase 6.
- **Idempotencia:** toda acción de escritura del personal (`POST`, `PATCH`, `DELETE` de
  usuarios, roles, turnos, asistencia y correcciones) exige `Idempotency-Key` (8–128
  caracteres). La primera solicitud guarda estado y cuerpo de la respuesta; un reintento con
  la misma clave y misma solicitud devuelve exactamente esa respuesta sin reejecutar. La
  misma clave con otra solicitud responde `409`. Las claves vencen a las 24 h.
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
  `outMethod = AUTO`. PIN personal y geolocalización no se implementan porque no existen
  columnas para ellos en el esquema aprobado.
- **Historial:** las operaciones de asistencia (entrada, salida, descansos, corrección y
  cierre automático) escriben `ActivityLog` en la misma transacción; login, logout, roles,
  usuarios y turnos se registran mediante eventos de dominio. `ActivityLog` es solo de
  inserción y su consulta/exportación llega con el módulo de Historial.
- **Límite general:** 120 peticiones por minuto y por IP (además de los límites propios de
  login y refresh). Cabeceras de seguridad con `helmet` y CORS restringido a `CORS_ORIGINS`.
