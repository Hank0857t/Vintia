import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  Clock,
  Package,
  RefreshCw,
  Timer,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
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
import { api, errorMessage } from '../lib/api';
import { formatSeconds, localDateOffset, localToday } from '../lib/format';
import type {
  DashboardCashResponse,
  DashboardLowStockResponse,
  DashboardPurchasesResponse,
  DashboardSalesResponse,
  DashboardSummaryResponse,
  DashboardTimesResponse,
  DashboardTopProductsResponse,
} from '../lib/types';

type SalesGroupBy = DashboardSalesResponse['groupBy'];

function numeric(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  hint?: string;
  icon: ReactNode;
  tone?: 'neutral' | 'success' | 'danger' | 'accent';
}): React.JSX.Element {
  const toneClass =
    tone === 'success'
      ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25'
      : tone === 'danger'
        ? 'text-red-300 bg-red-500/10 border-red-500/25'
        : tone === 'accent'
          ? 'text-amber-300 bg-amber-500/10 border-amber-500/25'
          : 'text-slate-300 bg-panel border-line';
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
          <p className="mt-1 truncate text-2xl font-semibold tabular-nums text-ink">{value}</p>
          {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
        </div>
        <span className={`rounded-lg border p-2 ${toneClass}`} aria-hidden="true">
          {icon}
        </span>
      </div>
    </Card>
  );
}

function BarList({
  items,
  emptyText,
}: {
  items: Array<{ label: string; value: number; display: string; meta?: string }>;
  emptyText: string;
}): React.JSX.Element {
  if (items.length === 0) {
    return <p className="py-6 text-center text-sm text-muted">{emptyText}</p>;
  }
  const max = Math.max(...items.map((item) => item.value), 0);
  return (
    <ul className="max-h-80 space-y-2.5 overflow-y-auto pr-1 scrollbar-thin">
      {items.map((item, index) => (
        <li key={`${item.label}-${index}`} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-sm">
          <span className="truncate text-slate-300" title={item.label}>
            {item.label}
          </span>
          <span className="h-2.5 overflow-hidden rounded-full bg-panel" aria-hidden="true">
            <span
              className="block h-full rounded-full bg-accent"
              style={{ width: max > 0 ? `${Math.max(2, (item.value / max) * 100)}%` : '0%' }}
            />
          </span>
          <span className="whitespace-nowrap text-right tabular-nums text-ink">
            {item.display}
            {item.meta ? <span className="ml-1.5 text-xs text-muted">{item.meta}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

const GROUP_BY_LABEL: Record<SalesGroupBy, string> = {
  day: 'Por día',
  week: 'Por semana',
  month: 'Por mes',
  hour: 'Por hora',
  table: 'Por mesa',
};

export function DashboardPage(): React.JSX.Element {
  const [from, setFrom] = useState(localDateOffset(-6));
  const [to, setTo] = useState(localToday());
  const [groupBy, setGroupBy] = useState<SalesGroupBy>('day');
  const invalidRange = from > to;
  const rangeQuery = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

  const overviewQuery = useQuery({
    queryKey: ['dashboard', 'overview', from, to],
    enabled: !invalidRange,
    queryFn: async () => {
      const [summary, top, purchases, cash, lowStock, times] = await Promise.all([
        api<DashboardSummaryResponse>(`/dashboard/resumen?${rangeQuery}`),
        api<DashboardTopProductsResponse>(`/dashboard/productos-top?${rangeQuery}&limit=10`),
        api<DashboardPurchasesResponse>(`/dashboard/compras?${rangeQuery}&groupBy=day`),
        api<DashboardCashResponse>(`/dashboard/caja?${rangeQuery}`),
        api<DashboardLowStockResponse>('/dashboard/stock-bajo'),
        api<DashboardTimesResponse>(`/dashboard/tiempos?${rangeQuery}`),
      ]);
      return { summary, top, purchases, cash, lowStock, times };
    },
  });

  const salesQuery = useQuery({
    queryKey: ['dashboard', 'sales', from, to, groupBy],
    enabled: !invalidRange,
    queryFn: () => api<DashboardSalesResponse>(`/dashboard/ventas?${rangeQuery}&groupBy=${groupBy}`),
  });

  const data = overviewQuery.data;

  const applyPreset = (days: number): void => {
    setTo(localToday());
    setFrom(localDateOffset(-(days - 1)));
  };

  return (
    <div>
      <PageHeader
        title="Dashboard"
        subtitle="Ventas, caja, compras y operación del local por rango de fechas."
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => applyPreset(1)}>
              Hoy
            </Button>
            <Button variant="secondary" size="sm" onClick={() => applyPreset(7)}>
              7 días
            </Button>
            <Button variant="secondary" size="sm" onClick={() => applyPreset(30)}>
              30 días
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={overviewQuery.isFetching || salesQuery.isFetching}
              onClick={() => {
                void overviewQuery.refetch();
                void salesQuery.refetch();
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Actualizar
            </Button>
          </>
        }
      />

      <Card className="mb-5" data-tour="dashboard-filters">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="dash-from" className="mb-1 block text-xs font-medium text-muted">
              Desde
            </label>
            <Input
              id="dash-from"
              type="date"
              className="w-44"
              value={from}
              max={to || undefined}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="dash-to" className="mb-1 block text-xs font-medium text-muted">
              Hasta
            </label>
            <Input
              id="dash-to"
              type="date"
              className="w-44"
              value={to}
              min={from || undefined}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
          <p className="ml-auto text-xs text-muted">
            Zona horaria del local: America/Lima · rango máximo 366 días
          </p>
        </div>
        {invalidRange ? (
          <p role="alert" className="mt-3 text-sm text-red-300">
            La fecha «Desde» no puede ser posterior a «Hasta».
          </p>
        ) : null}
      </Card>

      {!invalidRange && overviewQuery.isLoading ? <LoadingBlock label="Calculando métricas…" /> : null}
      {!invalidRange && overviewQuery.isError ? (
        <ErrorState
          message={errorMessage(overviewQuery.error)}
          onRetry={() => void overviewQuery.refetch()}
        />
      ) : null}

      {data ? (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-tour="dashboard-kpis">
            <StatCard
              label="Ventas"
              value={`S/ ${data.summary.salesTotal}`}
              hint={`${data.summary.deliveredItems} ítem(s) entregados · ${data.summary.tickets} cuenta(s)`}
              icon={<TrendingUp className="h-5 w-5" />}
              tone="success"
            />
            <StatCard
              label="Ticket promedio"
              value={`S/ ${data.summary.averageTicket}`}
              hint="Ventas entregadas / cuentas con consumo"
              icon={<BarChart3 className="h-5 w-5" />}
              tone="accent"
            />
            <StatCard
              label="Tiempo de atención"
              value={formatSeconds(data.summary.averageServiceSeconds)}
              hint={`Aceptar: ${formatSeconds(data.summary.averageAcceptSeconds)}`}
              icon={<Timer className="h-5 w-5" />}
            />
            <StatCard
              label="Pedidos anulados"
              value={String(data.summary.cancelledCount)}
              hint={`Monto anulado: S/ ${data.summary.cancelledTotal}`}
              icon={<TrendingDown className="h-5 w-5" />}
              tone={data.summary.cancelledCount > 0 ? 'danger' : 'neutral'}
            />
            <StatCard
              label="Stock bajo"
              value={String(data.summary.lowStockCount)}
              hint="Productos activos en o bajo el mínimo"
              icon={<AlertTriangle className="h-5 w-5" />}
              tone={data.summary.lowStockCount > 0 ? 'accent' : 'success'}
            />
            <StatCard
              label="Mesas abiertas"
              value={String(data.summary.openTables)}
              hint="Ocupadas o por cobrar"
              icon={<Users className="h-5 w-5" />}
            />
          </div>

          <div className="mb-5 grid gap-4 xl:grid-cols-2">
            <Card>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">Ventas por periodo</h2>
                <div className="w-40">
                  <Select
                    aria-label="Agrupar ventas"
                    value={groupBy}
                    onChange={(event) => setGroupBy(event.target.value as SalesGroupBy)}
                  >
                    {(Object.keys(GROUP_BY_LABEL) as SalesGroupBy[]).map((option) => (
                      <option key={option} value={option}>
                        {GROUP_BY_LABEL[option]}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              {salesQuery.isLoading ? <LoadingBlock /> : null}
              {salesQuery.isError ? (
                <ErrorState
                  message={errorMessage(salesQuery.error)}
                  onRetry={() => void salesQuery.refetch()}
                />
              ) : null}
              {salesQuery.data ? (
                <>
                  <BarList
                    emptyText="Sin ventas entregadas en el rango."
                    items={salesQuery.data.series.map((point) => ({
                      label: groupBy === 'table' ? point.label : point.bucket,
                      value: numeric(point.total),
                      display: `S/ ${point.total}`,
                      meta: `${point.items} ítem(s)`,
                    }))}
                  />
                  <p className="mt-3 border-t border-line pt-3 text-xs text-muted">
                    Las ventas se asignan por la hora de entrega (`deliveredAt`) de cada ítem.
                  </p>
                </>
              ) : null}
            </Card>

            <Card>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Package className="h-4 w-4 text-accent" aria-hidden="true" />
                  Productos más vendidos
                </h2>
                <Badge>{data.top.items.length}</Badge>
              </div>
              {data.top.items.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted">
                  Sin productos entregados en el rango.
                </p>
              ) : (
                <div className="max-h-80 overflow-auto scrollbar-thin">
                  <table className={tableClass}>
                    <thead>
                      <tr>
                        <th className={thClass}>#</th>
                        <th className={thClass}>Producto</th>
                        <th className={thClass}>Cant.</th>
                        <th className={thClass}>Ingresos</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.top.items.map((item, index) => (
                        <tr key={item.productId}>
                          <td className={tdClass}>{index + 1}</td>
                          <td className={tdClass}>
                            <p className="font-medium">{item.name}</p>
                            <p className="text-xs text-muted">{item.lines} línea(s)</p>
                          </td>
                          <td className={tdClass}>{item.quantity}</td>
                          <td className={tdClass}>S/ {item.revenue}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>

          <div className="mb-5 grid gap-4 xl:grid-cols-2">
            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">Compras por periodo</h2>
                <p className="text-sm text-muted">
                  Total <span className="font-semibold text-ink">S/ {data.purchases.total}</span> ·{' '}
                  {data.purchases.count} compra(s)
                </p>
              </div>
              <BarList
                emptyText="Sin compras recibidas en el rango."
                items={data.purchases.series.map((point) => ({
                  label: point.bucket,
                  value: numeric(point.total),
                  display: `S/ ${point.total}`,
                  meta: `${point.count} compra(s)`,
                }))}
              />
              <p className="mt-3 border-t border-line pt-3 text-xs text-muted">
                Solo compras en estado RECIBIDA (las anuladas no suman).
              </p>
            </Card>

            <Card>
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                <Wallet className="h-4 w-4 text-accent" aria-hidden="true" />
                Caja: ingresos vs egresos
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-line bg-panel/50 p-3">
                  <p className="text-xs text-muted">Ingresos</p>
                  <p className="mt-1 text-xl font-semibold text-emerald-300">S/ {data.cash.totalIncome}</p>
                </div>
                <div className="rounded-lg border border-line bg-panel/50 p-3">
                  <p className="text-xs text-muted">Egresos</p>
                  <p className="mt-1 text-xl font-semibold text-red-300">S/ {data.cash.totalExpense}</p>
                </div>
              </div>
              <div className="mt-4">
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
                  Cobros por medio de pago
                </p>
                <ul className="space-y-1.5 text-sm">
                  {(['EFECTIVO', 'TARJETA', 'YAPE_PLIN', 'OTRO'] as const).map((method) => (
                    <li key={method} className="flex items-center justify-between gap-3">
                      <span className="text-slate-300">{method}</span>
                      <span className="tabular-nums">S/ {data.cash.byPaymentMethod[method]}</span>
                    </li>
                  ))}
                </ul>
              </div>
              {data.cash.series.length > 0 ? (
                <div className="mt-4 border-t border-line pt-3">
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
                    Movimientos por día
                  </p>
                  <BarList
                    emptyText="Sin movimientos."
                    items={data.cash.series.map((point) => ({
                      label: point.bucket,
                      value: numeric(point.income),
                      display: `S/ ${point.income}`,
                      meta: `egresos S/ ${point.expense}`,
                    }))}
                  />
                </div>
              ) : null}
            </Card>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <AlertTriangle className="h-4 w-4 text-amber-300" aria-hidden="true" />
                  Stock bajo
                </h2>
                <Link to="/inventario/stock" className="text-xs text-accent hover:underline">
                  Ver stock
                </Link>
              </div>
              {data.lowStock.items.length === 0 ? (
                <EmptyState
                  title="Sin alertas de stock"
                  description="Todos los productos activos están por encima de su stock mínimo."
                />
              ) : (
                <div className="max-h-80 overflow-auto scrollbar-thin">
                  <table className={tableClass}>
                    <thead>
                      <tr>
                        <th className={thClass}>Producto</th>
                        <th className={thClass}>Actual</th>
                        <th className={thClass}>Mínimo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.lowStock.items.map((item) => (
                        <tr key={item.productId}>
                          <td className={tdClass}>
                            <p className="font-medium">{item.name}</p>
                            <p className="text-xs text-muted">
                              {item.categoryName}
                              {item.sku ? ` · ${item.sku}` : ''}
                            </p>
                          </td>
                          <td className={tdClass}>
                            <Badge tone="accent">
                              {item.quantity} {item.unit}
                            </Badge>
                          </td>
                          <td className={tdClass}>{item.minStock}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            <Card>
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                <Clock className="h-4 w-4 text-accent" aria-hidden="true" />
                Tiempos de atención
              </h2>
              <dl className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-line bg-panel/50 p-3">
                  <dt className="text-xs text-muted">Pedido → aceptado</dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums">
                    {formatSeconds(data.times.avgToAcceptSeconds)}
                  </dd>
                  <dd className="text-xs text-muted">{data.times.acceptedSamples} muestra(s)</dd>
                </div>
                <div className="rounded-lg border border-line bg-panel/50 p-3">
                  <dt className="text-xs text-muted">Pedido → entregado</dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums">
                    {formatSeconds(data.times.avgToDeliverSeconds)}
                  </dd>
                  <dd className="text-xs text-muted">{data.times.deliveredSamples} muestra(s)</dd>
                </div>
                <div className="rounded-lg border border-line bg-panel/50 p-3">
                  <dt className="text-xs text-muted">Aceptado → entregado</dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums">
                    {formatSeconds(data.times.avgAcceptToDeliverSeconds)}
                  </dd>
                  <dd className="text-xs text-muted">Solo pedidos entregados</dd>
                </div>
              </dl>
              <p className="mt-3 text-xs text-muted">
                Promedios calculados sobre pedidos creados en el rango seleccionado.
              </p>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
