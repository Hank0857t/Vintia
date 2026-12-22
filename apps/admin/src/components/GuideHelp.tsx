import {
  CheckCircle2,
  Circle,
  Clock3,
  Cog,
  HelpCircle,
  History,
  LayoutDashboard,
  LayoutGrid,
  Package,
  PlayCircle,
  Search,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { guidesForUser, type GuideDefinition } from '../guides.config';
import { useAuthStore } from '../lib/auth-store';
import { cn } from '../lib/cn';
import { useGuidesStore } from '../lib/guides-store';
import { normalizeSearch } from '../lib/search';
import { Badge, Button, Dialog, Input } from './ui';

type GuideFilter = 'ALL' | 'PENDING' | 'COMPLETED';

const GROUP_ORDER = [
  'General',
  'Operación',
  'Salón',
  'Inventario',
  'Administración',
  'Auditoría',
] as const;

const GROUP_ICONS: Record<string, LucideIcon> = {
  General: LayoutDashboard,
  Operación: Clock3,
  Salón: LayoutGrid,
  Inventario: Package,
  Administración: Cog,
  Auditoría: History,
};

function groupForRoute(route: string): string {
  if (route === '/dashboard') return 'General';
  if (route.startsWith('/personal/') || route === '/caja') return 'Operación';
  if (route === '/mesas' || route === '/pedidos') return 'Salón';
  if (route.startsWith('/inventario/')) return 'Inventario';
  if (route.startsWith('/sistema/') || route === '/usuarios') return 'Administración';
  if (route.startsWith('/historial')) return 'Auditoría';
  return 'General';
}

export function GuideHelp(): React.JSX.Element | null {
  const user = useAuthStore((state) => state.user);
  const location = useLocation();
  const navigate = useNavigate();
  const open = useGuidesStore((state) => state.helpOpen);
  const setOpen = useGuidesStore((state) => state.setHelpOpen);
  const requestGuide = useGuidesStore((state) => state.requestGuide);
  const progress = useGuidesStore((state) => state.progress);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<GuideFilter>('ALL');
  if (!user) return null;

  const isCompleted = (guide: GuideDefinition): boolean => {
    const item = progress[guide.id];
    return Boolean(item && item.version >= guide.version && item.status === 'COMPLETED');
  };

  const available = guidesForUser({ role: user.role, permissions: user.permissions });
  const currentGuide = available.find((guide) => guide.route === location.pathname) ?? null;
  const completedCount = available.filter(isCompleted).length;
  const pendingCount = available.length - completedCount;
  const percent = available.length === 0 ? 0 : Math.round((completedCount / available.length) * 100);
  const autoGuides = Boolean(user.settings.autoGuidesEnabled && user.autoGuidesEnabled);

  const filters: Array<{ key: GuideFilter; label: string; count: number }> = [
    { key: 'ALL', label: 'Todas', count: available.length },
    { key: 'PENDING', label: 'Pendientes', count: pendingCount },
    { key: 'COMPLETED', label: 'Completadas', count: completedCount },
  ];

  const term = normalizeSearch(search.trim());
  const filtered = available.filter((guide) => {
    const completed = isCompleted(guide);
    if (filter === 'COMPLETED' && !completed) return false;
    if (filter === 'PENDING' && completed) return false;
    if (!term) return true;
    return normalizeSearch(
      `${guide.title} ${guide.description} ${groupForRoute(guide.route)}`,
    ).includes(term);
  });
  const grouped = new Map<string, GuideDefinition[]>();
  for (const guide of filtered) {
    const group = groupForRoute(guide.route);
    const list = grouped.get(group) ?? [];
    list.push(guide);
    grouped.set(group, list);
  }

  const launch = (guide: GuideDefinition): void => {
    setOpen(false);
    if (guide.route !== location.pathname) navigate(guide.route);
    requestGuide(guide.id);
  };

  const handleOpenChange = (next: boolean): void => {
    setOpen(next);
    if (!next) {
      setSearch('');
      setFilter('ALL');
    }
  };

  const renderGuideIcon = (guide: GuideDefinition): React.JSX.Element => {
    const group = groupForRoute(guide.route);
    const Icon = GROUP_ICONS[group] ?? HelpCircle;
    return <Icon className="h-4 w-4" aria-hidden="true" />;
  };

  const currentGroup = currentGuide ? groupForRoute(currentGuide.route) : 'General';
  const CurrentIcon = GROUP_ICONS[currentGroup] ?? HelpCircle;

  return (
    <>
      <button
        type="button"
        aria-label="Abrir Ayuda y guías"
        title="Ayuda y guías"
        onClick={() => setOpen(true)}
        className="no-print fixed bottom-4 right-4 z-30 inline-flex h-11 items-center gap-2 rounded-full border border-line bg-surface px-3.5 text-sm font-medium text-ink shadow-sm transition-colors hover:border-accent/50 hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
      >
        <HelpCircle className="h-5 w-5 text-accent" aria-hidden="true" />
        <span className="hidden sm:inline">Ayuda y guías</span>
        <span className="sm:hidden">Ayuda</span>
      </button>

      <Dialog
        open={open}
        onOpenChange={handleOpenChange}
        title="Ayuda y guías"
        description="Recorridos paso a paso de las pantallas disponibles para tu rol."
        wide
        footer={
          <Button variant="secondary" onClick={() => handleOpenChange(false)}>
            Cerrar
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="rounded-2xl border border-line bg-canvas/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-ink">Tu avance</p>
                <p className="text-xs text-muted">
                  {completedCount} de {available.length} guía
                  {available.length === 1 ? '' : 's'} completada
                  {completedCount === 1 ? '' : 's'}
                </p>
              </div>
              <Badge tone={available.length > 0 && percent === 100 ? 'success' : 'accent'}>
                {percent}%
              </Badge>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-panel" aria-hidden="true">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-500"
                style={{ width: `${percent}%` }}
              />
            </div>
            <p className="mt-2.5 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted">
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
              {autoGuides
                ? 'Las guías automáticas están activas: se muestran al entrar por primera vez a cada pantalla.'
                : 'Las guías automáticas están desactivadas; puedes abrir cualquier recorrido manualmente.'}
            </p>
          </div>

          {currentGuide ? (
            <div className="rounded-2xl border border-accent/35 bg-accent/[0.07] p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent/30 bg-accent/10 text-accent">
                    <CurrentIcon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-accent">
                      Estás en esta pantalla
                    </p>
                    <p className="truncate font-display text-base font-semibold text-ink">
                      {currentGuide.title}
                    </p>
                    <p className="text-xs text-muted">{currentGuide.description}</p>
                  </div>
                </div>
                <Badge tone={isCompleted(currentGuide) ? 'success' : 'neutral'}>
                  {isCompleted(currentGuide) ? 'Completada' : 'Pendiente'}
                </Badge>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={() => launch(currentGuide)}>
                  <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  Ver guía de {currentGuide.title}
                </Button>
                <span className="text-[11px] text-muted">
                  {currentGuide.steps.length} paso{currentGuide.steps.length === 1 ? '' : 's'}
                </span>
              </div>
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-line px-3.5 py-3 text-xs text-muted">
              Esta pantalla todavía no tiene una guía paso a paso. Explora las guías disponibles
              abajo.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[10rem] flex-1">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
              <Input
                aria-label="Buscar guías"
                placeholder="Buscar guía o módulo…"
                value={search}
                className="h-9 pl-8 text-sm"
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label="Filtrar guías por estado"
            >
              {filters.map((option) => {
                const active = filter === option.key;
                return (
                  <button
                    key={option.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilter(option.key)}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors',
                      active
                        ? 'border-transparent bg-accent text-accent-ink'
                        : 'border-line bg-surface text-muted hover:bg-panel hover:text-ink',
                    )}
                  >
                    {option.label}
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 text-[10px] leading-none',
                        active ? 'bg-black/15' : 'bg-panel',
                      )}
                    >
                      {option.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {filtered.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line px-3.5 py-6 text-center text-xs text-muted">
              No encontramos guías con esa búsqueda o filtro.
            </p>
          ) : (
            <div className="scrollbar-thin max-h-[44vh] space-y-4 overflow-y-auto pr-1">
              {GROUP_ORDER.map((group) => {
                const list = grouped.get(group);
                if (!list || list.length === 0) return null;
                return (
                  <section key={group} aria-label={`Guías de ${group}`}>
                    <div className="mb-1.5 flex items-center justify-between px-0.5">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                        {group}
                      </h3>
                      <span className="text-[11px] text-muted">{list.length}</span>
                    </div>
                    <ul className="space-y-1.5">
                      {list.map((guide) => {
                        const completed = isCompleted(guide);
                        const current = guide.route === location.pathname;
                        return (
                          <li key={guide.id}>
                            <div
                              className={cn(
                                'flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5',
                                current
                                  ? 'border-accent/40 bg-accent/[0.05]'
                                  : 'border-line bg-canvas/40',
                              )}
                            >
                              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-panel text-accent">
                                  {renderGuideIcon(guide)}
                                </span>
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <p className="truncate text-sm font-medium text-ink">
                                      {guide.title}
                                    </p>
                                    {current ? <Badge tone="accent">Aquí</Badge> : null}
                                  </div>
                                  <p className="line-clamp-1 text-xs text-muted">
                                    {guide.description}
                                  </p>
                                  <p className="mt-0.5 text-[11px] text-muted">
                                    {guide.steps.length} paso
                                    {guide.steps.length === 1 ? '' : 's'} ·{' '}
                                    {completed ? 'Completada' : 'Pendiente'}
                                  </p>
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                {completed ? (
                                  <CheckCircle2
                                    className="h-4 w-4 text-[var(--color-success)]"
                                    aria-label="Completada"
                                  />
                                ) : (
                                  <Circle className="h-4 w-4 text-muted" aria-hidden="true" />
                                )}
                                <Button
                                  variant={current ? 'primary' : 'secondary'}
                                  size="sm"
                                  onClick={() => launch(guide)}
                                >
                                  <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                  {current ? 'Ver guía' : 'Ir y ver'}
                                </Button>
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </Dialog>
    </>
  );
}
