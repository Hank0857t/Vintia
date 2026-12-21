import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  Clock,
  FileSpreadsheet,
  FileText,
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
import { toast } from 'sonner';
import {
  BarChart,
  ChartCard,
  DonutChart,
  HorizontalBars,
  LineChart,
} from '../components/charts';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  LoadingBlock,
  PageHeader,
  Select,
} from '../components/ui';
import { DatePicker } from '../components/DatePicker';
import { api, downloadFile, errorMessage } from '../lib/api';
import { useAuthStore } from '../lib/auth-store';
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

const PAYMENT_METHODS = [
  { key: 'EFECTIVO', label: 'Efectivo', color: 'var(--color-accent)' },
  { key: 'TARJETA', label: 'Tarjeta', color: 'var(--color-info)' },
  { key: 'YAPE_PLIN', label: 'Yape / Plin', color: 'var(--color-secondary)' },
  { key: 'OTRO', label: 'Otro', color: 'var(--color-muted)' },
] as const;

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
          : 'text-muted bg-panel border-line';
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[11px] font-medium uppercase tracking-wide text-muted">
            {label}
          </p>
          <p className="mt-1.5 truncate font-mono text-[1.35rem] font-semibold tabular-nums text-ink">
            {value}
          </p>
          {hint ? <p className="mt-0.5 truncate text-[11px] text-muted">{hint}</p> : null}
        </div>
        <span className={`shrink-0 rounded-lg border p-1.5 ${toneClass}`} aria-hidden="true">
          {icon}
        </span>
      </div>
    </Card>
  );
}

const GROUP_BY_LABEL: Record<SalesGroupBy, string> = {
  day: 'Día',
  week: 'Semana',
  month: 'Mes',
  hour: 'Hora',
  table: 'Mesa',
};

export function DashboardPage(): React.JSX.Element {
  const brandName = useAuthStore((state) => state.user?.settings.brandName ?? 'Vintia');
  const [from, setFrom] = useState(localDateOffset(-6));
  const [to, setTo] = useState(localToday());
  const [groupBy, setGroupBy] = useState<SalesGroupBy>('day');
  const [exportingExcel, setExportingExcel] = useState(false);
  const invalidRange = from > to;
  const rangeQuery = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

  const overviewQuery = useQuery({
    queryKey: ['dashboard', 'overview', from, to],
    enabled: !invalidRange,
    queryFn: async () => {
      const [summary, top, purchases, cash, lowStock, times] = await Promise.all([
        api<DashboardSummaryResponse>(`/dashboard/resumen?${rangeQuery}`),
        api<DashboardTopProductsResponse>(`/dashboard/productos-top?${rangeQuery}&limit=8`),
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

  const hourSalesQuery = useQuery({
    queryKey: ['dashboard', 'sales-hours', from, to],
    enabled: !invalidRange,
    queryFn: () => api<DashboardSalesResponse>(`/dashboard/ventas?${rangeQuery}&groupBy=hour`),
  });

  const data = overviewQuery.data;

  const applyPreset = (days: number): void => {
    setTo(localToday());
    setFrom(localDateOffset(-(days - 1)));
  };

  const exportExcel = async (): Promise<void> => {
    setExportingExcel(true);
    try {
      const file = await downloadFile(
        `/dashboard/exportar/excel?${rangeQuery}`,
        `dashboard_${from}_${to}.xlsx`,
      );
      const url = URL.createObjectURL(file.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.filename;
      link.rel = 'noopener';
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success(`Descarga iniciada: ${file.filename}`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setExportingExcel(false);
    }
  };

  const exportPdf = (): void => {
    toast.info('Elige «Guardar como PDF» en la ventana de impresión.');
    window.setTimeout(() => window.print(), 150);
  };

  const salesPoints =
    salesQuery.data?.series.map((point) => ({
      label: groupBy === 'table' ? point.label : point.bucket,
      value: numeric(point.total),
    })) ?? [];

  const hourlyPoints = (() => {
    const bins = Array.from({ length: 24 }, (_, hour) => ({
      label: `${String(hour).padStart(2, '0')}h`,
      value: 0,
    }));
    for (const point of hourSalesQuery.data?.series ?? []) {
      const hour = Number.parseInt(point.bucket.slice(-5, -3), 10);
      if (Number.isInteger(hour) && hour >= 0 && hour < 24) {
        bins[hour]!.value += numeric(point.total);
      }
    }
    return bins.map((bin) => ({ ...bin, display: `S/ ${bin.value.toFixed(2)}` }));
  })();

  const paymentItems = data
    ? PAYMENT_METHODS.map((method) => ({
        label: method.label,
        value: numeric(data.cash.byPaymentMethod[method.key]),
        display: `S/ ${data.cash.byPaymentMethod[method.key]}`,
        color: method.color,
      }))
    : [];

  const timeItems = data
    ? [
        {
          label: 'Pedido → aceptado',
          value: data.times.avgToAcceptSeconds,
          display: formatSeconds(data.times.avgToAcceptSeconds),
        },
        {
          label: 'Pedido → entregado',
          value: data.times.avgToDeliverSeconds,
          display: formatSeconds(data.times.avgToDeliverSeconds),
        },
        {
          label: 'Aceptado → entregado',
          value: data.times.avgAcceptToDeliverSeconds,
          display: formatSeconds(data.times.avgAcceptToDeliverSeconds),
        },
      ]
    : [];

  return (
    <div>
      <div className="print-only mb-4">
        <p className="font-display text-lg font-semibold text-ink">Dashboard · {brandName}</p>
        <p className="text-xs text-muted">
          Rango {from} a {to}
        </p>
      </div>
      <PageHeader title="Dashboard" subtitle="Ventas, caja y operación del local." />

      <Card className="no-print mb-4" data-tour="dashboard-filters">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="dash-from" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                Desde
              </label>
              <DatePicker
                id="dash-from"
                className="w-44"
                value={from}
                max={to || undefined}
                onChange={(event) => setFrom(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="dash-to" className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                Hasta
              </label>
              <DatePicker
                id="dash-to"
                className="w-44"
                value={to}
                min={from || undefined}
                onChange={(event) => setTo(event.target.value)}
              />
            </div>
          </div>
          <div
            className="flex flex-wrap items-center gap-2"
            data-tour="page-actions"
          >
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
              loading={overviewQuery.isFetching || salesQuery.isFetching || hourSalesQuery.isFetching}
              onClick={() => {
                void overviewQuery.refetch();
                void salesQuery.refetch();
                void hourSalesQuery.refetch();
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Actualizar
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={exportingExcel}
              disabled={invalidRange || overviewQuery.isLoading}
              onClick={() => void exportExcel()}
            >
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
              Exportar Excel
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={invalidRange || !data}
              onClick={exportPdf}
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              Exportar PDF
            </Button>
          </div>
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
          <div
            className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
            data-tour="dashboard-kpis"
          >
            <StatCard
              label="Ventas"
              value={`S/ ${data.summary.salesTotal}`}
              hint={`${data.summary.deliveredItems} ítems`}
              icon={<TrendingUp className="h-4 w-4" />}
              tone="success"
            />
            <StatCard
              label="Ticket prom."
              value={`S/ ${data.summary.averageTicket}`}
              hint={`${data.summary.tickets} cuentas`}
              icon={<BarChart3 className="h-4 w-4" />}
              tone="accent"
            />
            <StatCard
              label="Atención"
              value={formatSeconds(data.summary.averageServiceSeconds)}
              hint={`Aceptar ${formatSeconds(data.summary.averageAcceptSeconds)}`}
              icon={<Timer className="h-4 w-4" />}
            />
            <StatCard
              label="Anulados"
              value={String(data.summary.cancelledCount)}
              hint={`S/ ${data.summary.cancelledTotal}`}
              icon={<TrendingDown className="h-4 w-4" />}
              tone={data.summary.cancelledCount > 0 ? 'danger' : 'neutral'}
            />
            <StatCard
              label="Stock bajo"
              value={String(data.summary.lowStockCount)}
              hint="productos"
              icon={<AlertTriangle className="h-4 w-4" />}
              tone={data.summary.lowStockCount > 0 ? 'accent' : 'success'}
            />
            <StatCard
              label="Mesas abiertas"
              value={String(data.summary.openTables)}
              hint="en salón"
              icon={<Users className="h-4 w-4" />}
            />
          </div>

          <div className="mb-4 grid gap-4 xl:grid-cols-3">
            <ChartCard
              title="Tendencia de ventas"
              icon={<TrendingUp className="h-4 w-4 text-accent" aria-hidden="true" />}
              className="xl:col-span-2"
              action={
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-muted">Agrupar por</span>
                  <div className="w-28">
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
              }
            >
              {salesQuery.isLoading ? <LoadingBlock /> : null}
              {salesQuery.isError ? (
                <ErrorState
                  message={errorMessage(salesQuery.error)}
                  onRetry={() => void salesQuery.refetch()}
                />
              ) : null}
              {salesQuery.data ? (
                <LineChart
                  labels={salesPoints.map((point) => point.label)}
                  series={[
                    {
                      name: 'Ventas',
                      color: 'var(--color-accent)',
                      values: salesPoints.map((point) => point.value),
                    },
                  ]}
                  ariaLabel="Tendencia de ventas por periodo"
                  emptyText="Sin ventas entregadas en el rango."
                />
              ) : null}
            </ChartCard>

            <ChartCard
              title="Medios de pago"
              icon={<Wallet className="h-4 w-4 text-accent" aria-hidden="true" />}
            >
              <DonutChart
                items={paymentItems}
                centerLabel="Cobrado"
                centerValue={`S/ ${data.cash.totalIncome}`}
                ariaLabel="Distribución de cobros por medio de pago"
              />
            </ChartCard>
          </div>

          <div className="mb-4 grid gap-4 xl:grid-cols-3">
            <ChartCard
              title="Ventas por hora"
              icon={<Clock className="h-4 w-4 text-accent" aria-hidden="true" />}
              className="xl:col-span-2"
            >
              {hourSalesQuery.isLoading ? <LoadingBlock /> : null}
              {hourSalesQuery.isError ? (
                <ErrorState
                  message={errorMessage(hourSalesQuery.error)}
                  onRetry={() => void hourSalesQuery.refetch()}
                />
              ) : null}
              {hourSalesQuery.data ? (
                <BarChart
                  points={hourlyPoints}
                  compact
                  height={200}
                  ariaLabel="Histograma de ventas acumuladas por hora del día"
                  emptyText="Sin ventas por hora en el rango."
                />
              ) : null}
            </ChartCard>

            <ChartCard
              title="Top productos"
              icon={<Package className="h-4 w-4 text-accent" aria-hidden="true" />}
              action={<Badge>{data.top.items.length}</Badge>}
            >
              <HorizontalBars
                emptyText="Sin productos entregados."
                items={data.top.items.map((item) => ({
                  label: item.name,
                  value: numeric(item.revenue),
                  display: `S/ ${item.revenue}`,
                  meta: `${item.quantity} uds`,
                }))}
              />
            </ChartCard>
          </div>

          <div className="mb-4 grid gap-4 xl:grid-cols-3">
            <ChartCard
              title="Compras"
              icon={<BarChart3 className="h-4 w-4 text-accent" aria-hidden="true" />}
              action={<span className="font-mono text-xs text-muted">S/ {data.purchases.total}</span>}
            >
              <BarChart
                color="var(--color-info)"
                points={data.purchases.series.map((point) => ({
                  label: point.bucket,
                  value: numeric(point.total),
                  display: `S/ ${point.total}`,
                }))}
                ariaLabel="Compras recibidas por día"
                emptyText="Sin compras recibidas."
              />
            </ChartCard>

            <ChartCard
              title="Flujo de caja"
              icon={<Wallet className="h-4 w-4 text-accent" aria-hidden="true" />}
              action={
                <span className="font-mono text-[11px] text-muted">
                  +S/ {data.cash.totalIncome} · −S/ {data.cash.totalExpense}
                </span>
              }
            >
              <BarChart
                color="var(--color-success)"
                secondaryColor="var(--color-danger)"
                points={data.cash.series.map((point) => ({
                  label: point.bucket,
                  value: numeric(point.income),
                  secondary: numeric(point.expense),
                  display: `S/ ${point.income}`,
                }))}
                ariaLabel="Ingresos y egresos de caja por día"
                emptyText="Sin movimientos de caja."
              />
            </ChartCard>

            <ChartCard
              title="Tiempos de atención"
              icon={<Timer className="h-4 w-4 text-accent" aria-hidden="true" />}
            >
              <HorizontalBars
                color="var(--color-info)"
                emptyText="Sin muestras en el rango."
                items={timeItems}
              />
              <p className="mt-4 text-[11px] text-muted">
                {data.times.deliveredSamples} pedido(s) entregado(s) ·
                {' '}
                {data.times.acceptedSamples} aceptado(s)
              </p>
            </ChartCard>
          </div>

          <ChartCard
            title="Stock bajo"
            icon={<AlertTriangle className="h-4 w-4 text-amber-300" aria-hidden="true" />}
            action={
              <Link to="/inventario/stock" className="text-xs text-accent hover:underline">
                Ver stock
              </Link>
            }
          >
            {data.lowStock.items.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">Sin alertas de stock.</p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {data.lowStock.items.map((item) => (
                  <li
                    key={item.productId}
                    className="flex items-center justify-between gap-3 rounded-lg border border-line bg-canvas/60 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">{item.name}</p>
                      <p className="truncate text-[11px] text-muted">
                        {item.categoryName} · mín. {item.minStock}
                      </p>
                    </div>
                    <Badge tone="accent">
                      {item.quantity} {item.unit}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </ChartCard>
        </>
      ) : null}
    </div>
  );
}
