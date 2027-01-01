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
import { DateRangePicker } from '../components/DatePicker';
import { api, downloadFile, errorMessage } from '../lib/api';
import { useAuthStore } from '../lib/auth-store';
import { formatQty, formatSeconds, localDateOffset, localToday } from '../lib/format';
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

function formatBucketLabel(value: string): string {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (day) {
    const date = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
    return new Intl.DateTimeFormat('es-PE', { day: '2-digit', month: 'short' })
      .format(date)
      .replace('.', '');
  }
  const hour = /^\d{4}-\d{2}-\d{2}[ T](\d{2})/.exec(value);
  if (hour) return `${hour[1]}h`;
  return value;
}

function compactDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`;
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
  tone?: 'neutral' | 'success' | 'danger' | 'accent' | 'info';
}): React.JSX.Element {
  const toneClass =
    tone === 'success'
      ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/20'
      : tone === 'danger'
        ? 'text-red-300 bg-red-500/10 border-red-500/20'
        : tone === 'accent'
          ? 'text-amber-300 bg-amber-500/10 border-amber-500/20'
          : tone === 'info'
            ? 'text-sky-300 bg-sky-500/10 border-sky-500/20'
            : 'text-muted bg-panel border-line';
  return (
            <Card className="p-3 sm:p-3.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[9.5px] font-semibold uppercase leading-tight tracking-[0.08em] text-muted sm:truncate">
            {label}
          </p>
          <p className="mt-1.5 text-lg font-semibold leading-tight tracking-tight tabular-nums text-ink sm:text-[1.3rem]">
            {value}
          </p>
          {hint ? <p className="mt-1.5 text-[10.5px] text-muted sm:truncate">{hint}</p> : null}
        </div>
        <span
          className={`hidden h-7 w-7 shrink-0 items-center justify-center rounded-lg border sm:flex ${toneClass}`}
          aria-hidden="true"
        >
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
  const isPreset = (days: number): boolean =>
    to === localToday() && from === localDateOffset(-(days - 1));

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
      label: groupBy === 'table' ? point.label : formatBucketLabel(point.bucket),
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
      <PageHeader
        title="Dashboard"
        subtitle="Ventas, caja y operación del local."
        actions={
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-1.5">
            <div
              data-tour="dashboard-filters"
              className="grid w-full gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:gap-1.5"
            >
              <DateRangePicker
                from={from}
                to={to}
                onChange={(next) => {
                  setFrom(next.from);
                  setTo(next.to);
                }}
              />
              <div
                role="group"
                aria-label="Periodo rápido"
                className="grid h-11 w-full grid-cols-3 items-center rounded-lg border border-line bg-surface p-0.5 sm:flex sm:h-9 sm:w-auto"
              >
                {([1, 7, 30] as const).map((days) => {
                  const active = isPreset(days);
                  return (
                    <button
                      key={days}
                      type="button"
                      aria-pressed={active}
                      onClick={() => applyPreset(days)}
                      className={
                        active
                          ? 'h-10 rounded-md bg-accent/15 px-2.5 text-center text-xs font-semibold text-accent sm:h-8'
                          : 'h-10 rounded-md px-2.5 text-center text-xs font-medium text-muted transition-colors hover:text-ink sm:h-8'
                      }
                    >
                      {days === 1 ? 'Hoy' : `${days} días`}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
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
                aria-label="Exportar Excel"
                onClick={() => void exportExcel()}
              >
                <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="sm:hidden">Excel</span>
                <span className="hidden sm:inline">Exportar Excel</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={invalidRange || !data}
                aria-label="Exportar PDF"
                onClick={exportPdf}
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="sm:hidden">PDF</span>
                <span className="hidden sm:inline">Exportar PDF</span>
              </Button>
            </div>
          </div>
        }
      />
      {invalidRange ? (
        <p
          role="alert"
          className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300"
        >
          La fecha «Desde» no puede ser posterior a «Hasta».
        </p>
      ) : null}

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
            className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6"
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
              value={compactDuration(data.summary.averageServiceSeconds)}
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

          <div className="grid gap-4 xl:grid-cols-[minmax(0,2.05fr)_minmax(310px,1fr)]">
            <div className="min-w-0 space-y-4">
              <ChartCard
                title="Tendencia de ventas"
                icon={<TrendingUp className="h-4 w-4 text-accent" aria-hidden="true" />}
                action={
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-muted">Agrupar por</span>
                    <div className="w-28">
                      <Select
                        aria-label="Agrupar ventas"
                        value={groupBy}
                        onChange={(event) => setGroupBy(event.target.value as SalesGroupBy)}
                        className="h-8 py-1 text-xs"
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
                    height={250}
                    ariaLabel="Tendencia de ventas por periodo"
                    emptyText="Sin ventas entregadas en el rango."
                  />
                ) : null}
              </ChartCard>

              <ChartCard
                title="Ventas por hora"
                icon={<Clock className="h-4 w-4 text-accent" aria-hidden="true" />}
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
                    height={205}
                    ariaLabel="Histograma de ventas acumuladas por hora del día"
                    emptyText="Sin ventas por hora en el rango."
                  />
                ) : null}
              </ChartCard>

              <div className="grid gap-4 sm:grid-cols-2">
                <ChartCard
                  title="Compras"
                  icon={<BarChart3 className="h-4 w-4 text-info" aria-hidden="true" />}
                  action={
                    <span className="font-mono text-xs text-muted">S/ {data.purchases.total}</span>
                  }
                >
                  <BarChart
                    color="var(--color-info)"
                    height={165}
                    points={data.purchases.series.map((point) => ({
                      label: formatBucketLabel(point.bucket),
                      value: numeric(point.total),
                      display: `S/ ${point.total}`,
                    }))}
                    ariaLabel="Compras recibidas por día"
                    emptyText="Sin compras recibidas."
                  />
                </ChartCard>

                <ChartCard
                  title="Flujo de caja"
                  icon={<Wallet className="h-4 w-4 text-success" aria-hidden="true" />}
                  action={
                    <span className="font-mono text-[11px] text-muted">
                      +S/ {data.cash.totalIncome} · −S/ {data.cash.totalExpense}
                    </span>
                  }
                >
                  <BarChart
                    color="var(--color-success)"
                    secondaryColor="var(--color-danger)"
                    height={165}
                    points={data.cash.series.map((point) => ({
                      label: formatBucketLabel(point.bucket),
                      value: numeric(point.income),
                      secondary: numeric(point.expense),
                      display: `S/ ${point.income}`,
                    }))}
                    ariaLabel="Ingresos y egresos de caja por día"
                    emptyText="Sin movimientos de caja."
                  />
                </ChartCard>
              </div>
            </div>

            <div className="min-w-0 space-y-4">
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
                  {data.times.deliveredSamples} pedido(s) entregado(s) ·{' '}
                  {data.times.acceptedSamples} aceptado(s)
                </p>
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
                    meta: `${formatQty(item.quantity)} uds`,
                  }))}
                />
              </ChartCard>

              <ChartCard
                title="Stock bajo"
                icon={<AlertTriangle className="h-4 w-4 text-amber-300" aria-hidden="true" />}
                action={
                  <Link
                    to="/inventario/stock"
                    className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                  >
                    Ver stock
                    <span aria-hidden="true">→</span>
                  </Link>
                }
              >
                {data.lowStock.items.length === 0 ? (
                  <div className="flex items-start gap-3 rounded-xl border border-amber-500/20 bg-amber-500/[0.06] p-3.5">
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0 text-amber-300"
                      aria-hidden="true"
                    />
                    <p className="text-xs font-medium text-amber-200">
                      Sin alertas de stock. Todo al día.
                    </p>
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {data.lowStock.items.map((item) => (
                      <li
                        key={item.productId}
                        className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/15 bg-amber-500/[0.04] px-3 py-2.5"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <AlertTriangle
                            className="h-3.5 w-3.5 shrink-0 text-amber-300"
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-medium text-ink">
                              {item.name}
                            </p>
                            <p className="truncate text-[11px] text-muted">
                              {item.categoryName} · mín. {formatQty(item.minStock)}
                            </p>
                          </div>
                        </div>
                        <Badge tone="accent">
                          {formatQty(item.quantity)} {item.unit}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </ChartCard>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
