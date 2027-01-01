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
| `/inventario/catalogo/unidades` | Catálogo · Unidades de medida | `inventario.unidades.ver` |
| `/inventario/compras` | Compras | `inventario.compras.ver` |
| `/inventario/stock` | Stock | `inventario.stock.ver` |
| `/inventario/ajustes` | Ajustes de stock | `inventario.ajustes.ver` |
| `/caja` | Caja | `caja.movimientos.ver` |
| `/mostrador` | Ventas de mostrador para llevar | `mostrador.vender` |
| `/fiados` | Deudas: clientes, deudas y abonos | `fiados.ver`, `fiados.clientes.ver` |
| `/comprobantes` | Facturación: ventas para SUNAT y comprobantes electrónicos | `facturacion.ver` |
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
| `/perfil` | Mi perfil | Autenticado (cualquier usuario) |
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
| `inventario.productos.editar` | Botón «Editar», foto y presentaciones del producto en `/inventario/productos` | `PATCH /api/productos/:id`, `POST /api/productos/:id/imagen`, `DELETE /api/productos/:id/imagen`, `POST /api/productos/:id/presentaciones`, `PATCH /api/productos/:id/presentaciones/:presentationId`, `DELETE /api/productos/:id/presentaciones/:presentationId` |
| `inventario.productos.eliminar` | Botón «Eliminar/desactivar» en `/inventario/productos` | `DELETE /api/productos/:id` |
| `inventario.categorias.ver` | Ruta `/inventario/catalogo/categorias` | `GET /api/categorias` |
| `inventario.categorias.gestionar` | Crear/editar/desactivar en `/inventario/catalogo/categorias` | `POST /api/categorias`, `PATCH /api/categorias/:id`, `DELETE /api/categorias/:id` |
| `inventario.marcas.ver` | Ruta `/inventario/catalogo/marcas` y selector de marca en productos | `GET /api/marcas` |
| `inventario.marcas.gestionar` | Crear/editar/desactivar en `/inventario/catalogo/marcas` | `POST /api/marcas`, `PATCH /api/marcas/:id`, `DELETE /api/marcas/:id` |
| `inventario.proveedores.ver` | Ruta `/inventario/catalogo/proveedores` | `GET /api/proveedores` |
| `inventario.proveedores.gestionar` | Crear/editar/desactivar en `/inventario/catalogo/proveedores` | `POST /api/proveedores`, `PATCH /api/proveedores/:id`, `DELETE /api/proveedores/:id` |
| `inventario.areas.ver` | Ruta `/inventario/catalogo/areas`, filtros de productos/stock y selector de área de preparación en productos | `GET /api/areas` (también permitido con `inventario.productos.ver` porque alimenta su selector) |
| `inventario.areas.gestionar` | Crear, editar, desactivar y reactivar áreas de preparación en `/inventario/catalogo/areas` | `POST /api/areas`, `PATCH /api/areas/:id`, `DELETE /api/areas/:id` |
| `inventario.unidades.ver` | Ruta `/inventario/catalogo/unidades` y selector de unidad en productos | `GET /api/unidades` (también permitido con `inventario.productos.ver` o `inventario.productos.editar` porque alimenta su selector) |
| `inventario.unidades.gestionar` | Crear, editar, desactivar y reactivar unidades en `/inventario/catalogo/unidades` | `POST /api/unidades`, `PATCH /api/unidades/:id`, `DELETE /api/unidades/:id` |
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
| `descuentos.aplicar` | Boton Descuento en la cuenta de la mesa (`/mesas/:id`) y en Mostrador | `POST /api/cuentas/:id/descuentos` (`POST /api/mostrador/ventas` acepta descuentos con `mostrador.vender` o `mesas.cuentas.cobrar`) |
| `mostrador.vender` | Ruta `/mostrador` (venta para llevar y ultimas ventas; botones Devolver/Anular segun `mostrador.anular`) | `POST /api/mostrador/ventas`, `GET /api/mostrador/ventas` (tambien permitido con `mesas.cuentas.cobrar`) |
| `mostrador.anular` | Botones ?Devolver? (parcial por producto/cantidad) y ?Anular? en las ventas de `/mostrador` y en el dialogo de venta registrada | `POST /api/mostrador/ventas/:id/devolver`, `POST /api/mostrador/ventas/:id/anular` (motivo obligatorio, devuelve stock, registra egreso en caja y `PaymentRefund` para conciliar por medio de pago) |
| `fiados.ver` | Pestana Deudas en `/fiados`, filtros y avisos de vencimiento | `GET /api/fiados` (`due=por_vencer\|vencida`); notificaciones `customer.debt.reminder` |
| `fiados.autorizar` | Boton Fiar y Fiar por comensal en cuentas de mesa, opcion Fiar en Mostrador, consulta DNI/RUC y selectores de clientes | `POST /api/cuentas/:id/fiar`, `POST /api/cuentas/:id/fiar-repartido`, `POST /api/mostrador/ventas` con `fiado`, `POST /api/clientes/consultar-documento`; `GET /api/clientes` (para el selector) |
| `fiados.cobrar` | Botones Registrar abono y Devolver productos en `/fiados` | `POST /api/fiados/:id/pagos`, `POST /api/fiados/:id/devoluciones`, `POST /api/clientes/consultar-documento`; `GET /api/clientes` (para el selector) |
| `fiados.clientes.ver` | Pestana Clientes en `/fiados` | `GET /api/clientes` |
| `fiados.clientes.gestionar` | Botones Nuevo cliente, Editar y Consultar DNI/RUC en `/fiados` | `POST /api/clientes`, `PATCH /api/clientes/:id`, `POST /api/clientes/consultar-documento` |
| `facturacion.ver` | Ruta `/comprobantes`: bandeja de ventas y comprobantes; descarga XML/PDF | `GET /api/comprobantes`, `GET /api/comprobantes/ventas`, `GET /api/comprobantes/:id`, `/xml`, `/pdf` |
| `facturacion.emitir` | Emitir boleta/factura desde cobro de mesa o Mostrador, emitir desde la bandeja, reintentar y descartar rechazados | campo `billing` en `POST /api/cuentas/:id/cobrar` y `POST /api/mostrador/ventas`, `POST /api/comprobantes/emitir`, `POST /api/comprobantes/:id/reintentar`, `POST /api/comprobantes/:id/descartar` |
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
| `mesas.pedidos.revertir_entrega` | Acción «Revertir entrega» (con motivo y cantidad opcional) en `/pedidos` y `/mesas/:mesaId` | `POST /api/pedidos/:id/revertir-entrega` |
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
| `configuracion.local.editar` | Ruta `/configuracion`, marca del local (logo, imagen del login y color) y lectura/edición de ajustes | `GET /api/configuracion/local`, `PATCH /api/configuracion/local` (idempotente), `POST /api/configuracion/local/logo` (idempotente), `POST /api/configuracion/local/login-image` (idempotente) |

### Endpoints sin permiso específico (autenticados)

- `GET /api/health` — público.
- `POST /api/auth/login` (10 intentos/min por IP; limite general 1200/min por IP; 5 fallos bloquean la cuenta 15 min),
  `POST /api/auth/refresh` (30/min; rota el refresh token y detecta reutilización) — públicos.
- `POST /api/auth/logout`, `GET /api/auth/me` — requieren JWT del personal.
- `PATCH /api/auth/me`, `POST/DELETE /api/auth/me/avatar` — cualquier usuario autenticado edita su
  propio perfil y foto (idempotentes; auditoría `user.updated`, `user.avatar_updated`,
  `user.avatar_removed`). `GET /api/uploads/avatars/:filename` es público con nombres aleatorios.
- `GET/PUT /api/guias/progreso` — cada usuario gestiona su propio avance de guías (fases posteriores).

### Endpoints públicos de la app del cliente (`/api/publico/*`, Hito 2)

No usan permisos del personal; están marcados `@Public()` (excepción `EX-01` de `CONSTRAINTS.md`)
y tienen rate limiting. Los que exponen sesión usan `GuestAuthGuard` con el JWT temporal de
sesión de mesa (`Authorization: Bearer <guestToken>`, `JWT_GUEST_SECRET`); cerrar la mesa invalida
esos tokens.

| Método y ruta | Auth | Descripción |
|---|---|---|
| `GET /api/publico/mesas/:qrToken` | Público | Datos mínimos de mesa/local (marca: nombre, logo, color) y si la sesión está abierta |
| `GET /api/publico/marca` | Público (limite general 1200/min IP) | Marca del local activo por defecto para el login: `name`, `logoUrl`, `primaryColor` y `loginImageUrl` (sin datos sensibles) |
| `GET /api/publico/mesas/:qrToken/carta` | Público (limite general 1200/min IP) | Carta directa sin PIN: marca del local, mesa, productos activos con stock > 0, indicadores de pedido y solicitud de apertura (`requestOpenEnabled`, `requestOpenMessage`, `openRequest` del `deviceId` consultado) |
| `POST /api/publico/mesas/:qrToken/solicitud-apertura` | Público (throttle 120/min IP) | Mesa libre + caja abierta: crea/actualiza la solicitud `PENDIENTE` del dispositivo con alias, 18+ e ítems (valida productos y stock disponible con reserva blanda), audita `table.open_requested` y avisa al personal |
| `POST /api/publico/mesas/:qrToken/unirse` | Público (throttle 120/min IP + 5 fallos PIN/10 min por dispositivo+QR si se envía `pin`) | Valida sesión abierta, alias, `deviceId` y declaración de edad; `pin` es opcional (el QR identifica la mesa; si llega se valida); crea `Guest`, cuenta propia si `SPLIT` y emite JWT de invitado |
| `GET /api/publico/carta` | Invitado | Productos activos con stock disponible (físico − reserva de pedidos activos) > 0 en el local, precio vigente, `orderingEnabled`/mensaje y `confirmationRequired` |
| `GET /api/publico/pedidos` | Invitado | Pedidos del invitado en la sesión, estado y `canCancel` según ventana |
| `POST /api/publico/pedidos` | Invitado + `@Idempotent()` | Crea pedido con ítems del invitado; nace `POR_CONFIRMAR` si `requireOrderConfirmation=true` o `PENDIENTE` si es `false`; valida caja abierta, stock disponible con reserva blanda y personal disponible |
| `POST /api/publico/pedidos/:id/cancelar` | Invitado + `@Idempotent()` | Cancela mientras esté `POR_CONFIRMAR`/`PENDIENTE` dentro de `customerCancelWindowMinutes` (motivo «Cancelado por el cliente») |
| `GET /api/publico/ruleta` | Invitado | Estado de la ruleta de la sesión: habilitada, disponible, segmentos de premios elegibles y resultado si ya giró |
| `POST /api/publico/ruleta/girar` | Invitado + `@Idempotent()` | Un giro por mesa/sesión: decide el premio en servidor, agrega el producto gratuito a la cuenta si gana y encola `roulette.spun` (solo notifica al personal si hay premio) |
| `GET /api/uploads/branding/:filename` | Público | Sirve el logo del local (PNG/JPG/WebP/GIF, caché inmutable); solo nombres válidos del directorio de logos |
| `GET /api/uploads/products/:filename` | Público | Sirve la foto de un producto (PNG/JPG/WebP/GIF, caché inmutable); solo nombres válidos del directorio de productos |
| `GET /api/uploads/avatars/:filename` | Público | Sirve la foto de perfil de un usuario (PNG/JPG/WebP/GIF, caché inmutable); solo nombres válidos del directorio de perfiles |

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
  efectivos del rol. La cache en memoria por `roleId` se invalida al crear, editar o eliminar
  roles y se comparte entre instancias cuando `REDIS_URL` esta configurado (pub/sub
  `vintia:permissions:invalidate`); el rol de sistema (`isSystem`) siempre tiene todas las hojas.
  Sin Redis la cache queda local con TTL de 60 s como red de seguridad.
- **Anti escalada y auditoría transaccional:** un actor solo puede asignar roles con permisos
  que él posee (y solo el rol de sistema gestiona administradores). Los cambios de roles,
  usuarios y turnos escriben su `ActivityLog` dentro de la misma transacción que el cambio,
  igual que asistencia; el último administrador activo se protege con un lock en transacción.
- **Sesiones:** `logout` (con o sin refresh token), cambio de contraseña y desactivación
  actualizan `User.tokensValidAfter` e invalidan de inmediato los access tokens emitidos antes;
  el reuso de un refresh token revocado solo revoca su cadena descendiente, no las sesiones
  nuevas e independientes del mismo usuario.
- **Limite de QR:** 5 codigos QR incorrectos en 10 minutos bloquean la marcacion QR del
  usuario 5 minutos (responde `429`). Con `REDIS_URL` el contador y el bloqueo se comparten
  entre instancias; sin Redis se usan en memoria por instancia.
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
  Si el `documentNumber` normalizado (sin distinguir mayúsculas ni espacios alrededor del guion)
  ya existe en una compra `RECIBIDA` del mismo local y proveedor, `POST /api/compras` acumula
  los productos en esa compra: suma cantidades/costo si coincide producto, presentación y
  costo unitario, o agrega una línea nueva; recalcula el total, audita `purchase.updated` y
  registra un movimiento `COMPRA` por lo agregado. Un documento anulado no se reutiliza.
- **Caja:** abrir exige asistencia abierta del usuario en el local y que no exista otra caja
  abierta (lock por local). Ingresos/egresos exigen monto, concepto y motivo y solo se aceptan
  con caja abierta. El **efectivo esperado** del cierre es
  `inicial + ingresos manuales + cobros EFECTIVO − egresos`; los cobros con `TARJETA`, `YAPE_PLIN`
  u `OTRO` no alteran el efectivo físico y se informan por separado en `totals.byPaymentMethod`.
  El cierre guarda `expectedAmount` (efectivo esperado), `countedAmount` y
  `difference = countedAmount − expectedAmount` (positiva = sobrante, negativa = faltante), y
  audita `income` (todos los ingresos), `manualIncome`, `cashIncome`, `byPaymentMethod` e
  `incomeByMethod` (ingresos brutos por medio; los manuales cuentan como `EFECTIVO`, suma igual a
  `income`). Con la caja cerrada no se registran movimientos, pedidos, aceptaciones de pedidos ni
  cobros (`409`). `GET /api/caja/actual` devuelve `{ open, register, movements }` con totales
  `{ income, expense, expectedNow, manualIncome, cashIncome, byPaymentMethod, incomeByMethod }`;
  `GET /api/caja/movimientos` pagina el historial por local;
  `GET /api/caja/movimientos/:id/detalle` devuelve el movimiento y su venta asociada
  (`sale.kind` `MESA`, `MOSTRADOR` o `FIADO`, productos agrupados, total de venta e importe pagado
  en esa operación) o `sale: null` si es un movimiento manual; exige `caja.movimientos.ver` y
  respeta el local del usuario (`404` si no existe en su local).
- **Mesas, QR y sesiones:** el `qrToken` solo se expone en `GET /api/mesas/:id/qr` y al
  regenerarlo (`mesas.qr.generar`); `qrUrl` usa `PUBLIC_APP_URL` + `/m/{qrToken}`. Abrir una mesa
  crea la sesión con PIN de 4 dígitos libre en el local y la primera cuenta (`Cuenta general` en
  `SHARED`, `Cuenta 1` en `SPLIT`); la mesa pasa a `OCUPADA`. El modo de cuenta puede cambiarse
  mientras no haya cuentas pagadas (y a `SHARED` solo si hay una cuenta abierta). Al cerrar la
  mesa se rechaza con `409` si alguna cuenta abierta conserva consumos; las cuentas abiertas sin
  consumos se anulan automáticamente y la mesa vuelve a `LIBRE`. Las mesas con sesión abierta no
  se pueden desactivar.
- **Pedidos (personal):** `POST /api/sesiones/:id/pedidos` recibe `{ checkId?, createNewCheck?,
  items: [{ productId, quantity, notes? }] }`. Si se envía `createNewCheck: true` crea una cuenta
  nueva; si no se indica `checkId` usa la única cuenta abierta, crea una automáticamente si no hay
  ninguna (p. ej. tras pagar todo) y exige `checkId` si hay varias abiertas. Exige sesión abierta,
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
  **Revertir entrega** exige motivo y acepta `quantity` opcional: por defecto revierte toda la
  línea al estado previo (`LISTO`, `EN_PREPARACION` o `ACEPTADO` según sus marcas); si `quantity`
  es menor, divide la comanda y solo esa cantidad vuelve al estado previo mientras el resto sigue
  `ENTREGADO` (conserva snapshot fiscal, opciones y descuento proporcional). **Anular** exige motivo, no aplica a `ENTREGADO`, revierte stock
  con `REVERSA` si ya se descontó, recalcula el total y rechaza con `409` si el nuevo total queda
  por debajo de lo ya pagado (aplica igual a cuentas con pagos parciales; ADR-020).
- **Cuentas y cobro:** `dividir` crea una nueva cuenta abierta en la misma sesión y acepta
  `{ label?, items?: [{ orderItemId, quantity }] }` para mover productos o cantidades parciales en
  la misma transacción; `mover-items` recibe `{ fromCheckId, toCheckId, items: [{ orderItemId,
  quantity }] }`, mueve cantidades totales o parciales de ítems no anulados entre cuentas abiertas
  de la misma sesión, recalcula ambos totales y rechaza con `409` si el total de la cuenta de origen
  quedaría por debajo de lo ya pagado (ADR-020). Una cantidad parcial reduce la línea origen y crea
  una línea hija con `splitFromId` en el destino conservando snapshot, estado y marcas de tiempo.
  Se pueden agregar pedidos a cuentas con pagos parciales. `cobrar` recibe `{ method, amount?, reference? }`: sin `amount` cobra
  todo el saldo y con `amount` permite pagos parciales (rechaza sobrepago con `400`). Solo se
  cobra cuando todos los ítems están entregados o anulados; el pago crea `Payment` y
  `CashMovement` `INGRESO` en la caja abierta dentro de la misma transacción, y al llegar a saldo
  cero la cuenta pasa a `PAGADA`. La mesa sigue `OCUPADA` hasta que el personal la cierre (no pasa
  a `POR_COBRAR`); nuevos pedidos se suman a la cuenta abierta o crean una nueva (ADR-029).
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
  `purchase.updated`, `purchase.annulled`, `stock.adjusted`, `cash.register.opened`, `cash.register.closed`,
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
- **Rate limiting público:** throttle global 1200/min por IP; solicitud de apertura e ingreso por QR/PIN 120/min por IP y
  bloqueo de 5 fallos por dispositivo+QR durante 10 min (memoria local con poda o contador Redis compartido si `REDIS_URL` esta configurado).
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

## Unidades de medida (implementado 2026-12-26)

- `Unit` (`id`, `name` único, `abbreviation` única, `isActive`, `createdAt`, `updatedAt`) y
  `Product.unitId` obligatorio (migración `20261226000002_units_catalog`); los valores históricos de
  `Product.unit` se migraron a unidades (`UND`, `BOT`, `CJA`, `VAS`, `POR`, `KG`) y la columna texto
  se eliminó. No hay conversiones entre unidades: cada producto usa una sola unidad.
- `GET /api/unidades` responde `{ id, name, abbreviation, isActive, productCount, createdAt,
  updatedAt }` y acepta `isActive`/`search`. `POST`, `PATCH /:id` y `DELETE /:id` (desactiva; `PATCH`
  con `isActive: true` reactiva) exigen `inventario.unidades.gestionar`, `@Idempotent()` y auditan
  `unit.created`, `unit.updated`, `unit.deactivated` y `unit.reactivated`.
- `POST/PATCH /api/productos` aceptan `unitId` (obligatorio al crear solo si no se quiere la unidad
  `UND` activa por defecto; el campo legado `unit` ya no forma parte del contrato de entrada);
  una unidad inactiva se rechaza con `400`. Las respuestas de producto
  exponen `unitId` y conservan `unit` como abreviatura; el stock, compras, pedidos, dashboard y
  carta pública siguen recibiendo la abreviatura en `unit`.
- En el panel: Catálogo → Unidades de medida (`/inventario/catalogo/unidades`) y selector rápido
  con `+`/lápiz en Productos. Ver ADR-028.

## Opciones/adicionales y ruleta (implementado 2026-12-28)

- `POST/PATCH /api/productos` aceptan `optionGroups` (`[{ name, required, multiple, options:
  [{ name, priceDelta }] }]`); la respuesta y la carta pública exponen `optionGroups`. El
  servidor valida grupos obligatorios/múltiples y suma `priceDelta` al precio unitario final;
  `OrderItem.selectedOptions` guarda el snapshot de lo elegido.
- `orderItemInputSchema` acepta `optionIds` en pedidos del personal, QR, solicitud de apertura
  y Mostrador. Las líneas divididas/movidas/repartidas conservan `selectedOptions`.
- `GET/PATCH /api/configuracion/local` exponen/guardan `rouletteEnabled` y `roulettePrizes`
  (`productId`, `presentationId` opcional, `probabilityPercent`, `isActive`; suma activa ≤ 100).
- La ruleta usa `RouletteSpin` con `sessionId` único; el premio es un `OrderItem` gratuito
  (`GRATUITO`, S/ 0.00) con stock descontado y estado `ACEPTADO`. El evento `roulette.spun`
  difunde a la sesión y solo notifica al personal (permiso `notificaciones.pedidos.recibir`) si
  hubo premio. Ver ADR-041.

## Perfil, fotos y agenda (implementado 2026-12-26)

- **Perfil propio:** cualquier usuario autenticado puede usar `GET /api/auth/me` y
  `PATCH /api/auth/me` (`{ name?, email? }`, idempotente) para editar su nombre/correo; responde
  `MeResponse` actualizado y audita `user.updated` (`self: true`). `User.avatarUrl` (migración
  `20261226000004_user_avatar`) guarda la foto opcional; `POST /api/auth/me/avatar` (`{ dataUrl }`)
  y `DELETE /api/auth/me/avatar` la suben/quitan (idempotentes, auditoría
  `user.avatar_updated`/`user.avatar_removed`). Los archivos viven en `apps/api/storage/avatars/` y
  se sirven en `GET /api/uploads/avatars/:filename` (público, nombre aleatorio).
- **Formatos de imagen:** logos, fotos de producto y fotos de perfil aceptan PNG, JPG, WebP y GIF
  de hasta 5 MB, validando la firma real de los bytes. Panel: ruta `/perfil` accesible desde el
  bloque de usuario del menú lateral/móvil.
- **Catálogos editables:** Categorías, Marcas y Proveedores muestran «Editar» y permiten limpiar
  campos opcionales con `null` usando los `PATCH` existentes.
- **Turnos:** el diálogo de creación permite seleccionar varios empleados y crea un turno/serie
  por empleado con los endpoints existentes; Inicio/Fin usan `TimePicker` (Popover Radix sin
  dependencias nuevas). Los filtros de rango Desde/Hasta de caja, asistencia propia, compras,
  ajustes e historial usan `DateRangePicker`. Ver ADR-030.

- `POST /api/cuentas/:id/descuentos` (`descuentos.aplicar`, `@Idempotent()`) aplica
  descuentos manuales por linea (`items: [{ orderItemId, discount: { type, value, quantity? } | null }]`)
  y por cuenta (`checkDiscount: { type, value } | null`); recalcula IGV/totales por linea
  (repartiendo el descuento de cuenta proporcionalmente), rechaza totales bajo lo ya pagado y
  audita `check.discount_applied`. Los campos `discountType`, `discountValue`,
  `discountQuantity`, `discountAmount`, `accountDiscountAmount` y `discountReason`
  viajan en `OrderItem`; `Check` expone los suyos. Ver ADR-033.

- `POST /api/productos` acepta `presentations` opcional (hasta 50, nombres unicos) y las crea en
  la misma transaccion, exponiendo el producto con sus presentaciones. El panel permite
  agregarlas desde el dialogo de Nuevo producto.

## Precios local / para llevar y mostrador (implementado 2026-12-26)

- `Product.takeawayPrice` y `ProductPresentation.takeawayPrice` son opcionales; si faltan
  se usa el precio de consumo en local. Las respuestas exponen siempre `takeawayPrice`
  efectivo. `POST/PATCH /api/productos` y `POST/PATCH /api/productos/:id/presentaciones`
  aceptan `takeawayPrice`; en `GRATUITO` ambos precios son `0`. Ver ADR-032.
- `OrderItem.saleChannel` (`LOCAL` por defecto, `PARA_LLEVAR`) se guarda como snapshot.
  `POST /api/sesiones/:id/pedidos`, `POST /api/publico/pedidos` y
  `POST /api/publico/mesas/:qrToken/solicitud-apertura` aceptan `saleChannel` por linea y
  cobran el precio local o el de llevar correspondiente. La carta publica expone
  `takeawayPrice` por producto y presentacion. El panel permite alternar el canal en cada
  linea del pedido; la app del cliente muestra el selector En local / Para llevar cuando los
  precios difieren.
- `Table.isVirtual` oculta la mesa interna `Mostrador` de `GET /api/mesas`.
  `POST /api/mostrador/ventas` (`mostrador.vender` o `mesas.cuentas.cobrar`,
  `@Idempotent()`) registra una venta para llevar con cobro inmediato y acepta descuentos
  manuales (`discount` por item y `checkDiscount` + `reason`): exige caja abierta y stock disponible (descontando
  reservas), crea sesion/check `PAGADA` con pedidos `ENTREGADO` y `saleChannel=PARA_LLEVAR`,
  movimientos `VENTA`, `Payment` + `CashMovement` y auditoria `takeaway.sale.created`.
  `GET /api/mostrador/ventas` pagina las ventas de mostrador del local. El panel agrega la
  ruta `/mostrador` para vender y ver las ultimas ventas.
- Los pedidos de la mesa virtual no aparecen en `GET /api/pedidos` pero si en dashboard
  (agrupados como `Mostrador`), historial, caja y stock.

## Mejoras opcionales: volumen, fraccionarios, vuelto, anulacion y ticket (2026-12-26)

- **Descuento automatico por volumen:** `Product.volumeDiscountMinQuantity` (unidades base,
  hasta 3 decimales) y `Product.volumeDiscountPercent` (hasta 2 decimales, 0-100) opcionales
  en `POST/PATCH /api/productos`; ambos se envian juntos o `null` para desactivarlo. Se aplica
  al crear pedidos (panel, QR y Mostrador) si la linea no tiene descuento manual y
  `baseQuantity >= minQuantity`, guardando `discountType=PERCENT`, `discountValue`,
  `discountQuantity` y motivo `Descuento automatico por volumen` en `OrderItem`. `GRATUITO`
  no admite volumen. Panel: campos en el dialogo de Producto y badge en la tarjeta.
- **Cantidades fraccionarias:** `OrderItem.quantity` y `OrderItem.discountQuantity` son
  `DECIMAL(14,3)`; pedidos, division/movimiento y descuentos aceptan hasta 3 decimales.
  `baseQuantity` y stock siguen redondeandose a 3 decimales. Panel, Mostrador y app cliente
  permiten escribir cantidades decimales.
- **Vuelto en efectivo:** `Payment.cashReceived` y `Payment.changeAmount` (migracion
  `20261226000008_optional_improvements`). `POST /api/cuentas/:id/cobrar` y
  `POST /api/mostrador/ventas` aceptan `cashReceived` solo para `EFECTIVO`, validan que
  cubra el monto cobrado y devuelven el vuelto calculado; el detalle de pagos y la venta de
  Mostrador exponen ambos campos. El vuelto es informativo y no genera movimiento de caja.
- **Anulacion de venta de Mostrador:** `POST /api/mostrador/ventas/:id/anular`
  (`mostrador.anular`, `@Idempotent()`, motivo 3-300 caracteres) devuelve stock con
  movimientos `REVERSA`, deja items `ANULADO` y cuenta `ANULADA`, crea `CashMovement`
  `EGRESO` por el total y audita `takeaway.sale.annulled`; rechaza doble anulacion y caja
  cerrada. El `Payment` original permanece inmutable.
- **Ticket de Mostrador:** el panel imprime un comprobante de 80 mm desde `/mostrador`
  (dialogo de venta registrada y ultimas ventas) con marca del local, items, descuentos,
  total, pago, referencia, efectivo recibido, vuelto y sello si la venta fue anulada.
- **Volumen en respuestas:** `ProductResponse` expone `volumeDiscountMinQuantity` y
  `volumeDiscountPercent` (`null` si no aplica). Ver ADR-034.

## Fiados y deudores (implementado 2026-12-27)

- Migraciones `20261227000000_customer_debts` y `20261227000001_customer_debt_annulled`
  (ADR-035). `Customer` agrega `creditLimit` e `isActive`; se crean `CustomerDebt` y
  `CustomerDebtPayment` (`PENDIENTE`, `PARCIAL`, `PAGADA`, `ANULADA`).
- `GET /api/clientes` lista clientes con deuda abierta del local (`totalDebt`,
  `openDebts`); `POST /api/clientes` y `PATCH /api/clientes/:id` (`fiados.clientes.gestionar`,
  `@Idempotent()`) crean/editan cliente con DNI `8` digitos, RUC `11`, CE/PASAPORTE
  alfanumerico, telefono, correo, direccion y limite de credito (`null` = sin limite). Auditan
  `customer.created` y `customer.updated`.
- `POST /api/cuentas/:id/fiar` (`fiados.autorizar`, `@Idempotent()`) fia el saldo pendiente
  de una cuenta abierta de mesa (items entregados/anulados, caja abierta), registra la deuda,
  marca la cuenta `PAGADA` y permite cerrar la mesa. No registra `Payment` ni
  `CashMovement`. Acepta `customerId` o `newCustomer: { documentType, documentNumber, name,
  phone? }`: si el documento no existe crea el cliente en la misma transaccion (audita
  `customer.created`); si ya existe reutiliza ese cliente. Audita `customer.debt.created` y
  `check.fiado`.
- `POST /api/mostrador/ventas` acepta exactamente `payment` o
  `fiado: { customerId, dueDate?, notes? }`; con `fiado` exige `fiados.autorizar`, descuenta
  stock y crea la deuda sin pago ni movimiento de caja. La respuesta expone `paymentMethod:
  null`, `customer` y `debt`.
- Antes de crear una deuda se bloquea al cliente y se valida `deuda abierta + nuevo fiado <=
  creditLimit` (deudas `PENDIENTE`/`PARCIAL` de todos los locales); si excede responde `409`.
- `GET /api/fiados` (`fiados.ver`) lista deudas del local con cliente, cuenta/mesa, total,
  abonado, saldo, estado, vencimiento opcional y abonos. `POST /api/fiados/:id/pagos`
  (`fiados.cobrar`, `@Idempotent()`) registra abonos parciales/totales en la caja abierta:
  crea `CashMovement` `INGRESO`, `Payment` enlazado a la cuenta original y
  `CustomerDebtPayment`, actualiza saldo/estado y audita `customer.debt.payment`. Acepta
  `cashReceived` solo en efectivo y calcula vuelto.
- Anular una venta fiada de Mostrador sin abonos devuelve stock, marca la deuda `ANULADA` y
  no genera egreso de caja; si ya tiene abonos responde `409`.
- Panel: `/fiados` (menu **Deudas**) con pestanas **Deudas** (filtros, abonos con vuelto) y
  **Clientes** (alta/edicion, limite de credito); boton **Fiar** en cuentas de mesa (permite
  elegir un cliente registrado o crear uno nuevo con documento, nombre y telefono) y opcion
  **Fiar** en el dialogo de cobro de Mostrador. Ver ADR-035.
- **Fiados posteriores (ADR-039, migracion `20261227000005_fiados_posteriores`):**
  - `POST /api/clientes/consultar-documento` (`fiados.clientes.gestionar` o
    `fiados.autorizar`, `@Idempotent()`, 200) valida DNI/RUC, consulta el adaptador Apisperu
    (`APISPERU_TOKEN`, `APISPERU_BASE_URL`; timeout 8 s, sin reintentos), cachea 24 h por
    local con hash del documento y devuelve `{ documentType, documentNumber, name, address,
    commercialName, status, condition, cached }`. Sin token o con fallo del proveedor responde
    `503`; el documento no encontrado responde `404`. Audita `customer.document.lookup` con
    el documento enmascarado y nunca guarda el cliente.
  - `GET /api/fiados` acepta `due=por_vencer|vencida` (deudas `PENDIENTE`/`PARCIAL` con
    vencimiento en la ventana configurada o anterior a hoy) y cada deuda expone
    `refundedAmount`, `daysUntilDue`, `urgency` (`POR_VENCER`/`VENCIDA`) e `items`. El saldo es
    `max(0, totalAmount - paidAmount + refundedAmount)`. Con `clientes`/`totalDebt` y el limite
    de credito usan el mismo saldo neto.
  - `POST /api/fiados/:id/devoluciones` (`fiados.cobrar`, `@Idempotent()`, 200) devuelve
    productos de una venta fiada (`items: [{ orderItemId, quantity }]`, `reason`): revierte
    stock (`InventoryMovement` `REVERSA`), ajusta lineas/venta/deuda, limita la devolucion al
    saldo fiado (`409`), reembolsa el excedente sobre lo abonado en caja por el mismo medio de
    los abonos mas recientes (FIFO inverso, `PaymentRefund` + `CashMovement` `EGRESO`; `409`
    sin caja abierta si hay excedente) y audita `customer.debt.returned`. `paidAmount` se
    conserva bruto; `refundedAmount` acumula lo reembolsado.
  - `POST /api/cuentas/:id/fiar-repartido` (`fiados.autorizar`, `@Idempotent()`, 200) reparte
    una cuenta de mesa `ABIERTA` sin pagos en subcuentas fiadas (`entries` con cliente
    existente o `newCustomer`, `guestId?`, `dueDate?`, `notes?` e `items`): valida reparto
    exacto de todos los consumos, crea un `Check` hijo (`parentCheckId`) `PAGADA` con su
    `CustomerDebt`, mueve/dividir lineas (sin division parcial de lineas con descuento),
    valida limite por cliente y cierra/libera la sesion si no quedan cuentas abiertas. Audita
    `check.fiado_split`, `customer.debt.created` y `table.session.closed`.
  - Configuracion local: `debtReminderDaysBefore` (0-30, default 3),
    `debtOverdueGraceDays` (0-30, default 0) y `blockNewDebtsWhenOverdue` (default false). El
    scheduler horario (`DebtRemindersScheduler`, lock Redis por hora) emite
    `customer.debt.reminder` por el outbox una vez por fase (`PROXIMA`/`VENCIDA`) y notifica a
    usuarios de turno con `fiados.ver` (WebSocket + Web Push, URL `/fiados`). Con bloqueo
    activo, crear una deuda a un cliente con deuda vencida responde `409`.
  - Panel: `/fiados` con filtro **Por vencer/Vencidas**, chips de urgencia, boton **Devolver
    productos** (dialogo de cantidades y motivo) y boton **Consultar DNI/RUC** en el alta/edicion
    de cliente; `/configuracion` con tarjeta **Fiados y vencimientos**; detalle de mesa con
    **Fiar por comensal** (`SplitFiadoDialog`).

## Facturación electrónica y tickets internos (ADR-040, implementado 2026-12-27)

- Migración `20261227000006_billing_electronica`: `LocalSettings.ticketPaperWidth` (58/80,
  default 80) y `autoPrintTicket` (default true); `BillingDocument.customerDocumentType/Number`
  nullable e `issuerTradeName`; `BillingDocumentItem.quantity DECIMAL(14,3)` y
  `taxAffectation`. Permisos `facturacion.ver` y `facturacion.emitir` (rol demo `Cajero`
  recibe ambos).
- `POST /api/cuentas/:id/cobrar` (solo pago final) y `POST /api/mostrador/ventas` (con
  `payment`, no `fiado`) aceptan `billing: { documentType: 'BOLETA'|'FACTURA', customerId? |
  newCustomer? }` con permiso `facturacion.emitir`. En la misma transacción del pago se crea
  `BillingDocument` `PENDIENTE` con snapshot fiscal, se reserva el correlativo de
  `DocumentSeries` con `FOR UPDATE`, se audita `billing.document.created` y se encola
  `billing.document.requested`; luego se intenta el envío síncrono. Boleta sin cliente =
  consumidor final (`tipoDoc "0"`, `numDoc "0"`, `rznSocial "Clientes Varios"`); factura
  exige RUC. Proveedor no configurado (`APISPERU_BILLING_TOKEN` o usuario/clave) responde
  `503` y revierte el cobro; datos fiscales del local incompletos `409`.
- Envío con `ApisperuBillingProvider` (`APISPERU_BILLING_BASE_URL`, timeout 20 s):
  `POST /invoice/send`, `GET /invoice/status` antes de reenviar tras un fallo transitorio,
  `POST /invoice/pdf` bajo demanda. Estados `PENDIENTE`/`EN_PROCESO`/`ACEPTADO`/`RECHAZADO`/
  `ANULADO`; XML en `storage/billing/`, PDF vía `GET /api/comprobantes/:id/pdf`; XML vía
  `/xml`. Auditoría `billing.document.created|accepted|rejected|retried|discarded|pdf_generated`.
- `GET /api/comprobantes` y `GET /api/comprobantes/:id` (`facturacion.ver`);
  `GET /api/comprobantes/ventas?from&to&productId&status&search` lista ventas `PAGADA` con
  `Payment`, deuda fiada pagada o inexistente e ítems activos con importe; filtra por fecha
  de cobro (`MAX(Payment.createdAt)`) y expone `billingDocument`. `POST
  /api/comprobantes/emitir` (`facturacion.emitir`, idempotente, 1-20 ventas) crea una boleta
  o factura por venta. `POST /api/comprobantes/:id/reintentar` y `/descartar` (solo
  `RECHAZADO`). Cada venta expone `billingTotal` (total del comprobante o vista previa) y
  `items` agrupados por producto/presentación/precio/opciones/impuestos; si está activo
  `useTakeawayPriceForBilling`, la vista previa de las ventas pendientes ya muestra los
  importes con precio para llevar y `total` conserva lo cobrado en la venta.
- Mientras no existan notas de crédito, anular/devolver una venta (`Mostrador` o devolución
  fiada) con comprobante vigente responde `409`; descartar un `RECHAZADO` libera la venta.
- Ticket interno 58/80 mm: `ticketPaperWidth` y `autoPrintTicket` en Configuración y
  `/auth/me.settings`; HTML compartido con impresión por iframe; autoimpresión al pasar un
  check a `PAGADA` sin comprobante y reimpresión en mesa, Mostrador, Caja (detalle de
  movimiento) y bandeja de Comprobantes (menú de venta y detalle del comprobante).
- **Precio para llevar en comprobantes (ADR-043, 2026-12-31):**
  `LocalSettings.useTakeawayPriceForBilling` (default `false`, migración
  `20261231000000_billing_takeaway_price`) en Configuración → Comprobantes. Si está activo,
  solo al emitir desde la bandeja `/comprobantes/emitir`, cada `BillingDocumentItem` usa el
  precio para llevar efectivo (producto o presentación, más adicionales de opciones) y se
  recalcula base/IGV/total. No altera `OrderItem`, cuenta, pagos, caja, ticket interno ni los
  comprobantes generados desde el cobro con `billing`; tampoco cambia comprobantes ya emitidos.

## Presentaciones por producto (implementado 2026-12-26)

- `ProductPresentation` (`id`, `productId`, `name` unico por producto, `factor` = unidades base
  que contiene, `salePrice` propio, `isActive`) via migracion
  `20261226000005_product_presentations` (ADR-031). La unidad base del producto sigue siendo
  implicita (`presentationId = null`, `factor = 1`, precio `Product.salePrice`).
- `GET /api/productos` y `GET /api/productos/:id` exponen `presentations` con
  `{ id, productId, name, factor ("6.000"), salePrice ("55.00"), isActive, createdAt,
  updatedAt }`. `POST/PATCH/DELETE /api/productos/:id/presentaciones[/:presentationId]`
  requieren `inventario.productos.editar`, `@Idempotent()` y auditan
  `product.presentation_created`, `product.presentation_updated`,
  `product.presentation_deactivated` y `product.presentation_reactivated`. El
  `DELETE` desactiva; `PATCH { isActive: true }` reactiva.
- `POST /api/compras` acepta `presentationId` opcional por linea: `quantity` y `unitCost` son
  de la presentacion comprada y el stock suma `quantity x factor` (la respuesta expone
  `factor`, `quantity`, `baseQuantity`, `presentationId` y `presentationName`). Anular revierte
  el stock por `baseQuantity`.
- `POST /api/sesiones/:id/pedidos`, `POST /api/publico/pedidos` y
  `POST /api/publico/mesas/:qrToken/solicitud-apertura` aceptan `presentationId` opcional por
  linea. `OrderItem` guarda snapshot (`presentationId`, `presentationName`, `factor`,
  `baseQuantity`) y `quantity` como cantidad de presentaciones; aceptar, liberar, anular,
  dividir y mover usan `baseQuantity` para stock y reservas. Las respuestas de pedido exponen
  `presentationId`, `presentationName`, `factor` y `baseQuantity`.
- La carta publica (`/publico/mesas/:qrToken/carta` y `/publico/carta`) expone `unit`,
  `unitName` y `presentations` por producto. El panel administra presentaciones desde el
  dialogo de producto, permite elegir presentacion al registrar pedidos y compras; la app del
  cliente permite cambiar entre unidad base y presentaciones con stock/price propios y envia
  `presentationId`.
- Presentaciones inactivas o ajenas al producto responden `400`. Productos `GRATUITO` fuerzan
  `salePrice = 0` en sus presentaciones.

## Fotos de producto (implementado 2026-12-26)

- `Product.imageUrl` (migración `20261226000000_product_image_url`) guarda la URL relativa de la
  foto o `null`. El archivo se almacena en `apps/api/storage/products/` (ignorado por git) con
  nombre aleatorio por producto y se sirve en `GET /api/uploads/products/:filename`.
- `POST /api/productos/:id/imagen` recibe `{ dataUrl }` PNG/JPG/WebP/GIF de hasta 5 MB (valida
  MIME declarado contra los bytes reales), reemplaza la foto anterior borrando el archivo viejo y
  audita `product.image_updated`. `DELETE /api/productos/:id/imagen` quita la foto, borra el
  archivo y audita `product.image_removed`. Ambos exigen `inventario.productos.editar`,
  `@Idempotent()` y cabecera `Idempotency-Key`. La respuesta es el producto actualizado con
  `imageUrl`.
- `GET /api/publico/mesas/:qrToken/carta` y `GET /api/publico/carta` exponen `imageUrl` por
  producto. El panel muestra la foto en el formulario (subir/cambiar/quitar con vista previa) y en
  las tarjetas; la app del cliente la muestra en la tarjeta del producto y en las sugerencias del
  buscador, con la letra inicial como respaldo si no hay foto o falla la carga. Ver ADR-026.

## Afectación tributaria del IGV (implementado 2026-12-26)

- Enum `TaxAffectation`: `GRAVADO`, `EXONERADO`, `INAFECTO`, `EXPORTACION`, `GRATUITO`
  (migración `20261226000001_tax_affectation`). `LocalSettings.defaultTaxAffectation` define
  el valor por defecto para productos nuevos y quedó en `EXONERADO`; `Product.taxAffectation`
  se añadió con `EXONERADO` y los productos existentes se migraron a ese valor con `taxRate = 0`.
- **Precio final:** solo `GRAVADO` calcula IGV usando `taxRate` (tasa total IGV + IPM; 18% general
  o 10.5% restaurantes MYPE 2026) y `priceIncludesIgv`. `EXONERADO`, `INAFECTO` y `EXPORTACION`
  usan `salePrice` como precio final: `lineTotal = precio × cantidad`, `taxableBase = lineTotal`
  e `igvAmount = 0`. `GRATUITO` fuerza `salePrice = 0` y la línea queda en cero.
- `OrderItem.taxAffectation` guarda el snapshot al crear el pedido; `OrderItemResponse` expone
  `taxAffectation`. La carta pública expone `taxAffectation` por producto. `PATCH
  /api/configuracion/local` acepta `defaultTaxAffectation` y `/auth/me` lo devuelve en
  `settings`. `POST/PATCH /api/productos` aceptan `taxAffectation`.
- **Configuración:** selector de afectación por defecto; el campo de tasa solo se muestra cuando
  es `GRAVADO`. **Productos:** selector de afectación por producto, tasa/“precio incluye IGV”
  solo para `GRAVADO`, precio bloqueado en cero para `GRATUITO`, y badge de afectación en la
  lista. Ver ADR-027.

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
  `tradeName`, `taxId`, `fiscalAddress`, `logoUrl`, `loginImageUrl`, `primaryColor` (`#RRGGBB`), `taxRate`
  (texto con 2 decimales en respuesta), `requireOrderConfirmation`,
  `customerCancelWindowMinutes` (0–60), `blockQrOrdersWithoutStaff`,
  `pendingEscalationMinutes` (0-1440), `pendingOrderTtlMinutes` (0-1440, 0 desactiva el
  vencimiento de pedidos activos), `autoCloseToleranceMinutes` (0-240),
  `attendanceQrRotationSeconds` (5–300), `activeClockMethods` (`APP`/`QR`/`MANUAL`, al menos uno),
  `autoGuidesEnabled`, `debtReminderDaysBefore` (0-30), `debtOverdueGraceDays` (0-30),
  `blockNewDebtsWhenOverdue` (booleano), `ticketPaperWidth` (58 u 80),
  `autoPrintTicket` (booleano) y `useTakeawayPriceForBilling` (booleano, default `false`:
  aplica precio para llevar a los ítems del comprobante al emitir, sin cambiar la venta).
  `currency` y `geofenceRadiusMeters` no se editan.
- `POST /api/configuracion/local/logo` (idempotente) sube el logo del local como `dataUrl`
  PNG/JPG/WebP/GIF (máx. 5 MB, valida firma), lo guarda en `apps/api/storage/branding/` y lo expone
  en `GET /api/uploads/branding/:filename`. Al reemplazarlo o quitarlo (`logoUrl: null`) se borra
  el archivo anterior.
- `POST /api/configuracion/local/login-image` (idempotente) sube la imagen del panel izquierdo del
  login (mismo formato/límite; acepta `crop` opcional en píxeles para conservar la calidad
  original sin ampliar, con JPEG/WebP en calidad 90; máximo 1600×1600) y la guarda con el
  mismo patrón; se expone en `GET /api/publico/marca` como `loginImageUrl`. Al reemplazarla o
  quitarla (`loginImageUrl: null`) se borra el archivo anterior. El logo y el nombre del local
  (`tradeName`/`businessName`) también se usan en el login y en el título/ícono de la pestaña
  (ADR-042).
- Cada cambio guarda `config.local.updated` en `ActivityLog` con `changes` antes/después.
- `GET /api/auth/me` expone `settings: { brandName, logoUrl, primaryColor, taxRate,
  defaultTaxAffectation, activeClockMethods, autoGuidesEnabled }` del local de la petición para que
  el panel muestre la marca, precargue IGV/métodos de marcación y arme la tarjeta imprimible del
  QR sin exigir el permiso de configuración; también expone `avatarUrl` y `workArea` del usuario.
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
