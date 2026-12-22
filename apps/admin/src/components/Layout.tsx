import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, LogOut, Menu, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { io } from 'socket.io-client';
import { toast } from 'sonner';
import { PERMISSIONS } from '@vintia/shared';
import { useAuthStore } from '../lib/auth-store';
import { api, logout, refreshMe } from '../lib/api';
import { playChime, primeAudio } from '../lib/notifications';
import { usePermissions } from '../lib/permissions';
import type { OrderListResponse } from '../lib/types';
import { appRoutes, navGroups, routeAllowed } from '../routes.config';
import { cn } from '../lib/cn';
import { Button } from './ui';
import { GuideHelp } from './GuideHelp';
import { GuideHost } from './GuideHost';
import { ThemeToggle } from './ThemeToggle';
import { useGuidesStore } from '../lib/guides-store';

interface NotificationPayload {
  title: string;
  body: string;
  data?: { url?: string };
}

function isNotificationPayload(value: unknown): value is NotificationPayload {
  if (typeof value !== 'object' || value === null) return false;
  if (!('title' in value) || !('body' in value)) return false;
  const record = value as { title?: unknown; body?: unknown; data?: unknown };
  if (typeof record.title !== 'string' || typeof record.body !== 'string') return false;
  if (record.data !== undefined) {
    if (typeof record.data !== 'object' || record.data === null) return false;
    if ('url' in record.data) {
      const url = (record.data as { url?: unknown }).url;
      if (url !== undefined && typeof url !== 'string') return false;
    }
  }
  return true;
}

const ORDER_REALTIME_EVENTS = [
  'order.item.confirmation_requested',
  'order.item.confirmed',
  'order.item.created',
  'order.item.accepted',
  'order.item.released',
  'order.item.reassigned',
  'order.item.preparing',
  'order.item.ready',
  'order.item.delivered',
  'order.item.delivery_reverted',
  'order.item.cancelled',
  'table.session.opened',
  'table.session.closed',
  'check.paid',
];

export function Layout(): React.JSX.Element {
  const user = useAuthStore((state) => state.user);
  const accessToken = useAuthStore((state) => state.accessToken);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [expandedMenus, setExpandedMenus] = useState<Record<string, boolean>>({});

  const ordersRoute = appRoutes.find((route) => route.path === '/pedidos');
  const canSeeOrders = Boolean(
    user && ordersRoute && !ordersRoute.hidden && routeAllowed(ordersRoute, user),
  );
  const ordersCountQuery = useQuery({
    queryKey: ['orders', 'count', 'PENDIENTE'],
    queryFn: () => api<OrderListResponse>('/pedidos?status=PENDIENTE&page=1&pageSize=1'),
    enabled: Boolean(accessToken && canSeeOrders),
    staleTime: 10_000,
    refetchInterval: 30_000,
  });
  const confirmCountQuery = useQuery({
    queryKey: ['orders', 'count', 'POR_CONFIRMAR'],
    queryFn: () => api<OrderListResponse>('/pedidos?status=POR_CONFIRMAR&page=1&pageSize=1'),
    enabled: Boolean(accessToken && canSeeOrders && can(PERMISSIONS.mesas.pedidos.confirmar)),
    staleTime: 10_000,
    refetchInterval: 30_000,
  });
  const pendingCount = (ordersCountQuery.data?.total ?? 0) + (confirmCountQuery.data?.total ?? 0);

  useEffect(() => {
    if (!accessToken) return undefined;
    const socket = io({ auth: { token: accessToken }, transports: ['websocket', 'polling'] });
    const onOrderEvent = (eventName: string) => (): void => {
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['session'] });
      void queryClient.invalidateQueries({ queryKey: ['tables'] });
      void queryClient.invalidateQueries({ queryKey: ['cash'] });
      if (
        [
          'order.item.created',
          'order.item.accepted',
          'order.item.cancelled',
          'order.item.delivered',
          'order.item.delivery_reverted',
        ].includes(eventName)
      ) {
        void queryClient.invalidateQueries({ queryKey: ['products'] });
        void queryClient.invalidateQueries({ queryKey: ['stock'] });
      }
    };
    for (const eventName of ORDER_REALTIME_EVENTS) {
      socket.on(eventName, onOrderEvent(eventName));
    }
    socket.on('notification', (payload: unknown) => {
      if (!isNotificationPayload(payload)) return;
      void queryClient.invalidateQueries({ queryKey: ['tables'] });
      playChime();
      toast(payload.title, {
        description: payload.body,
        action: {
          label: 'Abrir',
          onClick: () => navigate(payload.data?.url ?? '/pedidos'),
        },
      });
    });
    socket.on('permissions.updated', () => {
      void refreshMe().catch(() => undefined);
    });
    return () => {
      socket.disconnect();
    };
  }, [accessToken, navigate, queryClient]);

  useEffect(() => {
    const onFocus = (): void => {
      if (!accessToken) return;
      if (useAuthStore.getState().expireIfStale()) return;
      void refreshMe().catch(() => undefined);
    };
    const onPointerDown = (): void => primeAudio();
    window.addEventListener('focus', onFocus);
    window.addEventListener('pointerdown', onPointerDown, { once: true });
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [accessToken]);

  useEffect(() => {
    const { expireIfStale, touch } = useAuthStore.getState();
    const onActivity = (): void => {
      if (expireIfStale()) return;
      touch();
    };
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') onActivity();
      else expireIfStale();
    };
    window.addEventListener('pointerdown', onActivity, { passive: true });
    window.addEventListener('keydown', onActivity);
    window.addEventListener('focus', onActivity);
    document.addEventListener('visibilitychange', onVisibility);
    const timer = window.setInterval(() => {
      expireIfStale();
    }, 60_000);
    return () => {
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('keydown', onActivity);
      window.removeEventListener('focus', onActivity);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    setExpandedMenus((current) => {
      let changed = false;
      const next = { ...current };
      for (const route of appRoutes) {
        if (!route.children) continue;
        const childActive = route.children.some(
          (child) =>
            location.pathname === child.path || location.pathname.startsWith(`${child.path}/`),
        );
        if (childActive && next[route.path] !== true) {
          next[route.path] = true;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [location.pathname]);

  if (!user) return <Outlet />;
  const groups = navGroups(user);

  const onLogout = async (): Promise<void> => {
    setLoggingOut(true);
    try {
      await logout();
      useGuidesStore.getState().reset();
      toast.success('Sesión cerrada');
      navigate('/login', { replace: true });
    } finally {
      setLoggingOut(false);
    }
  };

  const navigation = (
    <nav aria-label="Navegación principal" className="space-y-5">
      {groups.map((group) => (
        <div key={group.group}>
          <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-muted">
            {group.group}
          </p>
          <ul className="space-y-0.5">
            {group.routes.map((route) => {
              const Icon = route.icon;
              const children = route.children?.filter((child) => routeAllowed(child, user)) ?? [];
              if (children.length > 0) {
                const childActive = children.some(
                  (child) =>
                    location.pathname === child.path ||
                    location.pathname.startsWith(`${child.path}/`),
                );
                const expanded = expandedMenus[route.path] ?? childActive;
                const childrenId = `nav-children-${route.path.replace(/\W+/g, '-')}`;
                return (
                  <li key={route.path}>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-controls={childrenId}
                      onClick={() =>
                        setExpandedMenus((current) => ({
                          ...current,
                          [route.path]: !expanded,
                        }))
                      }
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors',
                        childActive
                          ? 'bg-accent/15 font-medium text-accent'
                          : 'text-muted hover:bg-panel hover:text-ink',
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="flex-1">{route.label}</span>
                      <ChevronDown
                        className={cn(
                          'h-3.5 w-3.5 shrink-0 transition-transform',
                          expanded && 'rotate-180',
                        )}
                        aria-hidden="true"
                      />
                    </button>
                    {expanded ? (
                      <ul
                        id={childrenId}
                        className="mt-0.5 ml-5 space-y-0.5 border-l border-line pl-2.5"
                      >
                        {children.map((child) => {
                          const ChildIcon = child.icon;
                          return (
                            <li key={child.path}>
                              <NavLink
                                to={child.path}
                                end
                                onClick={() => setMobileOpen(false)}
                                className={({ isActive }) =>
                                  cn(
                                    'flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors',
                                    isActive
                                      ? 'bg-accent/10 font-medium text-accent'
                                      : 'text-muted hover:bg-panel hover:text-ink',
                                  )
                                }
                              >
                                <ChildIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                {child.label}
                              </NavLink>
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                  </li>
                );
              }
              return (
                <li key={route.path}>
                  <NavLink
                    to={route.path}
                    end
                    onClick={() => setMobileOpen(false)}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors',
                        isActive
                          ? 'bg-accent/15 font-medium text-accent'
                          : 'text-muted hover:bg-panel hover:text-ink',
                      )
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {route.label}
                    {route.path === '/pedidos' && pendingCount > 0 ? (
                      <span
                        aria-label={`${pendingCount} pedidos pendientes`}
                        className="ml-auto min-w-5 rounded-full bg-accent px-1.5 text-center text-[11px] font-semibold text-accent-ink"
                      >
                        {pendingCount > 99 ? '99+' : pendingCount}
                      </span>
                    ) : null}
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-dvh bg-canvas lg:flex">
      <aside className="no-print hidden w-60 shrink-0 flex-col border-r border-line bg-surface p-4 lg:flex lg:min-h-dvh">
        <div className="mb-6 flex items-center gap-2.5 px-2">
          {user.settings.logoUrl ? (
            <img
              src={user.settings.logoUrl}
              alt=""
              className="h-9 w-9 shrink-0 rounded-lg border border-line object-cover"
            />
          ) : (
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-bold text-black"
              style={{ backgroundColor: user.settings.primaryColor }}
              aria-hidden="true"
            >
              {user.settings.brandName.slice(0, 1).toUpperCase()}
            </span>
          )}
          <div className="min-w-0">
            <p className="font-display truncate text-[15px] font-semibold text-ink">
              {user.settings.brandName}
            </p>
            <p className="font-promo text-xs font-normal uppercase tracking-[0.08em] text-muted">
              Panel del personal
            </p>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto scrollbar-thin">{navigation}</div>
        <div className="mt-4 border-t border-line pt-3">
          <div className="mb-3 flex justify-start px-2">
            <ThemeToggle />
          </div>
          <p className="truncate px-2 text-sm font-medium text-ink">{user.name}</p>
          <p className="truncate px-2 text-xs text-muted">{user.role.name}</p>
          <Button
            variant="ghost"
            size="sm"
            className="mt-2 w-full justify-start"
            loading={loggingOut}
            onClick={() => void onLogout()}
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Cerrar sesión
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-line bg-canvas px-4 py-3 lg:hidden">
          <div className="flex min-w-0 items-center gap-2">
            {user.settings.logoUrl ? (
              <img
                src={user.settings.logoUrl}
                alt=""
                className="h-8 w-8 shrink-0 rounded-lg border border-line object-cover"
              />
            ) : (
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-black"
                style={{ backgroundColor: user.settings.primaryColor }}
                aria-hidden="true"
              >
                {user.settings.brandName.slice(0, 1).toUpperCase()}
              </span>
            )}
            <div className="min-w-0">
              <p className="font-display truncate text-[15px] font-semibold">
                {user.settings.brandName}
              </p>
              <p className="font-promo text-[11px] font-normal uppercase tracking-[0.08em] text-muted">
                Panel del personal
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <ThemeToggle />
            <button
              type="button"
              aria-label={mobileOpen ? 'Cerrar menú' : 'Abrir menú'}
              aria-expanded={mobileOpen}
              className="rounded-lg border border-line p-2 text-ink"
              onClick={() => setMobileOpen((value) => !value)}
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </header>

        {mobileOpen ? (
          <div className="fixed inset-0 z-30 lg:hidden">
            <button
              type="button"
              aria-label="Cerrar menú"
              className="absolute inset-0 bg-black/60"
              onClick={() => setMobileOpen(false)}
            />
            <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-line bg-surface p-4">
              <div className="mb-4 flex items-center justify-between">
                <p className="text-sm font-semibold">Menú</p>
                <button
                  type="button"
                  aria-label="Cerrar menú"
                  className="rounded-lg p-1.5 text-muted hover:bg-panel"
                  onClick={() => setMobileOpen(false)}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto scrollbar-thin">{navigation}</div>
              <div className="mt-3 border-t border-line pt-3">
                <p className="truncate text-sm font-medium">{user.name}</p>
                <p className="mb-2 truncate text-xs text-muted">{user.role.name}</p>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start"
                  loading={loggingOut}
                  onClick={() => void onLogout()}
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Cerrar sesión
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
          <Outlet />
        </main>
      </div>
      <GuideHost />
      <GuideHelp />
    </div>
  );
}
