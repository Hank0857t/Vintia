import { PERMISSIONS, type PermissionKey } from '@vintia/shared';

export interface GuideStep {
  target: string;
  title: string;
  body: string;
}

export interface GuideDefinition {
  id: string;
  version: number;
  route: string;
  permissions: readonly PermissionKey[];
  title: string;
  description: string;
  steps: GuideStep[];
}

/**
 * Registro único de guías del panel. Un paso cuyo elemento no existe en pantalla
 * (por permisos, filtros o estado vacío) se omite al iniciar el recorrido.
 */
export const guides: readonly GuideDefinition[] = [
  {
    id: 'dashboard',
    version: 1,
    route: '/dashboard',
    permissions: [PERMISSIONS.dashboard.estadisticas.ver],
    title: 'Dashboard',
    description: 'Resumen de ventas, caja, productos y tiempos del local.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Tu resumen del negocio',
        body: 'Aquí ves de un vistazo cómo va el local. Elige el rango de fechas para analizar otro periodo.',
      },
      {
        target: '[data-tour="page-actions"]',
        title: 'Actualizar datos',
        body: 'Pulsa Actualizar para volver a calcular las métricas en el momento.',
      },
      {
        target: '[data-tour="dashboard-filters"]',
        title: 'Rango de fechas',
        body: 'Selecciona desde y hasta para filtrar ventas, compras y caja del periodo que necesites.',
      },
      {
        target: '[data-tour="dashboard-kpis"]',
        title: 'Indicadores clave',
        body: 'Revisa total vendido, ticket promedio, caja y mesas abiertas. Toca una tarjeta para más detalle.',
      },
    ],
  },
  {
    id: 'mi-asistencia',
    version: 1,
    route: '/asistencia/mi',
    permissions: [PERMISSIONS.asistencia.verPropia, PERMISSIONS.asistencia.marcar],
    title: 'Mi asistencia',
    description: 'Marca tu entrada, descansos y salida.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Tu jornada',
        body: 'Desde aquí registras tu turno de trabajo y consultas tus últimas asistencias.',
      },
      {
        target: '[data-tour="my-attendance-actions"]',
        title: 'Marcar entrada y salida',
        body: 'Inicia turno, sal a descanso o vuelve, y termina tu turno al finalizar. Solo recibes avisos de pedidos mientras tu asistencia está abierta.',
      },
      {
        target: '[data-tour="my-attendance-history"]',
        title: 'Tu historial',
        body: 'Consulta tus marcaciones recientes. Si hay un error, pide a un supervisor que lo corrija.',
      },
    ],
  },
  {
    id: 'personal-en-turno',
    version: 1,
    route: '/asistencia',
    permissions: [PERMISSIONS.asistencia.verTodos],
    title: 'Personal en turno',
    description: 'Vista en vivo de quién está trabajando y QR del local.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Personal en vivo',
        body: 'Supervisa quién está de turno, en descanso o con asistencia abierta.',
      },
      {
        target: '[data-tour="page-actions"]',
        title: 'Actualizar',
        body: 'Refresca la lista y el código QR cuando lo necesites.',
      },
      {
        target: '[data-tour="attendance-summary"]',
        title: 'Contadores del turno',
        body: 'Resumen rápido de asistencias abiertas, personal trabajando y personal en descanso.',
      },
      {
        target: '[data-tour="attendance-qr"]',
        title: 'QR del local',
        body: 'Muestra el código rotativo para que el personal marque asistencia por QR.',
      },
      {
        target: '[data-tour="attendance-list"]',
        title: 'Asistencias abiertas',
        body: 'Cada fila muestra empleado, área, hora de entrada, turno y estado.',
      },
    ],
  },
  {
    id: 'turnos',
    version: 1,
    route: '/turnos',
    permissions: [PERMISSIONS.turnos.gestionar],
    title: 'Turnos',
    description: 'Programación semanal del personal.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Programación de turnos',
        body: 'Aquí organizas los horarios del personal por día de negocio.',
      },
      {
        target: '[data-tour="page-actions"]',
        title: 'Nuevo turno',
        body: 'Crea un turno indicando empleado, fecha, horario y área.',
      },
      {
        target: '[data-tour="shifts-list"]',
        title: 'Turnos programados',
        body: 'Revisa los turnos de la semana y edita o elimina los que necesites.',
      },
    ],
  },
  {
    id: 'caja',
    version: 1,
    route: '/caja',
    permissions: [
      PERMISSIONS.caja.movimientos.ver,
      PERMISSIONS.caja.apertura.ejecutar,
      PERMISSIONS.caja.cierre.ejecutar,
    ],
    title: 'Caja',
    description: 'Apertura, movimientos, cobros y cierre de caja.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Control de caja',
        body: 'Aquí gestionas el efectivo del local: apertura, ingresos, egresos y cierre.',
      },
      {
        target: '[data-tour="cash-open-form"]',
        title: 'Abrir caja',
        body: 'Con tu asistencia abierta, ingresa el monto inicial en efectivo y abre la caja.',
      },
      {
        target: '[data-tour="cash-summary"]',
        title: 'Resumen de caja',
        body: 'Consulta el monto inicial, efectivo esperado, ingresos y cobros por medio de pago.',
      },
      {
        target: '[data-tour="cash-movement-form"]',
        title: 'Registrar movimiento',
        body: 'Anota ingresos o egresos manuales con su concepto y motivo. Los cobros de mesas se crean al cobrar la cuenta.',
      },
      {
        target: '[data-tour="cash-movements"]',
        title: 'Movimientos de la caja',
        body: 'Revisa cada entrada y salida de efectivo de la caja abierta.',
      },
    ],
  },
  {
    id: 'avisos',
    version: 1,
    route: '/avisos',
    permissions: [PERMISSIONS.notificaciones.pedidos.recibir],
    title: 'Avisos',
    description: 'Notificaciones, sonido y monitor fijo.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Avisos y monitor',
        body: 'Configura cómo recibes los pedidos en este dispositivo y como monitor fijo.',
      },
      {
        target: '[data-tour="notifications-device"]',
        title: 'Notificaciones del dispositivo',
        body: 'Activa Web Push para recibir pedidos con la app cerrada. Con la app abierta los avisos llegan en vivo.',
      },
      {
        target: '[data-tour="notifications-sound"]',
        title: 'Sonido y pantalla encendida',
        body: 'Activa la campana de nuevos pedidos y el Wake Lock para tablets o monitores de barra.',
      },
    ],
  },
  {
    id: 'mesas',
    version: 1,
    route: '/mesas',
    permissions: [PERMISSIONS.mesas.ver],
    title: 'Mesas',
    description: 'Mapa de mesas, estados y apertura de sesiones.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Salón en tiempo real',
        body: 'Aquí ves todas las mesas del local y su estado actual.',
      },
      {
        target: '[data-tour="page-actions"]',
        title: 'Gestionar mesas',
        body: 'Actualiza el tablero o crea una nueva mesa con su número y zona.',
      },
      {
        target: '[data-tour="tables-filters"]',
        title: 'Filtros y búsqueda',
        body: 'Filtra por área o estado (disponible, con pedido, por cobrar, solicita abrir) y busca por número.',
      },
      {
        target: '[data-tour="tables-grid"]',
        title: 'Tarjetas de mesa',
        body: 'Toca una mesa para abrir su sesión, registrar pedidos, cobrar o ver su QR.',
      },
    ],
  },
  {
    id: 'pedidos',
    version: 1,
    route: '/pedidos',
    permissions: [
      PERMISSIONS.mesas.pedidos.aceptar,
      PERMISSIONS.mesas.pedidos.confirmar,
      PERMISSIONS.notificaciones.pedidos.recibir,
    ],
    title: 'Pedidos',
    description: 'Bandeja de pedidos de las mesas.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Bandeja de pedidos',
        body: 'Aquí llegan los pedidos de mesas y clientes por QR. La bandeja se actualiza automáticamente.',
      },
      {
        target: '[data-tour="orders-filters"]',
        title: 'Filtra por estado',
        body: 'Cambia entre Activos, Por confirmar, Pendiente, En preparación, Listos o Todos para enfocarte en lo urgente.',
      },
      {
        target: '[data-tour="orders-list"]',
        title: 'Tarjetas de pedido',
        body: 'Cada tarjeta muestra mesa, producto, notas y acciones: confirmar, aceptar, preparar, listo o entregar.',
      },
    ],
  },
  {
    id: 'productos',
    version: 1,
    route: '/inventario/productos',
    permissions: [PERMISSIONS.inventario.productos.ver],
    title: 'Productos',
    description: 'Catálogo de productos, precios y stock inicial.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Gestión de productos',
        body: 'Centraliza la carta y los productos del inventario con su precio, IGV y área de preparación.',
      },
      {
        target: '[data-tour="page-actions"]',
        title: 'Nuevo producto',
        body: 'Crea un producto eligiendo categoría, marca, área BARRA o COCINA y stock inicial.',
      },
      {
        target: '[data-tour="products-list"]',
        title: 'Lista de productos',
        body: 'Busca, edita precios, cambia el stock mínimo o desactiva productos que ya no vendes.',
      },
    ],
  },
  {
    id: 'stock',
    version: 1,
    route: '/inventario/stock',
    permissions: [PERMISSIONS.inventario.stock.ver],
    title: 'Stock',
    description: 'Existencias, stock mínimo y ajustes rápidos.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Stock del local',
        body: 'Consulta las existencias actuales de cada producto y las alertas de stock bajo.',
      },
      {
        target: '[data-tour="stock-quick-adjust"]',
        title: 'Ajuste rápido',
        body: 'Registra ajustes o mermas con motivo. Cada ajuste queda en el historial inmutable.',
      },
      {
        target: '[data-tour="stock-list"]',
        title: 'Existencias por producto',
        body: 'Filtra por stock bajo y revisa cantidad actual, mínimo y estado.',
      },
    ],
  },
  {
    id: 'compras',
    version: 1,
    route: '/inventario/compras',
    permissions: [PERMISSIONS.inventario.compras.ver],
    title: 'Compras',
    description: 'Registro y anulación de compras a proveedores.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Compras a proveedores',
        body: 'Registra el ingreso de mercadería y su costo para actualizar el stock.',
      },
      {
        target: '[data-tour="page-actions"]',
        title: 'Registrar compra',
        body: 'Elige proveedor, agrega productos con cantidad y costo unitario, y guarda la compra.',
      },
      {
        target: '[data-tour="purchases-list"]',
        title: 'Historial de compras',
        body: 'Consulta las compras registradas y su estado. Una compra anulada revierte el stock con una reversa.',
      },
    ],
  },
  {
    id: 'ajustes-stock',
    version: 1,
    route: '/inventario/ajustes',
    permissions: [PERMISSIONS.inventario.ajustes.ver],
    title: 'Ajustes de stock',
    description: 'Historial de ajustes y mermas.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Ajustes y mermas',
        body: 'Revisa cada corrección de stock registrada desde la pantalla de Stock.',
      },
      {
        target: '[data-tour="adjustments-list"]',
        title: 'Historial de ajustes',
        body: 'Cada fila indica fecha, producto, tipo, cantidad, motivo y usuario responsable.',
      },
    ],
  },
  {
    id: 'catalogo',
    version: 1,
    route: '/inventario/catalogo',
    permissions: [
      PERMISSIONS.inventario.categorias.ver,
      PERMISSIONS.inventario.marcas.ver,
      PERMISSIONS.inventario.proveedores.ver,
    ],
    title: 'Catálogo',
    description: 'Categorías, marcas y proveedores.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Catálogo global',
        body: 'Administra los datos base que usan los productos y las compras.',
      },
      {
        target: '[data-tour="catalog-content"]',
        title: 'Paneles del catálogo',
        body: 'Crea y desactiva categorías, marcas y proveedores según los permisos de tu rol.',
      },
    ],
  },
  {
    id: 'usuarios',
    version: 1,
    route: '/usuarios',
    permissions: [PERMISSIONS.usuarios.ver],
    title: 'Usuarios',
    description: 'Cuentas del personal, roles y estado.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Usuarios del local',
        body: 'Gestiona las cuentas del personal y a qué local pertenecen.',
      },
      {
        target: '[data-tour="page-actions"]',
        title: 'Nuevo usuario',
        body: 'Crea un usuario con su rol, áreas y preferencia de guías automáticas.',
      },
      {
        target: '[data-tour="users-list"]',
        title: 'Lista de usuarios',
        body: 'Busca, edita, desactiva o restablece la contraseña de cada usuario.',
      },
    ],
  },
  {
    id: 'roles',
    version: 1,
    route: '/roles',
    permissions: [PERMISSIONS.roles.ver],
    title: 'Roles y permisos',
    description: 'Roles y árbol de permisos.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Roles y permisos',
        body: 'Define qué puede hacer cada rol dentro del panel.',
      },
      {
        target: '[data-tour="page-actions"]',
        title: 'Nuevo rol',
        body: 'Crea un rol y activa solo los permisos necesarios en el árbol por módulos.',
      },
      {
        target: '[data-tour="roles-list"]',
        title: 'Roles existentes',
        body: 'Edita permisos o elimina roles personalizados. El rol Administrador del sistema no se edita.',
      },
    ],
  },
  {
    id: 'configuracion',
    version: 1,
    route: '/configuracion',
    permissions: [PERMISSIONS.configuracion.local.editar],
    title: 'Configuración',
    description: 'Datos del negocio, marca y reglas operativas.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Configuración del local',
        body: 'Ajusta el nombre, marca, IGV, pedidos QR, asistencia y guías automáticas.',
      },
      {
        target: '[data-tour="config-form"]',
        title: 'Formulario de configuración',
        body: 'Modifica los datos del negocio, la marca visible al cliente y las reglas de operación.',
      },
      {
        target: '[data-tour="config-save"]',
        title: 'Guardar cambios',
        body: 'Pulsa Guardar configuración. Cada cambio queda auditado en el historial.',
      },
    ],
  },
  {
    id: 'historial',
    version: 1,
    route: '/historial',
    permissions: [PERMISSIONS.historial.ver],
    title: 'Historial',
    description: 'Auditoría de todas las operaciones del local.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Historial general',
        body: 'Consulta las operaciones sensibles del local con su usuario, fecha y datos clave.',
      },
      {
        target: '[data-tour="page-actions"]',
        title: 'Exportar CSV',
        body: 'Descarga el historial filtrado en CSV para analizarlo o archivarlo.',
      },
      {
        target: '[data-tour="history-filters"]',
        title: 'Filtros',
        body: 'Filtra por rango de fechas, usuario, acción, tipo de entidad, mesa o búsqueda libre.',
      },
      {
        target: '[data-tour="history-list"]',
        title: 'Línea de tiempo',
        body: 'Revisa cada evento registrado. El historial es inmutable: no se edita ni elimina.',
      },
    ],
  },
  {
    id: 'mi-historial',
    version: 1,
    route: '/historial/mio',
    permissions: [PERMISSIONS.historial.verPropio],
    title: 'Mi historial',
    description: 'Tus propias acciones en el sistema.',
    steps: [
      {
        target: '[data-tour="page-header"]',
        title: 'Mi historial',
        body: 'Consulta únicamente las acciones que realizaste con tu usuario.',
      },
      {
        target: '[data-tour="history-filters"]',
        title: 'Filtros personales',
        body: 'Filtra tus acciones por fecha, acción o búsqueda para encontrar un movimiento específico.',
      },
      {
        target: '[data-tour="history-list"]',
        title: 'Tus registros',
        body: 'Cada fila muestra la acción, entidad, fecha y datos asociados.',
      },
    ],
  },
];

export function guidesForUser(
  user: { role: { isSystem: boolean }; permissions: readonly PermissionKey[] } | null,
): GuideDefinition[] {
  if (!user) return [];
  return guides.filter(
    (guide) => user.role.isSystem || guide.permissions.some((key) => user.permissions.includes(key)),
  );
}

export function guideForRoute(route: string): GuideDefinition | null {
  return guides.find((guide) => guide.route === route) ?? null;
}
