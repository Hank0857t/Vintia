import {
  Bell,
  Bookmark,
  Briefcase,
  CalendarDays,
  ClipboardList,
  Clock3,
  History,
  Palette,
  Ruler,
  Settings,
  ShieldCheck,
  Tags,
  Truck,
  type LucideIcon,
} from 'lucide-react';
import { PERMISSIONS, type PermissionKey } from '@vintia/shared';

export interface NavSectionTab {
  path: string;
  label: string;
  icon: LucideIcon;
  permissions: readonly PermissionKey[];
}

export interface NavSection {
  path: string;
  label: string;
  tabs: readonly NavSectionTab[];
}

/** Secciones con subrutas y pestañas; el menú lateral las despliega con los mismos hijos. */
export const NAV_SECTIONS: readonly NavSection[] = [
  {
    path: '/inventario/catalogo',
    label: 'Catálogo',
    tabs: [
      {
        path: '/inventario/catalogo/categorias',
        label: 'Categorías',
        icon: Tags,
        permissions: [PERMISSIONS.inventario.categorias.ver],
      },
      {
        path: '/inventario/catalogo/marcas',
        label: 'Marcas',
        icon: Bookmark,
        permissions: [PERMISSIONS.inventario.marcas.ver],
      },
      {
        path: '/inventario/catalogo/proveedores',
        label: 'Proveedores',
        icon: Truck,
        permissions: [PERMISSIONS.inventario.proveedores.ver],
      },
      {
        path: '/inventario/catalogo/areas',
        label: 'Áreas de preparación',
        icon: Palette,
        permissions: [PERMISSIONS.inventario.areas.ver],
      },
      {
        path: '/inventario/catalogo/unidades',
        label: 'Unidades de medida',
        icon: Ruler,
        permissions: [PERMISSIONS.inventario.unidades.ver],
      },
    ],
  },
  {
    path: '/personal',
    label: 'Personal',
    tabs: [
      {
        path: '/personal/mi-asistencia',
        label: 'Mi asistencia',
        icon: Clock3,
        permissions: [PERMISSIONS.asistencia.verPropia, PERMISSIONS.asistencia.marcar],
      },
      {
        path: '/personal/en-turno',
        label: 'Personal en turno',
        icon: ClipboardList,
        permissions: [PERMISSIONS.asistencia.verTodos],
      },
      {
        path: '/personal/turnos',
        label: 'Turnos',
        icon: CalendarDays,
        permissions: [PERMISSIONS.turnos.gestionar],
      },
      {
        path: '/personal/areas-trabajo',
        label: 'Áreas de trabajo',
        icon: Briefcase,
        permissions: [PERMISSIONS.usuarios.areasTrabajo.ver],
      },
    ],
  },
  {
    path: '/sistema',
    label: 'Sistema',
    tabs: [
      {
        path: '/sistema/avisos',
        label: 'Avisos',
        icon: Bell,
        permissions: [PERMISSIONS.notificaciones.pedidos.recibir],
      },
      {
        path: '/sistema/configuracion',
        label: 'Configuración',
        icon: Settings,
        permissions: [PERMISSIONS.configuracion.local.editar],
      },
      {
        path: '/sistema/roles',
        label: 'Roles y permisos',
        icon: ShieldCheck,
        permissions: [PERMISSIONS.roles.ver],
      },
    ],
  },
  {
    path: '/historial',
    label: 'Historial',
    tabs: [
      {
        path: '/historial/general',
        label: 'Historial',
        icon: History,
        permissions: [PERMISSIONS.historial.ver],
      },
      {
        path: '/historial/mio',
        label: 'Mi historial',
        icon: History,
        permissions: [PERMISSIONS.historial.verPropio],
      },
    ],
  },
];
