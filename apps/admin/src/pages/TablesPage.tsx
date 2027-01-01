import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  MoreVertical,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { PERMISSIONS } from '@vintia/shared';
import { ZoneSelect } from '../components/ZoneSelect';
import {
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PageHeader,
  Select,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { cn } from '../lib/cn';
import { formatQty } from '../lib/format';
import { normalizeSearch } from '../lib/search';
import { usePermissions } from '../lib/permissions';
import type { TableResponse } from '../lib/types';

type StatusFilter = 'ALL' | 'FREE' | 'OCCUPIED';

function tableTotal(table: TableResponse): number {
  if (!table.activeSession) return 0;
  return table.activeSession.checks.reduce((sum, check) => sum + Number(check.total), 0);
}

function tableStatusLabel(table: TableResponse): string {
  if (!table.isActive || table.status === 'INACTIVA') return 'Inactiva';
  if (!table.activeSession && table.openRequest) return 'Solicita abrir';
  if (table.status === 'POR_COBRAR') return 'Por cobrar';
  if (table.status === 'OCUPADA' || table.activeSession) return 'Abierta';
  return 'Disponible';
}

function tableTone(table: TableResponse): { card: string; status: string; amount: string } {
  if (!table.isActive || table.status === 'INACTIVA') {
    return {
      card: 'border-line bg-panel/40 hover:bg-panel/60',
      status: 'text-muted',
      amount: 'text-muted',
    };
  }
  if (!table.activeSession && table.openRequest) {
    return {
      card: 'border-sky-400/35 bg-sky-400/[0.10] hover:border-sky-400/55 hover:bg-sky-400/[0.15]',
      status: 'text-sky-200',
      amount: 'text-sky-100',
    };
  }
  if (table.status === 'POR_COBRAR') {
    return {
      card: 'border-amber-400/30 bg-amber-400/[0.09] hover:border-amber-400/50 hover:bg-amber-400/[0.14]',
      status: 'text-amber-200',
      amount: 'text-amber-200',
    };
  }
  if (table.status === 'OCUPADA' || table.activeSession) {
    return {
      card: 'border-rose-400/30 bg-rose-400/[0.09] hover:border-rose-400/50 hover:bg-rose-400/[0.14]',
      status: 'text-rose-200',
      amount: 'text-rose-200',
    };
  }
  return {
    card: 'border-emerald-400/25 bg-emerald-400/[0.08] hover:border-emerald-400/45 hover:bg-emerald-400/[0.13]',
    status: 'text-emerald-300',
    amount: 'text-emerald-200',
  };
}

function TablesSkeleton(): React.JSX.Element {
  return (
    <div
      className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6"
      role="status"
      aria-busy="true"
      aria-label="Cargando mesas"
    >
      {Array.from({ length: 12 }).map((_, index) => (
        <div
          key={index}
          className="min-h-[136px] animate-pulse rounded-2xl border border-line bg-panel/50"
        />
      ))}
    </div>
  );
}

export function TablesPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const [createOpen, setCreateOpen] = useState(false);
  const [number, setNumber] = useState('');
  const [name, setName] = useState('');
  const [zone, setZone] = useState('');
  const [capacity, setCapacity] = useState('');
  const [openTable, setOpenTable] = useState<TableResponse | null>(null);
  const [actionTable, setActionTable] = useState<TableResponse | null>(null);
  const [accountMode, setAccountMode] = useState<'SHARED' | 'SPLIT'>('SHARED');
  const [formError, setFormError] = useState<string | null>(null);
  const [zoneFilter, setZoneFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [search, setSearch] = useState('');

  const tablesQuery = useQuery({
    queryKey: ['tables'],
    queryFn: () => api<TableResponse[]>('/mesas'),
    refetchInterval: 10_000,
  });

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['tables'] });
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      if (number.trim().length === 0) throw new Error('El número de mesa es obligatorio.');
      const cap = capacity.trim() === '' ? null : Number(capacity);
      if (cap !== null && (!Number.isInteger(cap) || cap <= 0)) throw new Error('Capacidad inválida.');
      return api<TableResponse>('/mesas', {
        method: 'POST',
        body: {
          number: number.trim(),
          name: name.trim() || null,
          zone: zone.trim() || null,
          capacity: cap,
        },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Mesa creada');
      setCreateOpen(false);
      setNumber('');
      setName('');
      setZone('');
      setCapacity('');
      refresh();
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const openSessionMutation = useMutation({
    mutationFn: async () => {
      if (!openTable) throw new Error('Mesa no seleccionada.');
      return api<{ id: number }>(`/mesas/${openTable.id}/sesiones`, {
        method: 'POST',
        body: { accountMode },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Mesa abierta');
      const tableId = openTable?.id;
      setOpenTable(null);
      refresh();
      if (tableId) navigate(`/mesas/${tableId}`);
    },
    onError: (error) => {
      toast.error(errorMessage(error));
      setOpenTable(null);
    },
  });

  const deactivateMutation = useMutation({
    mutationFn: (id: number) =>
      api(`/mesas/${id}`, { method: 'DELETE', idem: newIdempotencyKey() }),
    onSuccess: () => {
      toast.success('Mesa desactivada');
      setActionTable(null);
      refresh();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const acceptRequestMutation = useMutation({
    mutationFn: async (table: TableResponse) => {
      if (!table.openRequest) throw new Error('La mesa no tiene una solicitud pendiente.');
      return api<{ id: number }>(`/mesas/${table.id}/solicitudes/${table.openRequest.id}/aceptar`, {
        method: 'POST',
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: (_data, table) => {
      toast.success(`Mesa ${table.number} abierta`);
      setActionTable(null);
      refresh();
      navigate(`/mesas/${table.id}`);
    },
    onError: (error) => {
      toast.error(errorMessage(error));
      refresh();
    },
  });

  const rejectRequestMutation = useMutation({
    mutationFn: async (table: TableResponse) => {
      if (!table.openRequest) throw new Error('La mesa no tiene una solicitud pendiente.');
      return api(`/mesas/${table.id}/solicitudes/${table.openRequest.id}/rechazar`, {
        method: 'POST',
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: (_data, table) => {
      toast.success(`Solicitud de mesa ${table.number} rechazada`);
      setActionTable(null);
      refresh();
    },
    onError: (error) => {
      toast.error(errorMessage(error));
      refresh();
    },
  });

  const tables = tablesQuery.data ?? [];
  const zones = useMemo(() => {
    const unique = new Map<string, string>();
    for (const table of tables) {
      const label = table.zone?.trim();
      if (label) unique.set(label.toLowerCase(), label);
    }
    return Array.from(unique.values()).sort((a, b) => a.localeCompare(b, 'es'));
  }, [tables]);

  const renameZone = async (from: string, to: string): Promise<number> => {
    const matching = tables.filter((table) => (table.zone?.trim() ?? '') === from);
    try {
      for (const table of matching) {
        await api(`/mesas/${table.id}`, {
          method: 'PATCH',
          body: { zone: to },
          idem: newIdempotencyKey(),
        });
      }
      setZoneFilter((current) => (current === from ? to : current));
      return matching.length;
    } finally {
      if (matching.length > 0) {
        void queryClient.invalidateQueries({ queryKey: ['tables'] });
      }
    }
  };

  const zoneTables = useMemo(
    () =>
      zoneFilter === 'ALL'
        ? tables
        : tables.filter((table) => (table.zone?.trim() ?? '') === zoneFilter),
    [tables, zoneFilter],
  );

  const totalCount = zoneTables.length;
  const freeCount = zoneTables.filter(
    (table) =>
      table.isActive &&
      table.status === 'LIBRE' &&
      !table.activeSession &&
      !table.openRequest,
  ).length;
  const occupiedCount = zoneTables.filter(
    (table) =>
      table.isActive &&
      (table.status === 'OCUPADA' ||
        table.status === 'POR_COBRAR' ||
        (!table.activeSession && Boolean(table.openRequest))),
  ).length;

  const visibleTables = useMemo(() => {
    const term = normalizeSearch(search.trim());
    return zoneTables.filter((table) => {
      if (
        statusFilter === 'FREE' &&
        !(
          table.isActive &&
          table.status === 'LIBRE' &&
          !table.activeSession &&
          !table.openRequest
        )
      ) {
        return false;
      }
      if (
        statusFilter === 'OCCUPIED' &&
        !(
          table.isActive &&
          (table.status === 'OCUPADA' ||
            table.status === 'POR_COBRAR' ||
            (!table.activeSession && Boolean(table.openRequest)))
        )
      ) {
        return false;
      }
      if (term.length === 0) return true;
      return normalizeSearch(
        `mesa ${table.number} ${table.name ?? ''} ${table.zone ?? ''}`,
      ).includes(term);
    });
  }, [zoneTables, statusFilter, search]);

  const canOpenSession = can(PERMISSIONS.mesas.sesiones.abrir);
  const canManage = can(PERMISSIONS.mesas.gestionar);
  const canViewQr = can(PERMISSIONS.mesas.qr.generar);

  const onTileClick = (table: TableResponse): void => {
    if (!table.isActive || table.status === 'INACTIVA') return;
    if (!table.activeSession && table.openRequest) {
      setActionTable(table);
      return;
    }
    if (table.activeSession) {
      navigate(`/mesas/${table.id}`);
      return;
    }
    if (canOpenSession) {
      setAccountMode('SHARED');
      setOpenTable(table);
      return;
    }
    navigate(`/mesas/${table.id}`);
  };

  const stats: Array<{
    key: StatusFilter;
    label: string;
    count: number;
    tone: string;
  }> = [
    {
      key: 'ALL',
      label: 'Total',
      count: totalCount,
      tone: 'bg-accent text-accent-ink',
    },
    {
      key: 'FREE',
      label: 'Dispo.',
      count: freeCount,
      tone: 'bg-emerald-400/15 text-emerald-300',
    },
    {
      key: 'OCCUPIED',
      label: 'Ocup.',
      count: occupiedCount,
      tone: 'bg-rose-400/15 text-rose-300',
    },
  ];

  return (
    <div>
      <PageHeader
        title="Mesas"
        subtitle="Estado de las mesas por área. Toca una mesa libre para abrirla o una ocupada para ver su cuenta."
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => void tablesQuery.refetch()}
              disabled={tablesQuery.isFetching}
              aria-label="Actualizar mesas"
            >
              <RefreshCw
                className={cn('h-4 w-4', tablesQuery.isFetching && 'animate-spin')}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">Actualizar</span>
            </Button>
            {canManage ? (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Nueva mesa
              </Button>
            ) : null}
          </>
        }
      />

      {tablesQuery.isLoading ? <TablesSkeleton /> : null}
      {tablesQuery.isError ? (
        <ErrorState message={errorMessage(tablesQuery.error)} onRetry={() => void tablesQuery.refetch()} />
      ) : null}

      {tablesQuery.data && tables.length === 0 ? (
        <EmptyState
          title="Aún no hay mesas"
          description="Crea tus mesas para empezar a abrir sesiones y tomar pedidos."
          action={
            canManage ? (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Nueva mesa
              </Button>
            ) : null
          }
        />
      ) : null}

      {tablesQuery.data && tables.length > 0 ? (
        <div className="space-y-4">
          <section aria-label="Filtrar por área">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
              Seleccionar área
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={zoneFilter === 'ALL'}
                onClick={() => setZoneFilter('ALL')}
                className={cn(
                  'h-9 rounded-lg border px-3.5 text-xs font-medium transition-colors duration-200',
                  zoneFilter === 'ALL'
                    ? 'border-transparent bg-accent text-accent-ink'
                    : 'border-line bg-surface text-muted hover:border-accent/40 hover:text-ink',
                )}
              >
                Todas
              </button>
              {zones.map((zoneLabel) => {
                const active = zoneFilter === zoneLabel;
                return (
                  <button
                    key={zoneLabel}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setZoneFilter(zoneLabel)}
                    className={cn(
                      'h-9 rounded-lg border px-3.5 text-xs font-medium transition-colors duration-200',
                      active
                        ? 'border-transparent bg-accent text-accent-ink'
                        : 'border-line bg-surface text-muted hover:border-accent/40 hover:text-ink',
                    )}
                  >
                    {zoneLabel}
                  </button>
                );
              })}
            </div>
          </section>

          <section
            className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center"
            aria-label="Resumen y búsqueda"
            data-tour="tables-filters"
          >
            <div className="grid grid-cols-3 gap-2 sm:flex sm:shrink-0 sm:items-center sm:gap-1.5 sm:gap-2">
              {stats.map((stat) => {
                const active = statusFilter === stat.key;
                return (
                  <button
                    key={stat.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStatusFilter(stat.key)}
                    className={cn(
                      'flex min-w-0 flex-col items-center gap-1 rounded-xl px-1.5 py-1.5 transition-colors duration-150 hover:bg-panel/60 sm:min-w-14 sm:py-1',
                      active && 'bg-panel/80',
                    )}
                  >
                    <span
                      className={cn(
                        'font-mono flex h-9 min-w-9 items-center justify-center rounded-full px-2 text-sm font-bold',
                        stat.tone,
                      )}
                    >
                      {stat.count}
                    </span>
                    <span className="text-[10px] font-semibold uppercase leading-tight tracking-wide text-muted">
                      {stat.label}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="relative w-full sm:min-w-[9.5rem] sm:flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
              <Input
                aria-label="Buscar mesa"
                placeholder="Buscar mesa"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="h-10 rounded-lg pl-9"
              />
            </div>
          </section>

          {visibleTables.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-surface/50 px-4 py-10 text-center">
              <p className="text-sm font-medium text-ink">No hay mesas con esos filtros</p>
              <p className="mt-1 text-xs text-muted">
                Prueba con otra área, limpia la búsqueda o cambia el estado seleccionado.
              </p>
              <Button
                variant="secondary"
                size="sm"
                className="mt-4"
                onClick={() => {
                  setZoneFilter('ALL');
                  setStatusFilter('ALL');
                  setSearch('');
                }}
              >
                Limpiar filtros
              </Button>
            </div>
          ) : (
            <div
        className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6"
        data-tour="tables-grid"
      >
              {visibleTables.map((table) => {
                const tone = tableTone(table);
                const total = tableTotal(table);
                const pendingRequest = table.activeSession ? null : table.openRequest;
                const detail = pendingRequest
                  ? `${pendingRequest.alias} · ${pendingRequest.itemCount} ítem${pendingRequest.itemCount === 1 ? '' : 's'}`
                  : [table.name, table.zone].filter(Boolean).join(' · ') ||
                    (table.isActive ? 'Sin detalles' : 'Mesa inactiva');
                const clickable = table.isActive && table.status !== 'INACTIVA';
                return (
                  <div
                    key={table.id}
                    className={cn(
                      'group relative min-h-[136px] rounded-2xl border transition-[transform,border-color,background-color,box-shadow] duration-200 ease-out',
                      tone.card,
                      clickable
                        ? 'hover:-translate-y-0.5 active:scale-[0.985]'
                        : 'opacity-65',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => onTileClick(table)}
                      disabled={!clickable}
                      className="flex h-full w-full flex-col items-center justify-center gap-1 rounded-2xl px-3 py-5 text-center disabled:cursor-default"
                    >
                      <span className="font-display max-w-full truncate text-base font-semibold tracking-tight text-ink sm:text-lg">
                        Mesa {table.number}
                      </span>
                      <span className={cn('text-xs font-medium', tone.status)}>
                        {tableStatusLabel(table)}
                      </span>
                      <span className="max-w-full truncate text-[11px] text-muted">{detail}</span>
                      {pendingRequest ? (
                        <span className={cn('font-mono mt-1 text-[13px] font-semibold', tone.amount)}>
                          S/ {pendingRequest.estimatedTotal}
                        </span>
                      ) : table.activeSession ? (
                        <span className={cn('font-mono mt-1 text-[13px] font-semibold', tone.amount)}>
                          S/ {total.toFixed(2)}
                        </span>
                      ) : null}
                    </button>
                    <button
                      type="button"
                      aria-label={`Opciones de la mesa ${table.number}`}
                      onClick={() => setActionTable(table)}
                      className="absolute right-1.5 top-1.5 flex h-9 w-9 items-center justify-center rounded-lg text-muted opacity-80 transition-colors hover:bg-black/20 hover:text-ink focus-visible:opacity-100 sm:h-8 sm:w-8 sm:opacity-0 sm:group-hover:opacity-100"
                    >
                      <MoreVertical className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      <Dialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Nueva mesa"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancelar
            </Button>
            <Button loading={createMutation.isPending} onClick={() => createMutation.mutate()}>
              Crear mesa
            </Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Número o código" htmlFor="table-number">
            <Input id="table-number" value={number} maxLength={20} onChange={(e) => setNumber(e.target.value)} />
          </Field>
          <Field label="Capacidad (opcional)" htmlFor="table-capacity">
            <Input
              id="table-capacity"
              type="number"
              min="1"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
            />
          </Field>
          <Field label="Nombre (opcional)" htmlFor="table-name">
            <Input id="table-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Zona (opcional)" htmlFor="table-zone">
            <ZoneSelect
              id="table-zone"
              value={zone}
              onChange={setZone}
              zones={zones}
              usageCount={
                zone ? tables.filter((table) => (table.zone?.trim() ?? '') === zone).length : 0
              }
              canManage={canManage}
              onRenameZone={renameZone}
            />
          </Field>
          {formError ? (
            <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200 sm:col-span-2">
              {formError}
            </p>
          ) : null}
        </div>
      </Dialog>

      <Dialog
        open={openTable !== null}
        onOpenChange={(open) => {
          if (!open) setOpenTable(null);
        }}
        title={openTable ? `Abrir mesa ${openTable.number}` : 'Abrir mesa'}
        description="Se creará la sesión de la mesa y su primera cuenta."
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpenTable(null)}>
              Cancelar
            </Button>
            <Button loading={openSessionMutation.isPending} onClick={() => openSessionMutation.mutate()}>
              Abrir mesa
            </Button>
          </>
        }
      >
        <Field label="Modo de cuenta">
          <Select
            value={accountMode}
            onChange={(e) => setAccountMode(e.target.value as 'SHARED' | 'SPLIT')}
          >
            <option value="SHARED">Compartida (una cuenta para toda la mesa)</option>
            <option value="SPLIT">Separada (puedes dividirla después)</option>
          </Select>
        </Field>
      </Dialog>

      <Dialog
        open={actionTable !== null}
        onOpenChange={(open) => {
          if (!open) setActionTable(null);
        }}
        title={
          actionTable
            ? actionTable.openRequest && !actionTable.activeSession
              ? `Mesa ${actionTable.number} solicita abrir`
              : `Mesa ${actionTable.number}`
            : 'Mesa'
        }
        description={
          actionTable
            ? actionTable.openRequest && !actionTable.activeSession
              ? 'El cliente espera para enviar su pedido.'
              : [actionTable.name, actionTable.zone, tableStatusLabel(actionTable)]
                  .filter(Boolean)
                  .join(' · ')
            : undefined
        }
        footer={
          actionTable ? (
            actionTable.openRequest && !actionTable.activeSession ? (
              <>
                <Button
                  variant="secondary"
                  loading={rejectRequestMutation.isPending}
                  disabled={acceptRequestMutation.isPending}
                  onClick={() => rejectRequestMutation.mutate(actionTable)}
                >
                  Rechazar
                </Button>
                <Button
                  loading={acceptRequestMutation.isPending}
                  disabled={rejectRequestMutation.isPending}
                  onClick={() => acceptRequestMutation.mutate(actionTable)}
                >
                  Aceptar y abrir
                </Button>
              </>
            ) : (
              <>
                {canManage && actionTable.isActive && !actionTable.activeSession ? (
                  <Button
                    variant="danger"
                    loading={deactivateMutation.isPending}
                    onClick={() => {
                      if (window.confirm(`¿Desactivar la mesa ${actionTable.number}?`)) {
                        deactivateMutation.mutate(actionTable.id);
                      }
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Desactivar
                  </Button>
                ) : null}
                <Button variant="secondary" onClick={() => setActionTable(null)}>
                  Cerrar
                </Button>
              </>
            )
          ) : null
        }
      >
        {actionTable ? (
          actionTable.openRequest && !actionTable.activeSession ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-sky-400/25 bg-sky-400/[0.08] px-3.5 py-3 text-sm">
                <p className="font-medium text-ink">{actionTable.openRequest.alias}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {actionTable.openRequest.itemCount} ítem(s) · S/ {actionTable.openRequest.estimatedTotal}
                </p>
              </div>
              <ul className="space-y-1.5">
                {actionTable.openRequest.items.map((item) => (
                  <li
                    key={`${item.productId}-${item.name}`}
                    className="flex items-start justify-between gap-3 rounded-lg border border-line bg-canvas/40 px-3 py-2 text-sm"
                  >
                    <span className="min-w-0">
                      <span className="font-medium text-ink">
                        {formatQty(item.quantity)} × {item.name}
                      </span>
                      {item.notes ? (
                        <span className="mt-0.5 block text-xs text-muted">{item.notes}</span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-ink">
                      S/ {item.lineTotal}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="space-y-2">
              {actionTable.activeSession ? (
                <Button
                  className="w-full justify-start"
                  onClick={() => {
                    const id = actionTable.id;
                    setActionTable(null);
                    navigate(`/mesas/${id}`);
                  }}
                >
                  Ver mesa y cuenta
                </Button>
              ) : actionTable.isActive && canOpenSession ? (
                <Button
                  className="w-full justify-start"
                  onClick={() => {
                    const table = actionTable;
                    setActionTable(null);
                    setAccountMode('SHARED');
                    setOpenTable(table);
                  }}
                >
                  Abrir mesa
                </Button>
              ) : null}
              {actionTable.isActive && canViewQr ? (
                <Button
                  variant="secondary"
                  className="w-full justify-start"
                  onClick={() => {
                    const id = actionTable.id;
                    setActionTable(null);
                    navigate(`/mesas/${id}`);
                  }}
                >
                  <QrCode className="h-4 w-4" aria-hidden="true" />
                  Ver QR de la mesa
                </Button>
              ) : null}
              {actionTable.activeSession ? (
                <div className="rounded-lg border border-line bg-canvas/50 px-3 py-2.5 text-xs text-muted">
                  Sesión N.° {actionTable.activeSession.id} · {actionTable.activeSession.checks.length}{' '}
                  cuenta(s) · total S/ {tableTotal(actionTable).toFixed(2)}
                </div>
              ) : null}
            </div>
          )
        ) : null}
      </Dialog>
    </div>
  );
}
