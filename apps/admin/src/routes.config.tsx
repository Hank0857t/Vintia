import {
  BarChart3,
  Bell,
  Bookmark,
  Boxes,
  Briefcase,
  CalendarDays,
  ClipboardList,
  Clock3,
  Cog,
  CreditCard,
  FileText,
  History,
  LayoutDashboard,
  LayoutGrid,
  Package,
  Palette,
  Ruler,
  Settings,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Tags,
  Truck,
  UserRound,
  Users,
  UtensilsCrossed,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import type { PermissionKey } from '@vintia/shared';
import { PERMISSIONS } from '@vintia/shared';
import { useAuthStore } from './lib/auth-store';
import type { MeResponse } from './lib/types';
import { AdjustmentsPage } from './pages/AdjustmentsPage';
import { AttendancePage } from './pages/AttendancePage';
import { CashPage } from './pages/CashPage';
import { ComprobantesPage } from './pages/ComprobantesPage';
import {
  AreasPage,
  BrandsPage,
  CatalogRedirect,
  CategoriesPage,
  SuppliersPage,
  UnitsPage,
  WorkAreasPage,
} from './pages/CatalogPage';
import { ConfigPage } from './pages/ConfigPage';
import { DashboardPage } from './pages/DashboardPage';
import { FiadosPage } from './pages/FiadosPage';
import { HistoryPage } from './pages/HistoryPage';
import { MostradorPage } from './pages/MostradorPage';
import { MyAttendancePage } from './pages/MyAttendancePage';
import { NotificationsPage } from './pages/NotificationsPage';
import { OrdersPage } from './pages/OrdersPage';
import { ProductsPage } from './pages/ProductsPage';
import { ProfilePage } from './pages/ProfilePage';
import { PurchasesPage } from './pages/PurchasesPage';
import { RolesPage } from './pages/RolesPage';
import { ShiftsPage } from './pages/ShiftsPage';
import { StockPage } from './pages/StockPage';
import { TableDetailPage } from './pages/TableDetailPage';
import { TablesPage } from './pages/TablesPage';
import { UsersPage } from './pages/UsersPage';

export interface AppRoute {
  path: string;
  label: string;
  group: string;
  icon: LucideIcon;
  /** La ruta es accesible si el usuario tiene al menos uno de estos permisos. */
  permissions: readonly PermissionKey[];
  element: ReactNode;
  /** No aparece en el menú lateral (p. ej. detalle). */
  hidden?: boolean;
  /** Subrutas que se despliegan bajo esta entrada del menú. */
  children?: readonly AppRoute[];
}

function FirstChildRedirect({ parent }: { parent: string }): React.JSX.Element {
  const user = useAuthStore((state) => state.user);
  const group = appRoutes.find((route) => route.path === parent);
  const child = group?.children?.find((route) => routeAllowed(route, user));
  return <Navigate to={child?.path ?? '/403'} replace />;
}

export const appRoutes: readonly AppRoute[] = [
  {
    path: '/dashboard',
    label: 'Dashboard',
    group: 'General',
    icon: LayoutDashboard,
    permissions: [PERMISSIONS.dashboard.estadisticas.ver],
    element: <DashboardPage />,
  },
  {
    path: '/personal',
    label: 'Personal',
    group: 'Operación',
    icon: UserRound,
    permissions: [
      PERMISSIONS.asistencia.verPropia,
      PERMISSIONS.asistencia.marcar,
      PERMISSIONS.asistencia.verTodos,
      PERMISSIONS.turnos.gestionar,
      PERMISSIONS.usuarios.areasTrabajo.ver,
    ],
    element: <FirstChildRedirect parent="/personal" />,
    children: [
      {
        path: '/personal/mi-asistencia',
        label: 'Mi asistencia',
        group: 'Operación',
        icon: Clock3,
        permissions: [PERMISSIONS.asistencia.verPropia, PERMISSIONS.asistencia.marcar],
        element: <MyAttendancePage />,
      },
      {
        path: '/personal/en-turno',
        label: 'Personal en turno',
        group: 'Operación',
        icon: ClipboardList,
        permissions: [PERMISSIONS.asistencia.verTodos],
        element: <AttendancePage />,
      },
      {
        path: '/personal/turnos',
        label: 'Turnos',
        group: 'Operación',
        icon: CalendarDays,
        permissions: [PERMISSIONS.turnos.gestionar],
        element: <ShiftsPage />,
      },
      {
        path: '/personal/areas-trabajo',
        label: 'Áreas de trabajo',
        group: 'Operación',
        icon: Briefcase,
        permissions: [PERMISSIONS.usuarios.areasTrabajo.ver],
        element: <WorkAreasPage />,
      },
    ],
  },
  {
    path: '/caja',
    label: 'Caja',
    group: 'Operación',
    icon: Wallet,
    permissions: [
      PERMISSIONS.caja.movimientos.ver,
      PERMISSIONS.caja.apertura.ejecutar,
      PERMISSIONS.caja.cierre.ejecutar,
    ],
    element: <CashPage />,
  },
  {
    path: '/mesas',
    label: 'Mesas',
    group: 'Salón',
    icon: LayoutGrid,
    permissions: [PERMISSIONS.mesas.ver],
    element: <TablesPage />,
  },
  {
    path: '/mostrador',
    label: 'Mostrador',
    group: 'Salón',
    icon: ShoppingCart,
    permissions: [
      PERMISSIONS.mostrador.vender,
      PERMISSIONS.mesas.cuentas.cobrar,
    ],
    element: <MostradorPage />,
  },
  {
    path: '/fiados',
    label: 'Deudas',
    group: 'Salón',
    icon: CreditCard,
    permissions: [
      PERMISSIONS.fiados.ver,
      PERMISSIONS.fiados.clientes.ver,
      PERMISSIONS.fiados.autorizar,
      PERMISSIONS.fiados.cobrar,
      PERMISSIONS.fiados.clientes.gestionar,
    ],
    element: <FiadosPage />,
  },
  {
    path: '/comprobantes',
    label: 'Comprobantes',
    group: 'Salón',
    icon: FileText,
    permissions: [PERMISSIONS.facturacion.ver],
    element: <ComprobantesPage />,
  },
  {
    path: '/pedidos',
    label: 'Pedidos',
    group: 'Salón',
    icon: UtensilsCrossed,
    permissions: [
      PERMISSIONS.mesas.pedidos.aceptar,
      PERMISSIONS.mesas.pedidos.confirmar,
      PERMISSIONS.notificaciones.pedidos.recibir,
    ],
    element: <OrdersPage />,
  },
  {
    path: '/inventario/productos',
    label: 'Productos',
    group: 'Inventario',
    icon: Package,
    permissions: [PERMISSIONS.inventario.productos.ver],
    element: <ProductsPage />,
  },
  {
    path: '/inventario/stock',
    label: 'Stock',
    group: 'Inventario',
    icon: Boxes,
    permissions: [PERMISSIONS.inventario.stock.ver],
    element: <StockPage />,
  },
  {
    path: '/inventario/compras',
    label: 'Compras',
    group: 'Inventario',
    icon: ShoppingCart,
    permissions: [PERMISSIONS.inventario.compras.ver],
    element: <PurchasesPage />,
  },
  {
    path: '/inventario/ajustes',
    label: 'Ajustes de stock',
    group: 'Inventario',
    icon: SlidersHorizontal,
    permissions: [PERMISSIONS.inventario.ajustes.ver],
    element: <AdjustmentsPage />,
  },
  {
    path: '/inventario/catalogo',
    label: 'Catálogo',
    group: 'Inventario',
    icon: BarChart3,
    permissions: [
      PERMISSIONS.inventario.categorias.ver,
      PERMISSIONS.inventario.marcas.ver,
      PERMISSIONS.inventario.proveedores.ver,
      PERMISSIONS.inventario.areas.ver,
      PERMISSIONS.inventario.unidades.ver,
    ],
    element: <CatalogRedirect />,
    children: [
      {
        path: '/inventario/catalogo/categorias',
        label: 'Categorías',
        group: 'Inventario',
        icon: Tags,
        permissions: [PERMISSIONS.inventario.categorias.ver],
        element: <CategoriesPage />,
      },
      {
        path: '/inventario/catalogo/marcas',
        label: 'Marcas',
        group: 'Inventario',
        icon: Bookmark,
        permissions: [PERMISSIONS.inventario.marcas.ver],
        element: <BrandsPage />,
      },
      {
        path: '/inventario/catalogo/proveedores',
        label: 'Proveedores',
        group: 'Inventario',
        icon: Truck,
        permissions: [PERMISSIONS.inventario.proveedores.ver],
        element: <SuppliersPage />,
      },
      {
        path: '/inventario/catalogo/areas',
        label: 'Áreas de preparación',
        group: 'Inventario',
        icon: Palette,
        permissions: [PERMISSIONS.inventario.areas.ver],
        element: <AreasPage />,
      },
      {
        path: '/inventario/catalogo/unidades',
        label: 'Unidades de medida',
        group: 'Inventario',
        icon: Ruler,
        permissions: [PERMISSIONS.inventario.unidades.ver],
        element: <UnitsPage />,
      },
    ],
  },
  {
    path: '/usuarios',
    label: 'Usuarios',
    group: 'Administración',
    icon: Users,
    permissions: [PERMISSIONS.usuarios.ver],
    element: <UsersPage />,
  },
  {
    path: '/sistema',
    label: 'Sistema',
    group: 'Administración',
    icon: Cog,
    permissions: [
      PERMISSIONS.notificaciones.pedidos.recibir,
      PERMISSIONS.configuracion.local.editar,
      PERMISSIONS.roles.ver,
    ],
    element: <FirstChildRedirect parent="/sistema" />,
    children: [
      {
        path: '/sistema/avisos',
        label: 'Avisos',
        group: 'Administración',
        icon: Bell,
        permissions: [PERMISSIONS.notificaciones.pedidos.recibir],
        element: <NotificationsPage />,
      },
      {
        path: '/sistema/configuracion',
        label: 'Configuración',
        group: 'Administración',
        icon: Settings,
        permissions: [PERMISSIONS.configuracion.local.editar],
        element: <ConfigPage />,
      },
      {
        path: '/sistema/roles',
        label: 'Roles y permisos',
        group: 'Administración',
        icon: ShieldCheck,
        permissions: [PERMISSIONS.roles.ver],
        element: <RolesPage />,
      },
    ],
  },
  {
    path: '/historial',
    label: 'Historial',
    group: 'Auditoría',
    icon: History,
    permissions: [PERMISSIONS.historial.ver, PERMISSIONS.historial.verPropio],
    element: <FirstChildRedirect parent="/historial" />,
    children: [
      {
        path: '/historial/general',
        label: 'Historial',
        group: 'Auditoría',
        icon: History,
        permissions: [PERMISSIONS.historial.ver],
        element: <HistoryPage />,
      },
      {
        path: '/historial/mio',
        label: 'Mi historial',
        group: 'Auditoría',
        icon: History,
        permissions: [PERMISSIONS.historial.verPropio],
        element: <HistoryPage mine />,
      },
    ],
  },
  {
    path: '/asistencia/mi',
    label: 'Mi asistencia',
    group: 'Operación',
    icon: Clock3,
    permissions: [PERMISSIONS.asistencia.verPropia, PERMISSIONS.asistencia.marcar],
    element: <Navigate to="/personal/mi-asistencia" replace />,
    hidden: true,
  },
  {
    path: '/asistencia',
    label: 'Personal en turno',
    group: 'Operación',
    icon: ClipboardList,
    permissions: [PERMISSIONS.asistencia.verTodos],
    element: <Navigate to="/personal/en-turno" replace />,
    hidden: true,
  },
  {
    path: '/turnos',
    label: 'Turnos',
    group: 'Operación',
    icon: CalendarDays,
    permissions: [PERMISSIONS.turnos.gestionar],
    element: <Navigate to="/personal/turnos" replace />,
    hidden: true,
  },
  {
    path: '/avisos',
    label: 'Avisos',
    group: 'Administración',
    icon: Bell,
    permissions: [PERMISSIONS.notificaciones.pedidos.recibir],
    element: <Navigate to="/sistema/avisos" replace />,
    hidden: true,
  },
  {
    path: '/configuracion',
    label: 'Configuración',
    group: 'Administración',
    icon: Settings,
    permissions: [PERMISSIONS.configuracion.local.editar],
    element: <Navigate to="/sistema/configuracion" replace />,
    hidden: true,
  },
  {
    path: '/roles',
    label: 'Roles y permisos',
    group: 'Administración',
    icon: ShieldCheck,
    permissions: [PERMISSIONS.roles.ver],
    element: <Navigate to="/sistema/roles" replace />,
    hidden: true,
  },
  {
    path: '/perfil',
    label: 'Mi perfil',
    group: 'General',
    icon: UserRound,
    permissions: [],
    element: <ProfilePage />,
    hidden: true,
  },
  {
    path: '/mesas/:id',
    label: 'Detalle de mesa',
    group: 'Salón',
    icon: CreditCard,
    permissions: [PERMISSIONS.mesas.ver],
    element: <TableDetailPage />,
    hidden: true,
  },
];

/** Rutas planas (padres + subrutas) para registrar en el router. */
export const allAppRoutes: readonly AppRoute[] = appRoutes.flatMap((route) => [
  route,
  ...(route.children ?? []),
]);

export function routeAllowed(route: AppRoute, user: MeResponse | null): boolean {
  if (!user) return false;
  if (route.permissions.length === 0) return true;
  if (user.role.isSystem) return true;
  return route.permissions.some((permission) => user.permissions.includes(permission));
}

/** Primera ruta protegida visible para el usuario (redirección tras login/raíz). */
export function firstAccessibleRoute(user: MeResponse): string | null {
  const route = appRoutes.find((item) => !item.hidden && routeAllowed(item, user));
  return route?.path ?? null;
}

export function navGroups(user: MeResponse): Array<{ group: string; routes: AppRoute[] }> {
  const groups: Array<{ group: string; routes: AppRoute[] }> = [];
  for (const route of appRoutes) {
    if (route.hidden || !routeAllowed(route, user)) continue;
    let entry = groups.find((item) => item.group === route.group);
    if (!entry) {
      entry = { group: route.group, routes: [] };
      groups.push(entry);
    }
    entry.routes.push(route);
  }
  return groups;
}
