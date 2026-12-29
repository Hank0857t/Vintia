import { useQuery } from '@tanstack/react-query';
import { RefreshCw, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PERMISSIONS } from '@vintia/shared';
import { Combobox } from '../components/Combobox';
import { DateRangePicker } from '../components/DatePicker';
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

      <Card className="mb-4">
        <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="w-full sm:w-auto">
            <p className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
              Rango de fechas
            </p>
            <DateRangePicker
              from={from}
              to={to}
              onChange={(next) => {
                setFrom(next.from);
                setTo(next.to);
                setPage(1);
              }}
            />
          </div>
          <div className="w-full sm:w-56">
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
          <div className="w-full sm:w-36">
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
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-2 text-[11px] text-muted">
          <span>
            Movimientos <strong className="font-mono text-ink">{total}</strong>
          </span>
          <span>
            Ajustes (página){' '}
            <strong className="font-mono text-ink">{pageAdjustments}</strong>
          </span>
          <span>
            Mermas (página) <strong className="font-mono text-ink">{pageMermas}</strong>
          </span>
        </div>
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
        <Card className="overflow-hidden p-0 sm:p-0" data-tour="adjustments-list">
          <div className="table-scroll scrollbar-thin min-w-0">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-canvas/50 text-[10px] uppercase tracking-wide text-muted">
                  <th className="px-3 py-2 font-semibold">Producto</th>
                  <th className="px-3 py-2 font-semibold">Tipo</th>
                  <th className="px-3 py-2 font-semibold">Fecha / usuario</th>
                  <th className="hidden px-3 py-2 font-semibold md:table-cell">Motivo</th>
                  <th className="px-3 py-2 text-right font-semibold">Cantidad</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((item) => {
                  const quantity = Number(item.quantity);
                  const isMerma = item.type === 'MERMA';
                  const isNegative = quantity < 0;
                  return (
                    <tr key={item.id} className="align-top">
                      <td className="max-w-[280px] px-3 py-2.5">
                        <p
                          className="truncate font-semibold text-ink"
                          title={item.product.name}
                        >
                          {item.product.name}
                        </p>
                        <p className="font-mono text-[11px] text-muted">
                          N.° {item.id}
                          {item.product.sku ? ` · ${item.product.sku}` : ''}
                        </p>
                        {item.reason ? (
                          <p
                            className="mt-0.5 line-clamp-2 text-[11px] text-muted md:hidden"
                            title={item.reason}
                          >
                            Motivo: {item.reason}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5">
                        <Badge tone={isMerma ? 'danger' : 'info'}>
                          {isMerma ? 'Merma' : 'Ajuste'}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <p className="text-[11px] text-ink">{formatDateTime(item.createdAt)}</p>
                        <p className="text-[11px] text-muted">
                          {item.createdBy?.name ?? 'Sistema'}
                        </p>
                      </td>
                      <td className="hidden max-w-[360px] px-3 py-2.5 md:table-cell">
                        {item.reason ? (
                          <p
                            className="line-clamp-2 text-[11px] text-muted"
                            title={item.reason}
                          >
                            {item.reason}
                          </p>
                        ) : (
                          <span className="text-[11px] text-muted">—</span>
                        )}
                      </td>
                      <td
                        className={cn(
                          'whitespace-nowrap px-3 py-2.5 text-right font-mono font-semibold',
                          isNegative
                            ? 'text-[var(--color-danger)]'
                            : 'text-[var(--color-success)]',
                        )}
                      >
                        {isNegative ? '−' : '+'}
                        {formatQty(Math.abs(quantity))}
                        <span className="ml-1 text-[11px] font-normal text-muted">
                          {item.product.unit}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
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
