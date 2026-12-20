# Permisos de Vintia — árbol y correspondencia

Este documento es la referencia de la **Fase 2**. Las claves viven en
`packages/shared/src/permissions.ts` (`PERMISSIONS`, `PERMISSION_TREE`), que es la
fuente de verdad tanto para el seed como para el backend y el frontend.

- Los nodos **padre** son agrupadores visuales del árbol de roles.
- Las **hojas** son acciones y son las únicas que se guardan en `RolePermission`.
- El rol de sistema **Administrador** (`isSystem = true`) tiene siempre todas las hojas.
- En el backend cada endpoint del personal exige su permiso con `@RequirePermissions(...)`
  y responde `403` si falta. En el frontend las rutas y botones se ocultan con las mismas
  claves, pero la seguridad real está en el backend.

> Los endpoints listados son el contrato previsto para las fases 3 y 4. Si alguno cambia
> al implementarlo, se actualiza este documento y `apps/api/prisma/seed.ts` no requiere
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
| `asistencia.marcar` | Botones «Iniciar turno», «Salir a descanso», «Volver» y «Terminar turno» en `/asistencia/mi` | `POST /api/asistencia/entrada`, `/descanso/iniciar`, `/descanso/terminar`, `/salida` |
| `asistencia.ver_propia` | Ruta `/asistencia/mi` e historial propio | `GET /api/asistencia/mia` |
| `asistencia.ver_todos` | Ruta `/asistencia` (en vivo, reporte y pendientes de revisión) | `GET /api/asistencia`, `GET /api/asistencia/en-turno`, `GET /api/asistencia/reporte` |
| `asistencia.corregir` | Acción «Corregir» (con motivo) en `/asistencia` | `PATCH /api/asistencia/:id/corregir` |
| `asistencia.exportar` | Botón «Exportar» en `/asistencia` | `GET /api/asistencia/exportar` |
| `turnos.gestionar` | Ruta `/turnos` (calendario semanal) | `GET /api/turnos`, `POST /api/turnos`, `PATCH /api/turnos/:id`, `DELETE /api/turnos/:id` |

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
- `POST /api/auth/login`, `POST /api/auth/refresh` — públicos (con rate limiting).
- `POST /api/auth/logout`, `GET /api/auth/me` — requieren JWT del personal.
- `GET/PUT /api/guias/progreso` — cada usuario gestiona su propio avance de guías.
- `GET /api/notificaciones/estado` y suscripción Web Push — requieren JWT del personal.
