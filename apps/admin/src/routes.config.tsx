import {
  BarChart3,
  Bell,
  Boxes,
  CalendarDays,
  ClipboardList,
  Clock3,
  CreditCard,
  History,
  LayoutDashboard,
  LayoutGrid,
  Package,
  Settings,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Users,
  UtensilsCrossed,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { PermissionKey } from '@vintia/shared';
import { PERMISSIONS } from '@vintia/shared';
import type { MeResponse } from './lib/types';
import { AdjustmentsPage } from './pages/AdjustmentsPage';
import { AttendancePage } from './pages/AttendancePage';
import { CashPage } from './pages/CashPage';
import { CatalogPage } from './pages/CatalogPage';
import { ConfigPage } from './pages/ConfigPage';
import { DashboardPage } from './pages/DashboardPage';
import { HistoryPage } from './pages/HistoryPage';
import { MyAttendancePage } from './pages/MyAttendancePage';
import { NotificationsPage } from './pages/NotificationsPage';
import { OrdersPage } from './pages/OrdersPage';
import { ProductsPage } from './pages/ProductsPage';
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
    path: '/asistencia/mi',
    label: 'Mi asistencia',
    group: 'Operación',
    icon: Clock3,
    permissions: [PERMISSIONS.asistencia.verPropia, PERMISSIONS.asistencia.marcar],
    element: <MyAttendancePage />,
  },
  {
    path: '/asistencia',
    label: 'Personal en turno',
    group: 'Operación',
    icon: ClipboardList,
    permissions: [PERMISSIONS.asistencia.verTodos],
    element: <AttendancePage />,
  },
  {
    path: '/turnos',
    label: 'Turnos',
    group: 'Operación',
    icon: CalendarDays,
    permissions: [PERMISSIONS.turnos.gestionar],
    element: <ShiftsPage />,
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
    path: '/avisos',
    label: 'Avisos',
    group: 'Operación',
    icon: Bell,
    permissions: [PERMISSIONS.notificaciones.pedidos.recibir],
    element: <NotificationsPage />,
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
    ],
    element: <CatalogPage />,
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
    path: '/roles',
    label: 'Roles y permisos',
    group: 'Administración',
    icon: ShieldCheck,
    permissions: [PERMISSIONS.roles.ver],
    element: <RolesPage />,
  },
  {
    path: '/configuracion',
    label: 'Configuración',
    group: 'Administración',
    icon: Settings,
    permissions: [PERMISSIONS.configuracion.local.editar],
    element: <ConfigPage />,
  },
  {
    path: '/historial',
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

export function routeAllowed(route: AppRoute, user: MeResponse | null): boolean {
  if (!user) return false;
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
