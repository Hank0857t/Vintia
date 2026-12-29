import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft, ChevronRight, LogOut, Menu, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { io } from 'socket.io-client';
import { toast } from 'sonner';
import { PERMISSIONS } from '@vintia/shared';
import { useAuthStore } from '../lib/auth-store';
import { api, logout, refreshMe } from '../lib/api';
import { applyBrandTab } from '../lib/brand-tab';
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

const SIDEBAR_STORAGE_KEY = 'vintia.admin.sidebar-collapsed';

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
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
  'roulette.spun',
];

export function Layout(): React.JSX.Element {
  const user = useAuthStore((state) => state.user);
  const accessToken = useAuthStore((state) => state.accessToken);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed);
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
  const brandName = user?.settings.brandName || 'Vintia';
  const brandLogoUrl = user?.settings.logoUrl ?? null;

  useEffect(() => {
    applyBrandTab(brandName, brandLogoUrl);
  }, [brandName, brandLogoUrl]);

  useEffect(() => {
    if (accessToken) void refreshMe().catch(() => undefined);
  }, [accessToken]);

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
          'roulette.spun',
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
    if (!mobileOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileOpen]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? '1' : '0');
    } catch {
      // Sin almacenamiento persistente: el menú sigue funcionando en memoria.
    }
  }, [collapsed]);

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

  const renderNavigation = (isCollapsed: boolean): React.JSX.Element => (
    <nav aria-label="Navegación principal" className={isCollapsed ? 'space-y-1' : 'space-y-5'}>
      {groups.map((group, groupIndex) => (
        <div
          key={group.group}
          className={cn(
            groupIndex > 0 && isCollapsed && 'mt-2 border-t border-line/80 pt-2',
          )}
        >
          {!isCollapsed ? (
            <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted/70">
              {group.group}
            </p>
          ) : null}
          <ul className={isCollapsed ? 'space-y-1' : 'space-y-0.5'}>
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
                if (isCollapsed) {
                  return (
                    <li key={route.path}>
                      <button
                        type="button"
                        title={route.label}
                        aria-label={`Abrir sección ${route.label}`}
                        onClick={() => {
                          setCollapsed(false);
                          setExpandedMenus((current) => ({ ...current, [route.path]: true }));
                        }}
                        className={cn(
                          'flex h-10 w-full items-center justify-center rounded-xl transition-colors',
                          childActive
                            ? 'bg-accent/15 text-accent'
                            : 'text-muted hover:bg-panel hover:text-ink',
                        )}
                      >
                        <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                      </button>
                    </li>
                  );
                }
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
                        'flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-colors lg:min-h-0 lg:py-2 lg:text-[13px]',
                        childActive
                          ? 'text-accent hover:bg-panel/60'
                          : 'text-muted hover:bg-panel/80 hover:text-ink',
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="flex-1 truncate">{route.label}</span>
                      <ChevronDown
                        className={cn(
                          'h-3.5 w-3.5 shrink-0 transition-transform duration-200',
                          expanded && 'rotate-180',
                        )}
                        aria-hidden="true"
                      />
                    </button>
                    {expanded ? (
                      <ul
                        id={childrenId}
                        className="mt-1 ml-4 space-y-0.5 border-l border-line pl-3"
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
                                    'flex min-h-10 items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] transition-colors lg:min-h-0 lg:py-1.5 lg:text-[12.5px]',
                                    isActive
                                      ? 'bg-accent/10 font-medium text-accent'
                                      : 'text-muted hover:bg-panel/70 hover:text-ink',
                                  )
                                }
                              >
                                <ChildIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span className="truncate">{child.label}</span>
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
                    title={isCollapsed ? route.label : undefined}
                    aria-label={isCollapsed ? route.label : undefined}
                    onClick={() => setMobileOpen(false)}
                    className={({ isActive }) =>
                      cn(
                        'relative flex items-center rounded-xl text-sm font-medium transition-colors lg:text-[13px]',
                        isCollapsed ? 'h-10 justify-center' : 'min-h-11 gap-2.5 px-3 py-2.5 lg:min-h-0 lg:py-2',
                        isActive
                          ? 'bg-accent/15 text-accent'
                          : 'text-muted hover:bg-panel/80 hover:text-ink',
                      )
                    }
                  >
                    <Icon
                      className={cn('shrink-0', isCollapsed ? 'h-[18px] w-[18px]' : 'h-4 w-4')}
                      aria-hidden="true"
                    />
                    {!isCollapsed ? <span className="truncate">{route.label}</span> : null}
                    {route.path === '/pedidos' && pendingCount > 0 ? (
                      isCollapsed ? (
                        <span
                          aria-label={`${pendingCount} pedidos pendientes`}
                          className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-accent ring-2 ring-surface"
                        />
                      ) : (
                        <span
                          aria-label={`${pendingCount} pedidos pendientes`}
                          className="ml-auto min-w-5 rounded-full bg-accent px-1.5 text-center text-[10px] font-semibold leading-5 text-accent-ink"
                        >
                          {pendingCount > 99 ? '99+' : pendingCount}
                        </span>
                      )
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
      <aside
        className={cn(
          'no-print sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-line bg-surface transition-[width,padding] duration-200 lg:flex',
          collapsed ? 'w-[74px] p-3' : 'w-[252px] p-4',
        )}
      >
        <div
          className={cn(
            'mb-5 flex items-center',
            collapsed ? 'justify-center' : 'gap-2.5 px-1',
          )}
        >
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
          {!collapsed ? (
            <div className="min-w-0">
              <p className="font-display truncate text-[15px] font-bold tracking-tight text-ink">
                {user.settings.brandName}
              </p>
              <p className="truncate text-[9px] font-semibold uppercase tracking-[0.14em] text-muted">
                Panel del personal
              </p>
            </div>
          ) : null}
        </div>

        <div className="flex-1 overflow-x-hidden overflow-y-auto scrollbar-thin">
          {renderNavigation(collapsed)}
        </div>

        <div className="mt-4 border-t border-line pt-3">
          {collapsed ? (
            <div className="flex flex-col items-center gap-2">
              <ThemeToggle compact />
              <NavLink
                to="/perfil"
                title="Mi perfil"
                aria-label="Mi perfil"
                onClick={() => setMobileOpen(false)}
                className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border border-line bg-panel text-xs font-semibold text-ink transition-colors hover:border-accent/50"
              >
                {user.avatarUrl ? (
                  <img src={user.avatarUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  (user.name.trim().slice(0, 1).toUpperCase() || 'U')
                )}
              </NavLink>
              <button
                type="button"
                aria-label="Cerrar sesión"
                title="Cerrar sesión"
                disabled={loggingOut}
                onClick={() => void onLogout()}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-muted transition-colors hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <>
              <div className="mb-3 flex justify-start px-1">
                <ThemeToggle />
              </div>
              <NavLink
                to="/perfil"
                title="Ver mi perfil"
                onClick={() => setMobileOpen(false)}
                className="flex items-center gap-2.5 rounded-xl px-1 py-1.5 transition-colors hover:bg-panel/70"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-panel text-xs font-semibold text-ink">
                  {user.avatarUrl ? (
                    <img src={user.avatarUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    (user.name.trim().slice(0, 1).toUpperCase() || 'U')
                  )}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold text-ink">{user.name}</p>
                  <p className="truncate text-[11px] text-muted">{user.role.name}</p>
                </div>
              </NavLink>
              <Button
                variant="ghost"
                size="sm"
                className="mt-2 w-full justify-start rounded-xl px-2.5 text-muted hover:text-ink"
                loading={loggingOut}
                onClick={() => void onLogout()}
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Cerrar sesión
              </Button>
            </>
          )}
        </div>

        <button
          type="button"
          aria-label={collapsed ? 'Expandir menú lateral' : 'Contraer menú lateral'}
          title={collapsed ? 'Expandir menú' : 'Contraer menú'}
          onClick={() => setCollapsed((value) => !value)}
          className="absolute -right-3 top-1/2 z-30 hidden h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-surface text-muted shadow-sm transition-colors hover:border-accent/50 hover:text-accent lg:flex"
        >
          {collapsed ? (
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="app-header no-print sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-line bg-canvas px-4 pb-3 lg:hidden">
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
            <span className="sm:hidden">
              <ThemeToggle compact />
            </span>
            <span className="hidden sm:inline-flex">
              <ThemeToggle />
            </span>
            <button
              type="button"
              aria-label={mobileOpen ? 'Cerrar menú' : 'Abrir menú'}
              aria-expanded={mobileOpen}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-line text-ink"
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
            <div className="mobile-drawer absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-line bg-surface px-4">
              <div className="mb-4 flex items-center justify-between">
                <p className="text-sm font-semibold">Menú</p>
                <button
                  type="button"
                  aria-label="Cerrar menú"
                  className="flex h-10 w-10 items-center justify-center rounded-lg text-muted hover:bg-panel"
                  onClick={() => setMobileOpen(false)}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 overflow-x-hidden overflow-y-auto scrollbar-thin">
                {renderNavigation(false)}
              </div>
              <div className="mt-3 border-t border-line pt-3">
                <NavLink
                  to="/perfil"
                  onClick={() => setMobileOpen(false)}
                  className="mb-2 flex min-h-12 items-center gap-2.5 rounded-xl px-1 py-2 transition-colors hover:bg-panel/70"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-panel text-xs font-semibold text-ink">
                    {user.avatarUrl ? (
                      <img src={user.avatarUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      (user.name.trim().slice(0, 1).toUpperCase() || 'U')
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-ink">{user.name}</span>
                    <span className="block truncate text-xs text-muted">{user.role.name}</span>
                  </span>
                </NavLink>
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

        <main className="app-main mx-auto w-full max-w-[1600px] flex-1 pt-5 lg:pt-7">
          <Outlet />
        </main>
      </div>
      <GuideHost />
      <GuideHelp />
    </div>
  );
}
