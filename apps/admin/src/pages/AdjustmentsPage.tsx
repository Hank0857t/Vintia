import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarClock,
  RefreshCw,
  SlidersHorizontal,
  User,
} from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PERMISSIONS } from '@vintia/shared';
import { Combobox } from '../components/Combobox';
import { DatePicker } from '../components/DatePicker';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingBlock,
  PageHeader,
  Select,
} from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { cn } from '../lib/cn';
import { formatDateTime } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import type { AdjustmentListResponse, ProductListResponse } from '../lib/types';

function formatQty(value: number): string {
  return Number.isFinite(value) ? String(Number(value.toFixed(3))) : '0';
}

export function AdjustmentsPage(): React.JSX.Element {
  const navigate = useNavigate();
  const { can } = usePermissions();
  const canSeeStock = can(PERMISSIONS.inventario.stock.ver);
  const canAdjust = can(PERMISSIONS.inventario.ajustes.crear);
  const canSeeProducts = can(PERMISSIONS.inventario.productos.ver);

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const invalidRange = Boolean(from && to && from > to);
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (typeFilter) params.set('type', typeFilter);
  if (productFilter) params.set('productId', productFilter);

  const query = useQuery({
    queryKey: ['adjustments', from, to, typeFilter, productFilter, page, pageSize],
    queryFn: () => api<AdjustmentListResponse>(`/ajustes-stock?${params.toString()}`),
    enabled: !invalidRange,
  });
  const productsQuery = useQuery({
    queryKey: ['products', 'for-adjustments', productSearch],
    queryFn: () => {
      const productParams = new URLSearchParams({ page: '1', pageSize: '100' });
      if (productSearch.trim()) productParams.set('search', productSearch.trim());
      return api<ProductListResponse>(`/productos?${productParams.toString()}`);
    },
    enabled: canSeeProducts,
  });

  const items = query.data?.items ?? [];
  const total = query.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const fromRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const toRow = Math.min(total, page * pageSize);
  const hasFilters = Boolean(from || to || typeFilter || productFilter);
  const pageAdjustments = items.filter((item) => item.type === 'AJUSTE').length;
  const pageMermas = items.filter((item) => item.type === 'MERMA').length;
  const products = productsQuery.data?.items ?? [];
  const showAdjustButton = canSeeStock && canAdjust;

  const clearFilters = (): void => {
    setFrom('');
    setTo('');
    setTypeFilter('');
    setProductFilter('');
    setProductSearch('');
    setPage(1);
  };

  return (
    <div>
      <PageHeader
        title="Ajustes de stock"
        subtitle="Historial inmutable de ajustes y mermas. Se registran desde la pantalla de Stock."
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
            {showAdjustButton ? (
              <Button size="sm" onClick={() => navigate('/inventario/stock')}>
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                Ajustar stock
              </Button>
            ) : null}
          </>
        }
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Card className="flex items-center gap-3 p-3.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-panel text-accent">
            <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted">Movimientos</p>
            <p className="font-mono text-2xl font-semibold leading-tight text-ink">{total}</p>
          </div>
        </Card>
        <Card className="flex items-center gap-3 p-3.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--color-info)]/10 text-[var(--color-info)]">
            <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted">Ajustes (página)</p>
            <p className="font-mono text-2xl font-semibold leading-tight text-ink">
              {pageAdjustments}
            </p>
          </div>
        </Card>
        <Card className="flex items-center gap-3 p-3.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--color-danger)]/10 text-[var(--color-danger)]">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted">Mermas (página)</p>
            <p className="font-mono text-2xl font-semibold leading-tight text-ink">
              {pageMermas}
            </p>
          </div>
        </Card>
      </div>

      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label
              htmlFor="adjustments-from"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted"
            >
              Desde
            </label>
            <DatePicker
              id="adjustments-from"
              className="w-44"
              value={from}
              max={to || undefined}
              onChange={(event) => {
                setFrom(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <div>
            <label
              htmlFor="adjustments-to"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted"
            >
              Hasta
            </label>
            <DatePicker
              id="adjustments-to"
              className="w-44"
              value={to}
              min={from || undefined}
              onChange={(event) => {
                setTo(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="w-56">
            <label
              htmlFor="adjustments-product"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted"
            >
              Producto
            </label>
            <Combobox
              id="adjustments-product"
              aria-label="Filtrar por producto"
              value={productFilter}
              onChange={(next) => {
                setProductFilter(next);
                setPage(1);
              }}
              placeholder="Todos los productos"
              searchPlaceholder="Buscar producto por nombre o SKU…"
              onSearchChange={setProductSearch}
              loading={productsQuery.isFetching}
              totalMatches={productsQuery.data?.total}
              options={[
                { value: '', label: 'Todos los productos' },
                ...products.map((product) => ({
                  value: String(product.id),
                  label: product.name,
                  description: `${product.category.name} · ${product.unit}`,
                  keywords: `${product.sku ?? ''} ${product.barcode ?? ''}`,
                })),
              ]}
            />
          </div>
          <div className="w-36">
            <label
              htmlFor="adjustments-type"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted"
            >
              Tipo
            </label>
            <Select
              id="adjustments-type"
              className="h-10"
              value={typeFilter}
              onChange={(event) => {
                setTypeFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="">Todos</option>
              <option value="AJUSTE">Ajustes</option>
              <option value="MERMA">Mermas</option>
            </Select>
          </div>
          {hasFilters ? (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              Limpiar filtros
            </Button>
          ) : null}
        </div>
        {invalidRange ? (
          <p role="alert" className="mt-3 text-sm text-red-300">
            La fecha «Desde» no puede ser posterior a «Hasta».
          </p>
        ) : null}
      </Card>

      {query.isLoading ? <LoadingBlock /> : null}
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : null}
      {!invalidRange && query.data && items.length === 0 ? (
        <EmptyState
          title={hasFilters ? 'Sin ajustes con esos filtros' : 'Sin ajustes registrados'}
          description={
            hasFilters
              ? 'Prueba con otro rango de fechas, producto o tipo.'
              : 'Las mermas y correcciones de stock aparecerán aquí.'
          }
          action={
            !hasFilters && showAdjustButton ? (
              <Button onClick={() => navigate('/inventario/stock')}>
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                Ajustar stock
              </Button>
            ) : null
          }
        />
      ) : null}

      {items.length > 0 ? (
        <div className="space-y-2" data-tour="adjustments-list">
          {items.map((item) => {
            const quantity = Number(item.quantity);
            const isMerma = item.type === 'MERMA';
            const isNegative = quantity < 0;
            return (
              <Card key={item.id} className="p-0">
                <div className="flex flex-wrap items-start gap-3 p-4">
                  <span
                    className={cn(
                      'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border',
                      isMerma
                        ? 'border-[var(--color-danger)]/35 bg-[var(--color-danger)]/10 text-[var(--color-danger)]'
                        : 'border-[var(--color-info)]/35 bg-[var(--color-info)]/10 text-[var(--color-info)]',
                    )}
                    aria-hidden="true"
                  >
                    {isMerma ? (
                      <AlertTriangle className="h-4 w-4" />
                    ) : (
                      <SlidersHorizontal className="h-4 w-4" />
                    )}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2
                        className="font-display truncate text-base font-semibold text-ink"
                        title={item.product.name}
                      >
                        {item.product.name}
                      </h2>
                      <Badge tone={isMerma ? 'danger' : 'info'}>
                        {isMerma ? 'Merma' : 'Ajuste'}
                      </Badge>
                      {item.product.sku ? (
                        <span className="font-mono text-[10px] text-muted">
                          {item.product.sku}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                      <span className="inline-flex items-center gap-1">
                        <CalendarClock className="h-3 w-3" aria-hidden="true" />
                        {formatDateTime(item.createdAt)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <User className="h-3 w-3" aria-hidden="true" />
                        {item.createdBy?.name ?? 'Sistema'}
                      </span>
                      <span className="font-mono text-[10px]">N.° {item.id}</span>
                    </p>
                    {item.reason ? (
                      <p className="mt-2 rounded-lg bg-canvas px-3 py-2 text-xs text-ink">
                        <span className="text-muted">Motivo: </span>
                        {item.reason}
                      </p>
                    ) : null}
                  </div>

                  <div className="shrink-0 text-right">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                      Cantidad
                    </p>
                    <p
                      className={cn(
                        'font-mono text-xl font-semibold leading-tight',
                        isNegative ? 'text-[var(--color-danger)]' : 'text-[var(--color-success)]',
                      )}
                    >
                      {isNegative ? '−' : '+'}
                      {formatQty(Math.abs(quantity))}
                      <span className="ml-1 text-[11px] font-normal text-muted">
                        {item.product.unit}
                      </span>
                    </p>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      ) : null}

      {query.data && total > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs text-muted">
              Mostrando {fromRow}–{toRow} de {total} · página {page} de {totalPages}
            </p>
            <label className="inline-flex items-center gap-2 text-xs text-muted">
              Mostrar
              <Select
                aria-label="Ajustes por página"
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
              onClick={() => setPage((currentPage) => Math.max(1, currentPage - 1))}
            >
              Anterior
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() =>
                setPage((currentPage) => Math.min(totalPages, currentPage + 1))
              }
            >
              Siguiente
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
