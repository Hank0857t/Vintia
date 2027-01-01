import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Boxes, Search, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PERMISSIONS } from '@vintia/shared';
import { Combobox } from '../components/Combobox';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { formatDateTime, formatQty } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import { normalizeSearch } from '../lib/search';
import type { StockItemResponse } from '../lib/types';

function numericQuantity(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function StockPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [areaFilter, setAreaFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [productId, setProductId] = useState('');
  const [movementType, setMovementType] = useState<'AJUSTE' | 'MERMA'>('AJUSTE');
  const [direction, setDirection] = useState<'ENTRADA' | 'SALIDA'>('ENTRADA');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['stock'],
    queryFn: () => api<StockItemResponse[]>('/stock'),
  });

  const adjustMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      const numericProduct = Number(productId);
      const numericQuantity = Number(quantity);
      if (!Number.isInteger(numericProduct) || numericProduct <= 0) throw new Error('Selecciona un producto.');
      if (!Number.isFinite(numericQuantity) || numericQuantity <= 0) throw new Error('Ingresa una cantidad mayor a cero.');
      if (reason.trim().length < 3) throw new Error('Indica un motivo (mínimo 3 caracteres).');
      const body: Record<string, unknown> = {
        productId: numericProduct,
        movementType,
        quantity: numericQuantity,
        reason: reason.trim(),
      };
      if (movementType === 'AJUSTE') body.direction = direction;
      return api('/ajustes-stock', {
        method: 'POST',
        body,
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Stock ajustado');
      setQuantity('');
      setReason('');
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['adjustments'] });
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const items = query.data ?? [];
  const lowCount = items.filter((item) => item.lowStock).length;
  const totalUnits = items.reduce((sum, item) => sum + numericQuantity(item.quantity), 0);
  const categories = Array.from(
    new Map(
      items.map((item) => [item.product.category.id, item.product.category.name] as const),
    ).entries(),
  );
  const areas = Array.from(
    new Map(items.map((item) => [item.product.area.id, item.product.area.name] as const)).entries(),
  );

  const term = normalizeSearch(search.trim());
  const filtered = items.filter((item) => {
    if (categoryFilter && String(item.product.category.id) !== categoryFilter) return false;
    if (areaFilter && String(item.product.area.id) !== areaFilter) return false;
    if (statusFilter === 'LOW' && !item.lowStock) return false;
    if (statusFilter === 'OK' && item.lowStock) return false;
    if (!term) return true;
    return normalizeSearch(
      `${item.product.name} ${item.product.sku ?? ''} ${item.product.category.name}`,
    ).includes(term);
  });
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, totalPages);
  const fromRow = total === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const toRow = Math.min(total, currentPage * pageSize);
  const pageItems = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const hasFilters = Boolean(term || categoryFilter || areaFilter || statusFilter);
  const canAdjust = can(PERMISSIONS.inventario.ajustes.crear);

  const resetPage = (): void => setPage(1);
  const clearFilters = (): void => {
    setSearch('');
    setCategoryFilter('');
    setAreaFilter('');
    setStatusFilter('');
    setPage(1);
  };
  const startAdjust = (id: number): void => {
    setProductId(String(id));
    document.getElementById('stock-adjust-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div>
      <PageHeader title="Stock del local" subtitle="Existencias, mínimos y alertas." />

      {canAdjust ? (
        <Card className="mb-4" data-tour="stock-quick-adjust" id="stock-adjust-form">
          <h2 className="font-display mb-4 flex items-center gap-2 text-base font-semibold text-ink">
            <SlidersHorizontal className="h-4 w-4 text-accent" aria-hidden="true" />
            Ajuste rápido de stock
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <Field label="Producto" htmlFor="stock-product" className="lg:col-span-2">
              <Combobox
                id="stock-product"
                aria-label="Producto"
                value={productId}
                onChange={setProductId}
                placeholder="Buscar producto…"
                searchPlaceholder="Buscar por nombre, SKU o categoría…"
                options={items.map((item) => ({
                  value: String(item.productId),
                  label: item.product.name,
                  description: `${formatQty(item.quantity)} ${item.product.unit} · ${item.product.category.name}`,
                  keywords: `${item.product.sku ?? ''} ${item.product.area.name}`,
                }))}
              />
            </Field>
            <Field label="Tipo">
              <Select
                value={movementType}
                onChange={(e) => setMovementType(e.target.value as 'AJUSTE' | 'MERMA')}
              >
                <option value="AJUSTE">Ajuste</option>
                <option value="MERMA">Merma</option>
              </Select>
            </Field>
            <Field label="Dirección">
              <Select
                value={direction}
                disabled={movementType === 'MERMA'}
                onChange={(e) => setDirection(e.target.value as 'ENTRADA' | 'SALIDA')}
              >
                <option value="ENTRADA">Entrada (+)</option>
                <option value="SALIDA">Salida (−)</option>
              </Select>
            </Field>
            <Field label="Cantidad">
              <Input
                type="number"
                step="0.001"
                min="0"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </Field>
            <Field label="Motivo">
              <Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
            </Field>
          </div>
          {formError ? (
            <p role="alert" className="notice notice-danger mt-3 text-sm">
              {formError}
            </p>
          ) : null}
          <div className="mt-4">
            <Button
              className="w-full sm:w-auto"
              loading={adjustMutation.isPending}
              onClick={() => adjustMutation.mutate()}
            >
              Registrar ajuste
            </Button>
          </div>
        </Card>
      ) : null}

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
        <Card className="flex flex-col items-start gap-2 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-3.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-panel text-accent sm:h-10 sm:w-10">
            <Boxes className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] uppercase leading-tight tracking-wide text-muted sm:text-[11px]">Productos</p>
            <p className="font-mono text-lg font-semibold leading-tight text-ink sm:text-2xl">
              {items.length}
            </p>
          </div>
        </Card>
        <Card className="flex flex-col items-start gap-2 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-3.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/12 text-amber-300 sm:h-10 sm:w-10">
            <AlertTriangle className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] uppercase leading-tight tracking-wide text-muted sm:text-[11px]">Stock bajo</p>
            <p
              className={`font-mono text-lg font-semibold leading-tight sm:text-2xl ${
                lowCount > 0 ? 'text-amber-300' : 'text-[var(--color-success)]'
              }`}
            >
              {lowCount}
            </p>
          </div>
        </Card>
        <Card className="col-span-2 flex flex-col items-start gap-2 p-3 sm:col-span-1 sm:flex-row sm:items-center sm:gap-3 sm:p-3.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-panel text-[var(--color-info)] sm:h-10 sm:w-10">
            <Boxes className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] uppercase leading-tight tracking-wide text-muted sm:text-[11px]">Unidades totales</p>
            <p className="font-mono break-all text-lg font-semibold leading-tight text-ink sm:text-2xl">
              {formatQty(totalUnits)}
            </p>
          </div>
        </Card>
      </div>

      <Card className="mb-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end sm:gap-3">
          <div className="relative w-full sm:min-w-[12rem] sm:flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <Input
              aria-label="Buscar en stock"
              placeholder="Buscar producto, SKU o categoría…"
              value={search}
              className="h-10 rounded-xl pl-9"
              onChange={(event) => {
                setSearch(event.target.value);
                resetPage();
              }}
            />
          </div>
          <div className="w-full sm:w-52">
            <Combobox
              aria-label="Filtrar por categoría"
              value={categoryFilter}
              onChange={(next) => {
                setCategoryFilter(next);
                resetPage();
              }}
              placeholder="Todas las categorías"
              searchPlaceholder="Buscar categoría…"
              options={[
                { value: '', label: 'Todas las categorías' },
                ...categories.map(([id, name]) => ({ value: String(id), label: name })),
              ]}
            />
          </div>
          <div className="w-full sm:w-40">
            <Select
              aria-label="Filtrar por área"
              className="h-10"
              value={areaFilter}
              onChange={(event) => {
                setAreaFilter(event.target.value);
                resetPage();
              }}
            >
              <option value="">Todas las áreas</option>
              {areas.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-full sm:w-36">
            <Select
              aria-label="Filtrar por estado"
              className="h-10"
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value);
                resetPage();
              }}
            >
              <option value="">Todos</option>
              <option value="LOW">Stock bajo</option>
              <option value="OK">Stock OK</option>
            </Select>
          </div>
          {hasFilters ? (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              Limpiar
            </Button>
          ) : null}
        </div>
      </Card>

      {query.isLoading ? <LoadingBlock /> : null}
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data && items.length === 0 ? (
        <EmptyState
          title="Sin productos en stock"
          description="Crea productos en el catálogo para ver sus existencias aquí."
        />
      ) : null}
      {query.data && items.length > 0 && filtered.length === 0 ? (
        <EmptyState
          title="Sin resultados"
          description="No hay productos que coincidan con los filtros."
        />
      ) : null}

      {pageItems.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-tour="stock-list">
          {pageItems.map((item) => {
            const quantityNumber = numericQuantity(item.quantity);
            const minNumber = numericQuantity(item.minStock);
            const ratio =
              minNumber > 0 ? Math.min(100, (quantityNumber / (minNumber * 2)) * 100) : 100;
            return (
              <Card key={item.productId} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate font-medium text-ink" title={item.product.name}>
                      {item.product.name}
                    </h2>
                    <p className="mt-0.5 truncate text-xs text-muted">
                      {item.product.category.name}
                      {item.product.sku ? ` · ${item.product.sku}` : ' · Sin SKU'}
                    </p>
                  </div>
                  {item.lowStock ? (
                    <Badge tone="accent">Stock bajo</Badge>
                  ) : (
                    <Badge tone="success">OK</Badge>
                  )}
                </div>

                <div className="mt-4 flex items-end justify-between gap-3">
                  <div>
                    <p className="text-[10px] uppercase tracking-wide text-muted">
                      Stock actual
                    </p>
                    <p
                      className={`font-mono text-2xl font-semibold leading-tight ${
                        item.lowStock ? 'text-amber-300' : 'text-ink'
                      }`}
                    >
                      {formatQty(item.quantity)}
                      <span className="ml-1 text-xs font-normal text-muted">
                        {item.product.unit}
                      </span>
                    </p>
                  </div>
                  <div className="text-right text-xs text-muted">
                    <p>Mínimo {formatQty(item.minStock)}</p>
                    <p className="mt-0.5">{item.product.area.name}</p>
                  </div>
                </div>

                <div className="mt-3 h-2 overflow-hidden rounded-full bg-panel" aria-hidden="true">
                  <div
                    className={`h-full rounded-full ${
                      item.lowStock ? 'bg-amber-500' : 'bg-[var(--color-success)]'
                    }`}
                    style={{ width: `${Math.max(4, ratio)}%` }}
                  />
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-3">
                  <span className="text-[11px] text-muted">
                    {item.updatedAt ? formatDateTime(item.updatedAt) : 'Sin movimiento'}
                  </span>
                  {canAdjust ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => startAdjust(item.productId)}
                    >
                      Ajustar
                    </Button>
                  ) : null}
                </div>
              </Card>
            );
          })}
        </div>
      ) : null}

      {total > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs text-muted">
              Mostrando {fromRow}–{toRow} de {total} · página {currentPage} de {totalPages}
            </p>
            <label className="inline-flex items-center gap-2 text-xs text-muted">
              Mostrar
              <Select
                aria-label="Productos por página"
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
              disabled={currentPage <= 1}
              onClick={() => setPage((currentPageValue) => Math.max(1, currentPageValue - 1))}
            >
              Anterior
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((currentPageValue) => Math.min(totalPages, currentPageValue + 1))}
            >
              Siguiente
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
