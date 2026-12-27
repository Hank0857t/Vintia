/**
 * Catálogo de permisos de Vintia.
 *
 * - `PERMISSIONS`: claves hoja (acciones) organizadas por módulo. Es la fuente
 *   de verdad para usar en el backend (`@RequirePermissions`) y el frontend
 *   (`can`, `<Can>`, rutas y guías).
 * - `PERMISSION_TREE`: árbol completo (módulos, submódulos y acciones) que el
 *   seed vuelca a la tabla `Permission` y que la pantalla de roles muestra.
 *
 * Los nodos padre son solo agrupadores; en `RolePermission` únicamente se
 * guardan permisos hoja.
 */

export const PERMISSIONS = {
  dashboard: {
    estadisticas: {
      ver: 'dashboard.estadisticas.ver',
    },
  },
  inventario: {
    productos: {
      ver: 'inventario.productos.ver',
      crear: 'inventario.productos.crear',
      editar: 'inventario.productos.editar',
      eliminar: 'inventario.productos.eliminar',
    },
    categorias: {
      ver: 'inventario.categorias.ver',
      gestionar: 'inventario.categorias.gestionar',
    },
    marcas: {
      ver: 'inventario.marcas.ver',
      gestionar: 'inventario.marcas.gestionar',
    },
    proveedores: {
      ver: 'inventario.proveedores.ver',
      gestionar: 'inventario.proveedores.gestionar',
    },
    areas: {
      ver: 'inventario.areas.ver',
      gestionar: 'inventario.areas.gestionar',
    },
    unidades: {
      ver: 'inventario.unidades.ver',
      gestionar: 'inventario.unidades.gestionar',
    },
    compras: {
      ver: 'inventario.compras.ver',
      crear: 'inventario.compras.crear',
      anular: 'inventario.compras.anular',
    },
    stock: {
      ver: 'inventario.stock.ver',
    },
    ajustes: {
      ver: 'inventario.ajustes.ver',
      crear: 'inventario.ajustes.crear',
    },
  },
  caja: {
    apertura: {
      ejecutar: 'caja.apertura.ejecutar',
    },
    cierre: {
      ejecutar: 'caja.cierre.ejecutar',
    },
    movimientos: {
      ver: 'caja.movimientos.ver',
      crear: 'caja.movimientos.crear',
    },
  },
  mesas: {
    ver: 'mesas.ver',
    gestionar: 'mesas.gestionar',
    sesiones: {
      abrir: 'mesas.sesiones.abrir',
      cerrar: 'mesas.sesiones.cerrar',
    },
    qr: {
      generar: 'mesas.qr.generar',
    },
    pedidos: {
      registrar: 'mesas.pedidos.registrar',
      confirmar: 'mesas.pedidos.confirmar',
      aceptar: 'mesas.pedidos.aceptar',
      liberar: 'mesas.pedidos.liberar',
      reasignar: 'mesas.pedidos.reasignar',
      entregar: 'mesas.pedidos.entregar',
      revertirEntrega: 'mesas.pedidos.revertir_entrega',
      anular: 'mesas.pedidos.anular',
    },
    cuentas: {
      dividir: 'mesas.cuentas.dividir',
      moverItems: 'mesas.cuentas.mover_items',
      cobrar: 'mesas.cuentas.cobrar',
    },
  },
  notificaciones: {
    pedidos: {
      recibir: 'notificaciones.pedidos.recibir',
    },
  },
  mostrador: {
    vender: 'mostrador.vender',
    anular: 'mostrador.anular',
  },
  descuentos: {
    aplicar: 'descuentos.aplicar',
  },
  fiados: {
    ver: 'fiados.ver',
    autorizar: 'fiados.autorizar',
    cobrar: 'fiados.cobrar',
    clientes: {
      ver: 'fiados.clientes.ver',
      gestionar: 'fiados.clientes.gestionar',
    },
  },
  facturacion: {
    ver: 'facturacion.ver',
    emitir: 'facturacion.emitir',
  },
  asistencia: {
    marcar: 'asistencia.marcar',
    verPropia: 'asistencia.ver_propia',
    verTodos: 'asistencia.ver_todos',
    corregir: 'asistencia.corregir',
    exportar: 'asistencia.exportar',
    qrPantalla: 'asistencia.qr_pantalla',
  },
  turnos: {
    gestionar: 'turnos.gestionar',
  },
  historial: {
    ver: 'historial.ver',
    verPropio: 'historial.ver_propio',
    exportar: 'historial.exportar',
  },
  usuarios: {
    ver: 'usuarios.ver',
    crear: 'usuarios.crear',
    editar: 'usuarios.editar',
    desactivar: 'usuarios.desactivar',
    areasTrabajo: {
      ver: 'usuarios.areas_trabajo.ver',
      gestionar: 'usuarios.areas_trabajo.gestionar',
    },
  },
  roles: {
    ver: 'roles.ver',
    crear: 'roles.crear',
    editar: 'roles.editar',
    eliminar: 'roles.eliminar',
  },
  configuracion: {
    local: {
      editar: 'configuracion.local.editar',
    },
  },
} as const;

type LeafValues<T> = T extends string
  ? T
  : { [K in keyof T]: LeafValues<T[K]> }[keyof T];

/** Unión de todas las claves de permisos hoja (acciones). */
export type PermissionKey = LeafValues<typeof PERMISSIONS>;

export interface PermissionTreeNode {
  /** Clave única del nodo. Para hojas coincide con PermissionKey. */
  readonly key: string;
  /** Nombre visible en la interfaz de roles. */
  readonly name: string;
  readonly children?: readonly PermissionTreeNode[];
}

/**
 * Árbol inicial de permisos. Los nodos con hijos son agrupadores; los nodos
 * sin hijos son acciones (hojas) que se guardan en RolePermission.
 */
export const PERMISSION_TREE: readonly PermissionTreeNode[] = [
  {
    key: 'dashboard',
    name: 'Dashboard',
    children: [
      {
        key: PERMISSIONS.dashboard.estadisticas.ver,
        name: 'Ver estadísticas',
      },
    ],
  },
  {
    key: 'inventario',
    name: 'Inventario',
    children: [
      {
        key: 'inventario.productos',
        name: 'Productos',
        children: [
          { key: PERMISSIONS.inventario.productos.ver, name: 'Ver productos' },
          { key: PERMISSIONS.inventario.productos.crear, name: 'Crear productos' },
          { key: PERMISSIONS.inventario.productos.editar, name: 'Editar productos' },
          { key: PERMISSIONS.inventario.productos.eliminar, name: 'Eliminar productos' },
        ],
      },
      {
        key: 'inventario.categorias',
        name: 'Categorías',
        children: [
          { key: PERMISSIONS.inventario.categorias.ver, name: 'Ver categorías' },
          { key: PERMISSIONS.inventario.categorias.gestionar, name: 'Gestionar categorías' },
        ],
      },
      {
        key: 'inventario.marcas',
        name: 'Marcas',
        children: [
          { key: PERMISSIONS.inventario.marcas.ver, name: 'Ver marcas' },
          { key: PERMISSIONS.inventario.marcas.gestionar, name: 'Gestionar marcas' },
        ],
      },
      {
        key: 'inventario.proveedores',
        name: 'Proveedores',
        children: [
          { key: PERMISSIONS.inventario.proveedores.ver, name: 'Ver proveedores' },
          { key: PERMISSIONS.inventario.proveedores.gestionar, name: 'Gestionar proveedores' },
        ],
      },
      {
        key: 'inventario.areas',
        name: 'Áreas de preparación',
        children: [
          { key: PERMISSIONS.inventario.areas.ver, name: 'Ver áreas' },
          { key: PERMISSIONS.inventario.areas.gestionar, name: 'Gestionar áreas' },
        ],
      },
      {
        key: 'inventario.unidades',
        name: 'Unidades de medida',
        children: [
          { key: PERMISSIONS.inventario.unidades.ver, name: 'Ver unidades de medida' },
          { key: PERMISSIONS.inventario.unidades.gestionar, name: 'Gestionar unidades de medida' },
        ],
      },
      {
        key: 'inventario.compras',
        name: 'Compras',
        children: [
          { key: PERMISSIONS.inventario.compras.ver, name: 'Ver compras' },
          { key: PERMISSIONS.inventario.compras.crear, name: 'Registrar compras' },
          { key: PERMISSIONS.inventario.compras.anular, name: 'Anular compras' },
        ],
      },
      {
        key: 'inventario.stock',
        name: 'Stock',
        children: [
          { key: PERMISSIONS.inventario.stock.ver, name: 'Ver stock' },
          {
            key: 'inventario.ajustes',
            name: 'Ajustes de stock',
            children: [
              { key: PERMISSIONS.inventario.ajustes.ver, name: 'Ver ajustes de stock' },
              { key: PERMISSIONS.inventario.ajustes.crear, name: 'Crear ajustes de stock' },
            ],
          },
        ],
      },
    ],
  },
  {
    key: 'caja',
    name: 'Caja',
    children: [
      {
        key: 'caja.apertura',
        name: 'Apertura',
        children: [
          { key: PERMISSIONS.caja.apertura.ejecutar, name: 'Abrir caja' },
        ],
      },
      {
        key: 'caja.cierre',
        name: 'Cierre',
        children: [
          { key: PERMISSIONS.caja.cierre.ejecutar, name: 'Cerrar caja' },
        ],
      },
      {
        key: 'caja.movimientos',
        name: 'Movimientos',
        children: [
          { key: PERMISSIONS.caja.movimientos.ver, name: 'Ver movimientos de caja' },
          { key: PERMISSIONS.caja.movimientos.crear, name: 'Registrar ingresos y egresos' },
        ],
      },
    ],
  },
  {
    key: 'mesas',
    name: 'Mesas',
    children: [
      { key: PERMISSIONS.mesas.ver, name: 'Ver mesas' },
      { key: PERMISSIONS.mesas.gestionar, name: 'Gestionar mesas' },
      {
        key: 'mesas.sesiones',
        name: 'Sesiones',
        children: [
          { key: PERMISSIONS.mesas.sesiones.abrir, name: 'Abrir mesa (sesión)' },
          { key: PERMISSIONS.mesas.sesiones.cerrar, name: 'Cerrar mesa (sesión)' },
        ],
      },
      {
        key: 'mesas.qr',
        name: 'Códigos QR',
        children: [
          { key: PERMISSIONS.mesas.qr.generar, name: 'Generar o regenerar QR' },
        ],
      },
      {
        key: 'mesas.pedidos',
        name: 'Pedidos',
        children: [
          { key: PERMISSIONS.mesas.pedidos.registrar, name: 'Registrar pedidos' },
          { key: PERMISSIONS.mesas.pedidos.confirmar, name: 'Confirmar pedidos de clientes' },
          { key: PERMISSIONS.mesas.pedidos.aceptar, name: 'Aceptar pedidos' },
          { key: PERMISSIONS.mesas.pedidos.liberar, name: 'Liberar pedidos' },
          { key: PERMISSIONS.mesas.pedidos.reasignar, name: 'Reasignar pedidos' },
          { key: PERMISSIONS.mesas.pedidos.entregar, name: 'Entregar pedidos' },
          { key: PERMISSIONS.mesas.pedidos.revertirEntrega, name: 'Revertir entrega' },
          { key: PERMISSIONS.mesas.pedidos.anular, name: 'Anular pedidos' },
        ],
      },
      {
        key: 'mesas.cuentas',
        name: 'Cuentas',
        children: [
          { key: PERMISSIONS.mesas.cuentas.dividir, name: 'Dividir cuentas' },
          { key: PERMISSIONS.mesas.cuentas.moverItems, name: 'Mover ítems entre cuentas' },
          { key: PERMISSIONS.mesas.cuentas.cobrar, name: 'Cobrar cuentas' },
        ],
      },
    ],
  },
  {
    key: 'mostrador',
    name: 'Mostrador',
    children: [
      {
        key: 'mostrador.ventas',
        name: 'Ventas',
        children: [
          { key: PERMISSIONS.mostrador.vender, name: 'Registrar ventas de mostrador' },
          { key: PERMISSIONS.mostrador.anular, name: 'Anular ventas de mostrador' },
        ],
      },
    ],
  },
  {
    key: 'descuentos',
    name: 'Descuentos',
    children: [
      {
        key: PERMISSIONS.descuentos.aplicar,
        name: 'Aplicar descuentos en cuentas',
      },
    ],
  },
  {
    key: 'fiados',
    name: 'Deudas y clientes',
    children: [
      {
        key: 'fiados.cuentas',
        name: 'Cuentas por cobrar',
        children: [
          { key: PERMISSIONS.fiados.ver, name: 'Ver deudas y saldos' },
          { key: PERMISSIONS.fiados.autorizar, name: 'Autorizar fiados' },
          { key: PERMISSIONS.fiados.cobrar, name: 'Registrar abonos' },
        ],
      },
      {
        key: 'fiados.clientes',
        name: 'Clientes',
        children: [
          { key: PERMISSIONS.fiados.clientes.ver, name: 'Ver clientes' },
          { key: PERMISSIONS.fiados.clientes.gestionar, name: 'Gestionar clientes' },
        ],
      },
    ],
  },
  {
    key: 'facturacion',
    name: 'Facturación electrónica',
    children: [
      { key: PERMISSIONS.facturacion.ver, name: 'Ver comprobantes y ventas para SUNAT' },
      { key: PERMISSIONS.facturacion.emitir, name: 'Emitir comprobantes, reintentar y descartar' },
    ],
  },
  {
    key: 'notificaciones',
    name: 'Notificaciones',
    children: [
      {
        key: 'notificaciones.pedidos',
        name: 'Pedidos',
        children: [
          {
            key: PERMISSIONS.notificaciones.pedidos.recibir,
            name: 'Recibir notificaciones de pedidos',
          },
        ],
      },
    ],
  },
  {
    key: 'asistencia_turnos',
    name: 'Asistencia y turnos',
    children: [
      {
        key: 'asistencia',
        name: 'Asistencia',
        children: [
          { key: PERMISSIONS.asistencia.marcar, name: 'Marcar asistencia' },
          { key: PERMISSIONS.asistencia.verPropia, name: 'Ver mi asistencia' },
          { key: PERMISSIONS.asistencia.verTodos, name: 'Ver asistencia de todos' },
          { key: PERMISSIONS.asistencia.corregir, name: 'Corregir asistencia' },
          { key: PERMISSIONS.asistencia.exportar, name: 'Exportar asistencia' },
          {
            key: PERMISSIONS.asistencia.qrPantalla,
            name: 'Ver pantalla del QR de asistencia',
          },
        ],
      },
      {
        key: 'turnos',
        name: 'Turnos',
        children: [
          { key: PERMISSIONS.turnos.gestionar, name: 'Gestionar turnos' },
        ],
      },
    ],
  },
  {
    key: 'historial',
    name: 'Historial',
    children: [
      { key: PERMISSIONS.historial.ver, name: 'Ver historial general' },
      { key: PERMISSIONS.historial.verPropio, name: 'Ver mi historial' },
      { key: PERMISSIONS.historial.exportar, name: 'Exportar historial' },
    ],
  },
  {
    key: 'usuarios_roles',
    name: 'Usuarios y roles',
    children: [
      {
        key: 'usuarios',
        name: 'Usuarios',
        children: [
          { key: PERMISSIONS.usuarios.ver, name: 'Ver usuarios' },
          { key: PERMISSIONS.usuarios.crear, name: 'Crear usuarios' },
          { key: PERMISSIONS.usuarios.editar, name: 'Editar usuarios' },
          { key: PERMISSIONS.usuarios.desactivar, name: 'Desactivar usuarios' },
        ],
      },
      {
        key: 'usuarios.areas_trabajo',
        name: 'Áreas de trabajo',
        children: [
          { key: PERMISSIONS.usuarios.areasTrabajo.ver, name: 'Ver áreas de trabajo' },
          {
            key: PERMISSIONS.usuarios.areasTrabajo.gestionar,
            name: 'Gestionar áreas de trabajo',
          },
        ],
      },
      {
        key: 'roles',
        name: 'Roles',
        children: [
          { key: PERMISSIONS.roles.ver, name: 'Ver roles' },
          { key: PERMISSIONS.roles.crear, name: 'Crear roles' },
          { key: PERMISSIONS.roles.editar, name: 'Editar roles' },
          { key: PERMISSIONS.roles.eliminar, name: 'Eliminar roles' },
        ],
      },
    ],
  },
  {
    key: 'configuracion',
    name: 'Configuración',
    children: [
      {
        key: 'configuracion.local',
        name: 'Local',
        children: [
          {
            key: PERMISSIONS.configuracion.local.editar,
            name: 'Editar configuración del local',
          },
        ],
      },
    ],
  },
];

export interface FlatPermissionNode {
  readonly key: string;
  readonly name: string;
  readonly parentKey: string | null;
  readonly sortOrder: number;
  readonly isLeaf: boolean;
}

/**
 * Recorre el árbol en preorden (padre antes que hijos). El seed usa este orden
 * para insertar los nodos y resolver `parentId` sin consultas adicionales.
 */
export function flattenPermissionTree(
  tree: readonly PermissionTreeNode[] = PERMISSION_TREE,
): FlatPermissionNode[] {
  const result: FlatPermissionNode[] = [];

  const walk = (nodes: readonly PermissionTreeNode[], parentKey: string | null): void => {
    nodes.forEach((node, index) => {
      const hasChildren = Array.isArray(node.children) && node.children.length > 0;
      result.push({
        key: node.key,
        name: node.name,
        parentKey,
        sortOrder: index,
        isLeaf: !hasChildren,
      });
      if (node.children && node.children.length > 0) {
        walk(node.children, node.key);
      }
    });
  };

  walk(tree, null);
  return result;
}

/** Claves de permisos hoja en el orden del árbol. */
export const PERMISSION_LEAF_KEYS: readonly PermissionKey[] = flattenPermissionTree()
  .filter((node) => node.isLeaf)
  .map((node) => node.key as PermissionKey);

const leafKeySet = new Set<string>(PERMISSION_LEAF_KEYS);

/** Valida que una cadena sea una clave de permiso hoja conocida. */
export function isPermissionKey(value: string): value is PermissionKey {
  return leafKeySet.has(value);
}
