import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, RotateCcw, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { PERMISSIONS } from '@vintia/shared';
import { DatePicker } from '../components/DatePicker';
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
  tableClass,
  tdClass,
  thClass,
} from '../components/ui';
import { api, downloadCsv, errorMessage } from '../lib/api';
import { formatDateTime, localDateOffset, localToday } from '../lib/format';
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

function buildQuery(filters: HistoryFilters, withPagination: { page: number; pageSize: number } | null): string {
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

function actorTone(actorType: HistoryItemResponse['actorType']): 'info' | 'accent' | 'neutral' {
  if (actorType === 'USER') return 'info';
  if (actorType === 'GUEST') return 'accent';
  return 'neutral';
}

function metadataPreview(metadata: unknown): string {
  if (metadata === null || metadata === undefined) return '—';
  try {
    return JSON.stringify(metadata);
  } catch {
    return String(metadata);
  }
}

const PAGE_SIZE = 20;

export function HistoryPage({ mine = false }: { mine?: boolean }): React.JSX.Element {
  const { can } = usePermissions();
  const [form, setForm] = useState<HistoryFilters>(defaultFilters);
  const [applied, setApplied] = useState<HistoryFilters>(defaultFilters);
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const canExport = can(PERMISSIONS.historial.exportar);
  const endpoint = mine ? '/historial/mio' : '/historial';

  // Al alternar entre «Historial» y «Mi historial» se reutiliza el componente: se limpian filtros.
  useEffect(() => {
    const defaults = defaultFilters();
    setForm(defaults);
    setApplied(defaults);
    setPage(1);
  }, [mine]);

  const query = useQuery({
    queryKey: ['history', mine ? 'mine' : 'all', applied, page],
    queryFn: () =>
      api<HistoryListResponse>(
        `${endpoint}?${buildQuery(applied, { page, pageSize: PAGE_SIZE })}`,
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
  };

  const onExport = async (): Promise<void> => {
    setExporting(true);
    try {
      const params = new URLSearchParams(buildQuery(applied, null));
      if (mine) params.set('scope', 'mine');
      const csv = await downloadCsv(
        `/historial/exportar?${params.toString()}`,
        `historial_${applied.from}_a_${applied.to}.csv`,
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
  const fromRow = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const toRow = Math.min(total, page * PAGE_SIZE);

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
          canExport ? (
            <Button variant="secondary" loading={exporting} onClick={() => void onExport()}>
              <Download className="h-4 w-4" aria-hidden="true" />
              Exportar CSV
            </Button>
          ) : null
        }
      />

      <Card className="mb-5" data-tour="history-filters">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            applyFilters();
          }}
          className="space-y-4"
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            <div>
              <label htmlFor="history-from" className="mb-1 block text-xs font-medium text-muted">
                Desde
              </label>
              <DatePicker
                id="history-from"
                className="w-44"
                value={form.from}
                max={form.to || undefined}
                onChange={(event) => update('from', event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="history-to" className="mb-1 block text-xs font-medium text-muted">
                Hasta
              </label>
              <DatePicker
                id="history-to"
                className="w-44"
                value={form.to}
                min={form.from || undefined}
                onChange={(event) => update('to', event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="history-actor-type" className="mb-1 block text-xs font-medium text-muted">
                Tipo de actor
              </label>
              <Select
                id="history-actor-type"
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
              <label htmlFor="history-action" className="mb-1 block text-xs font-medium text-muted">
                Acción
              </label>
              <Input
                id="history-action"
                placeholder="order.item.delivered"
                value={form.action}
                maxLength={100}
                onChange={(event) => update('action', event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="history-entity" className="mb-1 block text-xs font-medium text-muted">
                Entidad
              </label>
              <Input
                id="history-entity"
                placeholder="OrderItem"
                value={form.entityType}
                maxLength={100}
                onChange={(event) => update('entityType', event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="history-user" className="mb-1 block text-xs font-medium text-muted">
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
              <label htmlFor="history-table" className="mb-1 block text-xs font-medium text-muted">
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
              <label htmlFor="history-cash" className="mb-1 block text-xs font-medium text-muted">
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
            <div>
              <label htmlFor="history-session" className="mb-1 block text-xs font-medium text-muted">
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
            <div className="sm:col-span-2 lg:col-span-2 xl:col-span-3">
              <label htmlFor="history-search" className="mb-1 block text-xs font-medium text-muted">
                Buscar
              </label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                  aria-hidden="true"
                />
                <Input
                  id="history-search"
                  className="pl-9"
                  placeholder="Actor, acción, entidad o ID de entidad…"
                  value={form.search}
                  maxLength={100}
                  onChange={(event) => update('search', event.target.value)}
                />
              </div>
            </div>
          </div>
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
        <Card className="overflow-x-auto p-0" data-tour="history-list">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Fecha</th>
                <th className={thClass}>Actor</th>
                <th className={thClass}>Acción</th>
                <th className={thClass}>Entidad</th>
                <th className={thClass}>Referencias</th>
                <th className={thClass}>Detalle</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const detail = metadataPreview(item.metadata);
                return (
                  <tr key={item.id}>
                    <td className={`${tdClass} whitespace-nowrap`}>{formatDateTime(item.occurredAt)}</td>
                    <td className={tdClass}>
                      <p className="font-medium">{item.actorName}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted">
                        <Badge tone={actorTone(item.actorType)}>{item.actorType}</Badge>
                        {item.actorId ? <span>ID {item.actorId}</span> : null}
                      </p>
                    </td>
                    <td className={tdClass}>
                      <code className="rounded bg-panel px-1.5 py-0.5 text-xs text-amber-200">
                        {item.action}
                      </code>
                    </td>
                    <td className={`${tdClass} whitespace-nowrap`}>
                      {item.entityType} <span className="text-muted">#{item.entityId}</span>
                    </td>
                    <td className={tdClass}>
                      <div className="flex flex-wrap gap-1">
                        {item.tableId !== null ? <Badge>Mesa {item.tableId}</Badge> : null}
                        {item.sessionId !== null ? <Badge>Sesión {item.sessionId}</Badge> : null}
                        {item.cashRegisterId !== null ? <Badge>Caja {item.cashRegisterId}</Badge> : null}
                        {item.tableId === null &&
                        item.sessionId === null &&
                        item.cashRegisterId === null
                          ? '—'
                          : null}
                      </div>
                    </td>
                    <td className={tdClass}>
                      {item.ip || item.deviceInfo ? (
                        <p
                          className="text-[11px] text-slate-500"
                          title={[item.ip, item.deviceInfo].filter(Boolean).join(' · ')}
                        >
                          {item.ip ?? 'sin IP'}
                        </p>
                      ) : null}
                      <span
                        className="block max-w-xs truncate font-mono text-[11px] text-slate-400"
                        title={detail}
                      >
                        {detail}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      ) : null}

      {data && total > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
          <p>
            Mostrando {fromRow}–{toRow} de {total} registro(s) · página {page} de {totalPages}
          </p>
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
