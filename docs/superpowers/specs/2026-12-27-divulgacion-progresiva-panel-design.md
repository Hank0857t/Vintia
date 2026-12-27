# Diseño: divulgación progresiva en el panel del personal

Fecha: 2026-12-27
Estado: aprobado por el usuario (enfoque A, 7 rutas)

## Intención

Con las últimas incorporaciones (facturación, tickets, fiados, presentaciones, catálogos) varias
pantallas acumulan acciones y filtros secundarios al mismo nivel que la tarea principal. El
objetivo es reducir carga cognitiva mostrando primero lo esencial y dejando lo avanzado a un
clic, sin quitar funcionalidad.

## Rutas y cambios

- **Mesas / detalle de mesa:** en cada cuenta quedan visibles **Cobrar** y **Fiar**; `Fiar por
  comensal`, `Descuento`, `Dividir`, `Mover ítems` y `Reimprimir ticket` pasan a **Más acciones**.
- **Mostrador:** el cobro muestra método, comprobante, efectivo y total; descuento de cuenta,
  motivo y referencia van a **Más opciones**. Las últimas ventas quedan en una sección
  colapsable.
- **Deudas:** búsqueda siempre visible; estado y vencimiento en **Más filtros**; acción
  principal **Registrar abono** y `Devolver productos` en **Más acciones**. En el formulario
  de cliente, contacto/correo/dirección/límite van a **Más datos**. El filtro por defecto es
  deudas abiertas (`ABIERTAS` en API).
- **Comprobantes:** en Ventas para SUNAT quedan periodo, fecha y producto; estado y búsqueda
  en **Más filtros**; `Emitir factura` en **Más acciones** por venta. En Comprobantes quedan
  fechas y búsqueda; tipo/estado en **Más filtros**; XML/PDF/Reintentar/Descartar en **Más**.
- **Productos:** filtros principales búsqueda y categoría; área y estado en **Más filtros**.
  Tarjeta muestra foto, nombre, precio, stock y estado; presentaciones/descripción/costo van a
  un detalle desplegable **Ver detalle**; `Desactivar` pasa a **Más acciones**. En el
  formulario, los datos básicos quedan arriba y **Opciones avanzadas** (IGV/afectación, precio
  para llevar, descuentos, presentaciones, foto/SKU/código) se despliega aparte.
- **Configuración:** pestañas internas (Negocio, Pedidos QR, Ticket interno, Fiados,
  Asistencia, Marca); se muestra una sección a la vez y el guardado sigue fijo abajo.
- **Roles y permisos:** buscador de permisos y grupos colapsados por módulo (se abren si
  tienen permisos seleccionados o coinciden con la búsqueda); contadores por grupo y
  selección todo/nada por grupo.

## Implementación

- Componentes compartidos `CollapsibleSection`, `MoreMenu` y `MenuItem` en
  `apps/admin/src/components/Disclosure.tsx` (details/summary nativos, sin dependencias).
- Solo cambios de frontend; único ajuste de contrato: `GET /api/fiados` acepta
  `status=ABIERTAS` (deudas `PENDIENTE`/`PARCIAL`).
- Sin cambios de modelo ni migraciones.
- Verificación: `pnpm typecheck`, `pnpm lint`, build de `@vintia/admin` y prueba de las rutas
  en navegador.
