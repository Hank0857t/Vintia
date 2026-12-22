import { useQuery } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  History as HistoryIcon,
  MonitorSmartphone,
  RefreshCw,
  RotateCcw,
  Search,
  UserRound,
  Users,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { PERMISSIONS } from '@vintia/shared';
import { DatePicker } from '../components/DatePicker';
import { SectionTabs } from '../components/SectionTabs';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
} from '../components/ui';
import { api, downloadCsv, errorMessage } from '../lib/api';
import { cn } from '../lib/cn';
import { formatDateTime, localDateOffset, localToday } from '../lib/format';
import {
  describeHistoryItem,
  friendlyIp,
  technicalMetadata,
} from '../lib/history-format';
import { usePermissions } from '../lib/permissions';
import type { HistoryItemResponse, HistoryListResponse } from '../lib/types';

interface HistoryFilters {
  from: string;
  to: string;
  action: string;
  entityType: string;
  actorType: '' | 'USER' | 'GUEST' | 'SYSTEM';
  userId: string;
  tableId: string;
  sessionId: string;
  cashRegisterId: string;
  search: string;
}

const ACTOR_LABEL: Record<HistoryItemResponse['actorType'], string> = {
  USER: 'Personal',
  GUEST: 'Cliente',
  SYSTEM: 'Sistema',
};

const ACTOR_TONE: Record<
  HistoryItemResponse['actorType'],
  'info' | 'accent' | 'neutral'
> = {
  USER: 'info',
  GUEST: 'accent',
  SYSTEM: 'neutral',
};

function defaultFilters(): HistoryFilters {
  return {
    from: localDateOffset(-29),
    to: localToday(),
    action: '',
    entityType: '',
    actorType: '',
    userId: '',
    tableId: '',
    sessionId: '',
    cashRegisterId: '',
    search: '',
  };
}

function buildQuery(
  filters: HistoryFilters,
  withPagination: { page: number; pageSize: number } | null,
): string {
  const params = new URLSearchParams();
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  if (filters.action.trim()) params.set('action', filters.action.trim());
  if (filters.entityType.trim()) params.set('entityType', filters.entityType.trim());
  if (filters.actorType) params.set('actorType', filters.actorType);
  if (filters.userId.trim()) params.set('userId', filters.userId.trim());
  if (filters.tableId.trim()) params.set('tableId', filters.tableId.trim());
  if (filters.sessionId.trim()) params.set('sessionId', filters.sessionId.trim());
  if (filters.cashRegisterId.trim()) params.set('cashRegisterId', filters.cashRegisterId.trim());
  if (filters.search.trim()) params.set('search', filters.search.trim());
  if (withPagination) {
    params.set('page', String(withPagination.page));
    params.set('pageSize', String(withPagination.pageSize));
  }
  return params.toString();
}

function ActorIcon({ type }: { type: HistoryItemResponse['actorType'] }): React.JSX.Element {
  if (type === 'USER') return <UserRound className="h-4 w-4" aria-hidden="true" />;
  if (type === 'GUEST') return <Users className="h-4 w-4" aria-hidden="true" />;
  return <MonitorSmartphone className="h-4 w-4" aria-hidden="true" />;
}

export function HistoryPage({ mine = false }: { mine?: boolean }): React.JSX.Element {
  const { can } = usePermissions();
  const [form, setForm] = useState<HistoryFilters>(defaultFilters);
  const [applied, setApplied] = useState<HistoryFilters>(defaultFilters);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [exporting, setExporting] = useState(false);
  const canExport = can(PERMISSIONS.historial.exportar);
  const endpoint = mine ? '/historial/mio' : '/historial';

  // Al alternar entre «Historial» y «Mi historial» se reutiliza el componente: se limpian filtros.
  useEffect(() => {
    const defaults = defaultFilters();
    setForm(defaults);
    setApplied(defaults);
    setPage(1);
    setShowMoreFilters(false);
  }, [mine]);

  const query = useQuery({
    queryKey: ['history', mine ? 'mine' : 'all', applied, page, pageSize],
    queryFn: () =>
      api<HistoryListResponse>(
        `${endpoint}?${buildQuery(applied, { page, pageSize })}`,
      ),
  });

  const update = <K extends keyof HistoryFilters>(key: K, value: HistoryFilters[K]): void =>
    setForm((current) => ({ ...current, [key]: value }));

  const applyFilters = (): void => {
    setApplied({ ...form });
    setPage(1);
  };

  const clearFilters = (): void => {
    const defaults = defaultFilters();
    setForm(defaults);
    setApplied(defaults);
    setPage(1);
    setShowMoreFilters(false);
  };

  const onExport = async (): Promise<void> => {
    setExporting(true);
    try {
      const params = new URLSearchParams(buildQuery(applied, null));
      if (mine) params.set('scope', 'mine');
      const csv = await downloadCsv(
        `/historial/exportar?${params.toString()}`,
        `${mine ? 'mi_historial' : 'historial'}_${applied.from}_a_${applied.to}.csv`,
      );
      const blob = new Blob([csv.content], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = csv.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      if (csv.truncated) {
        toast.warning('Exportación truncada a 5000 filas. Ajusta los filtros para ver el resto.');
      } else {
        toast.success('Historial exportado');
      }
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setExporting(false);
    }
  };

  const data = query.data;
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 1;
  const fromRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const toRow = Math.min(total, page * pageSize);
  const pageUsers = items.filter((item) => item.actorType === 'USER').length;
  const pageGuests = items.filter((item) => item.actorType === 'GUEST').length;
  const pageSystem = items.filter((item) => item.actorType === 'SYSTEM').length;
  const extraFilterCount = [
    form.userId,
    form.tableId,
    form.sessionId,
    form.cashRegisterId,
  ].filter((value) => value.trim() !== '').length;

  return (
    <div>
      <PageHeader
        title={mine ? 'Mi historial' : 'Historial'}
        subtitle={
          mine
            ? 'Línea de tiempo de tus propias acciones en el local.'
            : 'Línea de tiempo de todo lo ocurrido en el local: ventas, caja, inventario, mesas, asistencia y seguridad.'
        }
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              loading={query.isFetching}
              onClick={() => void query.refetch()}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Actualizar
            </Button>
            {canExport ? (
              <Button variant="secondary" size="sm" loading={exporting} onClick={() => void onExport()}>
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Exportar CSV
              </Button>
            ) : null}
          </>
        }
      />
      <SectionTabs section="/historial" />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="flex items-center gap-3 p-3.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-panel text-accent">
            <HistoryIcon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted">Eventos</p>
            <p className="font-mono text-2xl font-semibold leading-tight text-ink">{total}</p>
          </div>
        </Card>
        <Card className="flex items-center gap-3 p-3.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--color-info)]/10 text-[var(--color-info)]">
            <UserRound className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted">Personal (página)</p>
            <p className="font-mono text-2xl font-semibold leading-tight text-ink">
              {pageUsers}
            </p>
          </div>
        </Card>
        <Card className="flex items-center gap-3 p-3.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/10 text-accent">
            <Users className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted">Clientes (página)</p>
            <p className="font-mono text-2xl font-semibold leading-tight text-ink">
              {pageGuests}
            </p>
          </div>
        </Card>
        <Card className="flex items-center gap-3 p-3.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-panel text-muted">
            <MonitorSmartphone className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted">Sistema (página)</p>
            <p className="font-mono text-2xl font-semibold leading-tight text-ink">
              {pageSystem}
            </p>
          </div>
        </Card>
      </div>

      <Card className="mb-4" data-tour="history-filters">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            applyFilters();
          }}
          className="space-y-4"
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="history-from" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                Desde
              </label>
              <DatePicker
                id="history-from"
                className="w-full"
                value={form.from}
                max={form.to || undefined}
                onChange={(event) => update('from', event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="history-to" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                Hasta
              </label>
              <DatePicker
                id="history-to"
                className="w-full"
                value={form.to}
                min={form.from || undefined}
                onChange={(event) => update('to', event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="history-actor-type" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                Tipo de actor
              </label>
              <Select
                id="history-actor-type"
                className="h-10"
                value={form.actorType}
                onChange={(event) =>
                  update('actorType', event.target.value as HistoryFilters['actorType'])
                }
              >
                <option value="">Todos</option>
                <option value="USER">Personal</option>
                <option value="GUEST">Cliente / invitado</option>
                <option value="SYSTEM">Sistema</option>
              </Select>
            </div>
            <div>
              <label htmlFor="history-action" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                Acción
              </label>
              <Input
                id="history-action"
                className="h-10"
                placeholder="order.item.delivered"
                value={form.action}
                maxLength={100}
                onChange={(event) => update('action', event.target.value)}
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="history-search" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                Buscar
              </label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                  aria-hidden="true"
                />
                <Input
                  id="history-search"
                  className="h-10 pl-9"
                  placeholder="Actor, acción, entidad o ID de entidad…"
                  value={form.search}
                  maxLength={100}
                  onChange={(event) => update('search', event.target.value)}
                />
              </div>
            </div>
            <div>
              <label htmlFor="history-entity" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                Entidad
              </label>
              <Input
                id="history-entity"
                className="h-10"
                placeholder="OrderItem"
                value={form.entityType}
                maxLength={100}
                onChange={(event) => update('entityType', event.target.value)}
              />
            </div>
            <div className="flex items-end">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-expanded={showMoreFilters}
                onClick={() => setShowMoreFilters((current) => !current)}
              >
                <ChevronDown
                  className={cn('h-3.5 w-3.5 transition-transform', showMoreFilters && 'rotate-180')}
                  aria-hidden="true"
                />
                Más filtros
                {extraFilterCount > 0 ? ` (${extraFilterCount})` : ''}
              </Button>
            </div>
          </div>

          {showMoreFilters ? (
            <div className="grid gap-3 rounded-xl border border-line bg-canvas/40 p-3.5 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label htmlFor="history-user" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                  Usuario (ID)
                </label>
                <Input
                  id="history-user"
                  type="number"
                  min="1"
                  placeholder="Ej. 1"
                  value={form.userId}
                  onChange={(event) => update('userId', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="history-table" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                  Mesa (ID)
                </label>
                <Input
                  id="history-table"
                  type="number"
                  min="1"
                  placeholder="Ej. 23"
                  value={form.tableId}
                  onChange={(event) => update('tableId', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="history-session" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                  Sesión (ID)
                </label>
                <Input
                  id="history-session"
                  type="number"
                  min="1"
                  placeholder="Ej. 28"
                  value={form.sessionId}
                  onChange={(event) => update('sessionId', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="history-cash" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                  Caja (ID)
                </label>
                <Input
                  id="history-cash"
                  type="number"
                  min="1"
                  placeholder="Ej. 27"
                  value={form.cashRegisterId}
                  onChange={(event) => update('cashRegisterId', event.target.value)}
                />
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" loading={query.isFetching}>
              <Search className="h-4 w-4" aria-hidden="true" />
              Aplicar filtros
            </Button>
            <Button type="button" variant="secondary" onClick={clearFilters}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Limpiar
            </Button>
            {mine ? <Badge tone="info">Solo mis acciones</Badge> : null}
          </div>
        </form>
      </Card>

      {query.isLoading ? <LoadingBlock label="Cargando historial…" /> : null}
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : null}

      {data && items.length === 0 ? (
        <EmptyState
          title="Sin registros"
          description="No hay eventos que coincidan con los filtros seleccionados."
        />
      ) : null}

      {items.length > 0 ? (
        <div className="space-y-2" data-tour="history-list">
          {items.map((item) => {
            const display = describeHistoryItem(item);
            const raw = technicalMetadata(item.metadata);
            return (
              <Card key={item.id} className="p-0">
                <div className="flex flex-wrap items-start gap-3 p-4">
                  <span
                    className={cn(
                      'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border',
                      item.actorType === 'USER'
                        ? 'border-[var(--color-info)]/35 bg-[var(--color-info)]/10 text-[var(--color-info)]'
                        : item.actorType === 'GUEST'
                          ? 'border-accent/35 bg-accent/10 text-accent'
                          : 'border-line bg-panel text-muted',
                    )}
                    aria-hidden="true"
                  >
                    <ActorIcon type={item.actorType} />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h2 className="font-display text-base font-semibold leading-tight text-ink">
                          {display.title}
                        </h2>
                        {display.subject ? (
                          <p className="mt-0.5 text-sm font-medium text-ink">{display.subject}</p>
                        ) : null}
                        {display.summary ? (
                          <p className="mt-0.5 text-xs text-muted">{display.summary}</p>
                        ) : null}
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted">
                        <Clock3 className="h-3 w-3" aria-hidden="true" />
                        {formatDateTime(item.occurredAt)}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-medium text-ink">{item.actorName}</span>
                      <Badge tone={ACTOR_TONE[item.actorType]}>
                        {ACTOR_LABEL[item.actorType]}
                      </Badge>
                      {item.tableId !== null ? <Badge>Mesa {item.tableId}</Badge> : null}
                      {item.cashRegisterId !== null ? (
                        <Badge>Caja N.° {item.cashRegisterId}</Badge>
                      ) : null}
                    </div>

                    {display.details.length > 0 ? (
                      <dl className="mt-3 grid gap-x-4 gap-y-2 rounded-xl bg-canvas px-3 py-2.5 sm:grid-cols-2">
                        {display.details.map((row, index) => (
                          <div key={`${row.label}-${index}`} className="min-w-0 text-xs">
                            <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                              {row.label}
                            </dt>
                            <dd className="mt-0.5 break-words text-ink">{row.value}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : null}

                    <details className="mt-2">
                      <summary className="cursor-pointer text-[11px] text-muted hover:text-ink">
                        Datos técnicos para soporte
                      </summary>
                      <div className="mt-1.5 space-y-1 rounded-lg border border-line bg-canvas px-3 py-2 font-mono text-[11px] text-muted">
                        <p>
                          {item.action} · {item.entityType} N.° {item.entityId}
                        </p>
                        <p>
                          Actor: {item.actorType}
                          {item.actorId ? ` N.° ${item.actorId}` : ''} · IP: {friendlyIp(item.ip)}
                        </p>
                        {item.deviceInfo ? (
                          <p className="break-all">{item.deviceInfo}</p>
                        ) : null}
                        {raw ? (
                          <pre className="max-h-56 overflow-auto whitespace-pre-wrap">{raw}</pre>
                        ) : null}
                      </div>
                    </details>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      ) : null}

      {data && total > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs text-muted">
              Mostrando {fromRow}–{toRow} de {total} registro(s) · página {page} de {totalPages}
            </p>
            <label className="inline-flex items-center gap-2 text-xs text-muted">
              Mostrar
              <Select
                aria-label="Registros por página"
                className="h-8 w-20 py-1 text-xs"
                value={pageSize}
                onChange={(event) => {
                  setPageSize(Number(event.target.value));
                  setPage(1);
                }}
              >
                {[10, 15, 20, 25, 50].map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </Select>
            </label>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Anterior
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            >
              Siguiente
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
