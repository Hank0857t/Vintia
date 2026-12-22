import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PERMISSIONS } from '@vintia/shared';
import {
  CatalogQuickSelect,
  type QuickCatalogField,
} from '../components/CatalogQuickSelect';
import { Combobox } from '../components/Combobox';
import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { useAuthStore } from '../lib/auth-store';
import { usePermissions } from '../lib/permissions';
import { useDebouncedValue } from '../lib/use-debounced-value';
import type {
  AreaResponse,
  BrandResponse,
  CategoryResponse,
  ProductListResponse,
  ProductResponse,
} from '../lib/types';

interface ProductForm {
  name: string;
  categoryId: string;
  brandId: string;
  areaId: string;
  salePrice: string;
  cost: string;
  taxRate: string;
  priceIncludesIgv: boolean;
  unit: string;
  minStock: string;
  initialStock: string;
  initialStockReason: string;
  isActive: boolean;
  priceChangeReason: string;
}

const CATEGORY_QUICK_FIELDS: readonly QuickCatalogField[] = [
  {
    key: 'description',
    label: 'Descripción (opcional)',
    placeholder: 'Ej. cervezas, pisco, bebidas',
    maxLength: 250,
    wide: true,
    type: 'textarea',
  },
];

const AREA_QUICK_FIELDS: readonly QuickCatalogField[] = [
  { key: 'color', label: 'Color', type: 'color' },
];

const EMPTY_FORM: ProductForm = {
  name: '',
  categoryId: '',
  brandId: '',
  areaId: '',
  salePrice: '',
  cost: '0',
  taxRate: '18',
  priceIncludesIgv: true,
  unit: 'UNIDAD',
  minStock: '0',
  initialStock: '0',
  initialStockReason: '',
  isActive: true,
  priceChangeReason: '',
};

export function ProductsPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const userSettings = useAuthStore((state) => state.user?.settings);
  const defaultTaxRate = userSettings?.taxRate
    ? String(Number(userSettings.taxRate))
    : '18';
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [areaFilter, setAreaFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ProductResponse | null>(null);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);

  const debouncedSearch = useDebouncedValue(search.trim(), 250);
  const listParams = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (debouncedSearch) listParams.set('search', debouncedSearch);
  if (categoryFilter) listParams.set('categoryId', categoryFilter);
  if (areaFilter) listParams.set('areaId', areaFilter);
  if (statusFilter) listParams.set('isActive', statusFilter);

  const productsQuery = useQuery({
    queryKey: [
      'products',
      debouncedSearch,
      categoryFilter,
      areaFilter,
      statusFilter,
      page,
      pageSize,
    ],
    queryFn: () => api<ProductListResponse>(`/productos?${listParams.toString()}`),
  });
  const categoriesQuery = useQuery({
    queryKey: ['catalog', 'categorias'],
    queryFn: () => api<CategoryResponse[]>('/categorias?isActive=true'),
    enabled: can(PERMISSIONS.inventario.categorias.ver),
  });
  const brandsQuery = useQuery({
    queryKey: ['catalog', 'marcas'],
    queryFn: () => api<BrandResponse[]>('/marcas?isActive=true'),
    enabled: can(PERMISSIONS.inventario.marcas.ver),
  });
  const areasQuery = useQuery({
    queryKey: ['catalog', 'areas'],
    queryFn: () => api<AreaResponse[]>('/areas'),
  });

  const update = <K extends keyof ProductForm>(key: K, value: ProductForm[K]): void =>
    setForm((current) => ({ ...current, [key]: value }));

  const openCreate = (): void => {
    const firstCategory = categoriesQuery.data?.[0];
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      taxRate: defaultTaxRate,
      categoryId: firstCategory ? String(firstCategory.id) : '',
      areaId: areasQuery.data?.find((area) => area.isActive)
        ? String(areasQuery.data.find((area) => area.isActive)!.id)
        : '',
    });
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (product: ProductResponse): void => {
    setEditing(product);
    setForm({
      name: product.name,
      categoryId: String(product.categoryId),
      brandId: product.brandId ? String(product.brandId) : '',
      areaId: String(product.area.id),
      salePrice: product.salePrice,
      cost: product.cost,
      taxRate: product.taxRate,
      priceIncludesIgv: product.priceIncludesIgv,
      unit: product.unit,
      minStock: product.stock.minStock,
      initialStock: '0',
      initialStockReason: '',
      isActive: product.isActive,
      priceChangeReason: '',
    });
    setFormError(null);
    setDialogOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      const salePrice = Number(form.salePrice);
      const cost = Number(form.cost);
      const taxRate = Number(form.taxRate);
      const minStock = Number(form.minStock);
      const initialStock = Number(form.initialStock);
      const categoryId = Number(form.categoryId);
      const areaId = Number(form.areaId);
      if (form.name.trim().length < 2) throw new Error('El nombre es obligatorio.');
      if (!Number.isInteger(categoryId) || categoryId <= 0) throw new Error('Selecciona una categoría.');
      if (!Number.isFinite(salePrice) || salePrice < 0) throw new Error('Ingresa un precio de venta válido.');
      if (!Number.isFinite(cost) || cost < 0) throw new Error('Ingresa un costo válido.');
      if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) throw new Error('IGV inválido.');
      if (!Number.isInteger(areaId) || areaId <= 0) throw new Error('Selecciona un área de preparación.');
      if (!Number.isFinite(minStock) || minStock < 0) throw new Error('Stock mínimo inválido.');
      if (!editing && (!Number.isFinite(initialStock) || initialStock < 0)) throw new Error('Stock inicial inválido.');

      if (editing) {
        const payload: Record<string, unknown> = {
          name: form.name.trim(),
          categoryId,
          brandId: form.brandId ? Number(form.brandId) : null,
          areaId,
          salePrice,
          cost,
          taxRate,
          priceIncludesIgv: form.priceIncludesIgv,
          unit: form.unit.trim() || 'UNIDAD',
          minStock,
          isActive: form.isActive,
        };
        if (form.priceChangeReason.trim()) payload.priceChangeReason = form.priceChangeReason.trim();
        return api<ProductResponse>(`/productos/${editing.id}`, {
          method: 'PATCH',
          body: payload,
          idem: newIdempotencyKey(),
        });
      }
      return api<ProductResponse>('/productos', {
        method: 'POST',
        body: {
          name: form.name.trim(),
          categoryId,
          brandId: form.brandId ? Number(form.brandId) : null,
          areaId,
          salePrice,
          cost,
          taxRate,
          priceIncludesIgv: form.priceIncludesIgv,
          unit: form.unit.trim() || 'UNIDAD',
          minStock,
          initialStock,
          ...(initialStock > 0 && form.initialStockReason.trim()
            ? { initialStockReason: form.initialStockReason.trim() }
            : {}),
        },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success(editing ? 'Producto actualizado' : 'Producto creado');
      setDialogOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const removeMutation = useMutation({
    mutationFn: (id: number) =>
      api<{ success: true }>(`/productos/${id}`, {
        method: 'DELETE',
        idem: newIdempotencyKey(),
      }),
    onSuccess: () => {
      toast.success('Producto desactivado');
      void queryClient.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const products = productsQuery.data?.items ?? [];
  const total = productsQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const fromRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const toRow = Math.min(total, page * pageSize);
  const hasFilters = Boolean(search.trim() || categoryFilter || areaFilter || statusFilter);
  const canCreate = can(PERMISSIONS.inventario.productos.crear);
  const categories = categoriesQuery.data ?? [];

  const clearFilters = (): void => {
    setSearch('');
    setCategoryFilter('');
    setAreaFilter('');
    setStatusFilter('');
    setPage(1);
  };

  return (
    <div>
      <PageHeader
        title="Productos"
        subtitle="Carta, precios y stock del local."
        actions={
          canCreate ? (
            <Button onClick={openCreate} disabled={categories.length === 0}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Nuevo producto
            </Button>
          ) : null
        }
      />
      {canCreate && categoriesQuery.data && categories.length === 0 ? (
        <p className="mb-3 text-xs text-amber-300">
          Primero crea una categoría en «Catálogo» para poder agregar productos.
        </p>
      ) : null}

      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="relative min-w-[12rem] flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <Input
              aria-label="Buscar productos"
              placeholder="Buscar por nombre, SKU o código…"
              value={search}
              className="h-10 rounded-xl pl-9"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="w-44">
            <Combobox
              aria-label="Filtrar por categoría"
              value={categoryFilter}
              onChange={(next) => {
                setCategoryFilter(next);
                setPage(1);
              }}
              placeholder="Todas las categorías"
              searchPlaceholder="Buscar categoría…"
              options={[
                { value: '', label: 'Todas las categorías' },
                ...categories.map((category) => ({
                  value: String(category.id),
                  label: category.name,
                })),
              ]}
            />
          </div>
          <div className="w-32">
            <Select
              aria-label="Filtrar por área"
              className="h-10"
              value={areaFilter}
              onChange={(event) => {
                setAreaFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="">Todas las áreas</option>
              {(areasQuery.data ?? []).map((area) => (
                <option key={area.id} value={area.id}>
                  {area.name}
                  {area.isActive ? '' : ' (inactiva)'}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-32">
            <Select
              aria-label="Filtrar por estado"
              className="h-10"
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="">Todos</option>
              <option value="true">Activos</option>
              <option value="false">Inactivos</option>
            </Select>
          </div>
          {hasFilters ? (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              Limpiar
            </Button>
          ) : null}
        </div>
      </Card>

      {productsQuery.isLoading ? <LoadingBlock /> : null}
      {productsQuery.isError ? (
        <ErrorState
          message={errorMessage(productsQuery.error)}
          onRetry={() => void productsQuery.refetch()}
        />
      ) : null}
      {productsQuery.data && products.length === 0 ? (
        <EmptyState
          title={hasFilters ? 'Sin productos con esos filtros' : 'Sin productos'}
          description={
            hasFilters
              ? 'Prueba con otro término o limpia los filtros.'
              : 'Crea tu primer producto para empezar a vender.'
          }
          action={
            !hasFilters && canCreate ? (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Nuevo producto
              </Button>
            ) : null
          }
        />
      ) : null}

      {products.length > 0 ? (
        <div
          className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
          data-tour="products-list"
        >
          {products.map((product) => (
            <Card key={product.id} className="flex flex-col p-4">
              <div className="flex items-start gap-3">
                <span
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-line bg-panel font-display text-lg font-semibold text-ink"
                  aria-hidden="true"
                >
                  {(product.name.trim().slice(0, 1) || 'P').toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="truncate font-medium text-ink" title={product.name}>
                      {product.name}
                    </h2>
                    <Badge tone={product.isActive ? 'success' : 'neutral'}>
                      {product.isActive ? 'Activo' : 'Inactivo'}
                    </Badge>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted">
                    {product.category.name}
                    {product.brand ? ` · ${product.brand.name}` : ''}
                    {product.sku ? ` · ${product.sku}` : ''}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Badge tone="info">{product.area.name}</Badge>
                    {product.stock.lowStock ? (
                      <Badge tone="accent">
                        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                        Stock bajo
                      </Badge>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-canvas px-3 py-2.5">
                  <p className="text-[10px] uppercase tracking-wide text-muted">Precio</p>
                  <p className="font-mono text-lg font-semibold leading-tight text-ink">
                    S/ {product.salePrice}
                  </p>
                  <p className="text-[10px] text-muted">
                    {product.priceIncludesIgv ? 'IGV incluido' : `+ IGV ${product.taxRate}%`}
                  </p>
                </div>
                <div className="rounded-lg bg-canvas px-3 py-2.5">
                  <p className="text-[10px] uppercase tracking-wide text-muted">Stock</p>
                  <p
                    className={`font-mono text-lg font-semibold leading-tight ${
                      product.stock.lowStock ? 'text-amber-300' : 'text-ink'
                    }`}
                  >
                    {product.stock.quantity}
                    <span className="ml-1 text-[11px] font-normal text-muted">
                      {product.unit}
                    </span>
                  </p>
                  <p className="text-[10px] text-muted">Mín. {product.stock.minStock}</p>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted">
                <span>Costo S/ {product.cost}</span>
                <span className="truncate">{product.description ?? ''}</span>
              </div>

              <div className="mt-3 flex items-center gap-2 border-t border-line pt-3">
                {can(PERMISSIONS.inventario.productos.editar) ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="flex-1"
                    onClick={() => openEdit(product)}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Editar
                  </Button>
                ) : null}
                {can(PERMISSIONS.inventario.productos.eliminar) && product.isActive ? (
                  <Button
                    variant="danger"
                    size="sm"
                    className="flex-1"
                    onClick={() => {
                      if (window.confirm(`¿Desactivar "${product.name}"?`)) {
                        removeMutation.mutate(product.id);
                      }
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Desactivar
                  </Button>
                ) : null}
              </div>
            </Card>
          ))}
        </div>
      ) : null}

      {productsQuery.data && total > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs text-muted">
              Mostrando {fromRow}–{toRow} de {total} · página {page} de {totalPages}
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
              disabled={page <= 1}
              onClick={() => setPage((currentPage) => Math.max(1, currentPage - 1))}
            >
              Anterior
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((currentPage) => Math.min(totalPages, currentPage + 1))}
            >
              Siguiente
            </Button>
          </div>
        </div>
      ) : null}

      <Dialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title={editing ? `Editar: ${editing.name}` : 'Nuevo producto'}
        wide
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialogOpen(false)}>
              Cancelar
            </Button>
            <Button loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              Guardar producto
            </Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nombre" htmlFor="prod-name" className="sm:col-span-2">
            <Input id="prod-name" value={form.name} onChange={(e) => update('name', e.target.value)} />
          </Field>
          <Field label="Categoría" htmlFor="prod-category">
            <CatalogQuickSelect
              id="prod-category"
              value={form.categoryId}
              onChange={(next) => update('categoryId', next)}
              items={categoriesQuery.data ?? []}
              emptyLabel="Selecciona una categoría…"
              searchable
              searchPlaceholder="Buscar categoría…"
              endpoint="categorias"
              queryKey={['catalog', 'categorias']}
              entityLabel="categoría"
              fields={CATEGORY_QUICK_FIELDS}
              editValues={(item) => ({ description: item.description ?? '' })}
              canManage={can(PERMISSIONS.inventario.categorias.gestionar)}
            />
          </Field>
          <Field label="Marca (opcional)" htmlFor="prod-brand">
            <CatalogQuickSelect
              id="prod-brand"
              value={form.brandId}
              onChange={(next) => update('brandId', next)}
              items={brandsQuery.data ?? []}
              emptyLabel="Sin marca"
              searchable
              searchPlaceholder="Buscar marca…"
              endpoint="marcas"
              queryKey={['catalog', 'marcas']}
              entityLabel="marca"
              canManage={can(PERMISSIONS.inventario.marcas.gestionar)}
            />
          </Field>
          <Field label="Área de preparación" htmlFor="prod-area">
            <CatalogQuickSelect
              id="prod-area"
              value={form.areaId}
              onChange={(next) => update('areaId', next)}
              items={areasQuery.data ?? []}
              emptyLabel="Selecciona un área…"
              endpoint="areas"
              queryKey={['catalog', 'areas']}
              entityLabel="área de preparación"
              fields={AREA_QUICK_FIELDS}
              editValues={(item) => ({ color: item.color })}
              canManage={can(PERMISSIONS.inventario.areas.gestionar)}
            />
          </Field>
          <Field label="Unidad" htmlFor="prod-unit">
            <Input id="prod-unit" value={form.unit} onChange={(e) => update('unit', e.target.value)} />
          </Field>
          <Field label="Precio de venta (S/)" htmlFor="prod-price">
            <Input
              id="prod-price"
              type="number"
              step="0.01"
              min="0"
              value={form.salePrice}
              onChange={(e) => update('salePrice', e.target.value)}
            />
          </Field>
          <Field label="Costo (S/)" htmlFor="prod-cost">
            <Input
              id="prod-cost"
              type="number"
              step="0.01"
              min="0"
              value={form.cost}
              onChange={(e) => update('cost', e.target.value)}
            />
          </Field>
          <Field label="IGV (%)" htmlFor="prod-tax">
            <Input
              id="prod-tax"
              type="number"
              step="0.01"
              min="0"
              max="100"
              value={form.taxRate}
              onChange={(e) => update('taxRate', e.target.value)}
            />
          </Field>
          <label className="flex items-center gap-2 pt-4 text-sm text-ink">
            <input
              type="checkbox"
              className="accent-[var(--color-accent)]"
              checked={form.priceIncludesIgv}
              onChange={(e) => update('priceIncludesIgv', e.target.checked)}
            />
            El precio incluye IGV
          </label>
          <Field label="Stock mínimo (local)" htmlFor="prod-min">
            <Input
              id="prod-min"
              type="number"
              step="0.001"
              min="0"
              value={form.minStock}
              onChange={(e) => update('minStock', e.target.value)}
            />
          </Field>
          {!editing ? (
            <>
              <Field label="Stock inicial (local)" htmlFor="prod-initial">
                <Input
                  id="prod-initial"
                  type="number"
                  step="0.001"
                  min="0"
                  value={form.initialStock}
                  onChange={(e) => update('initialStock', e.target.value)}
                />
              </Field>
              <Field label="Motivo del stock inicial" htmlFor="prod-initial-reason" className="sm:col-span-2">
                <Input
                  id="prod-initial-reason"
                  placeholder="Conteo inicial"
                  value={form.initialStockReason}
                  onChange={(e) => update('initialStockReason', e.target.value)}
                />
              </Field>
            </>
          ) : (
            <>
              <Field label="Motivo del cambio de precio (opcional)" htmlFor="prod-price-reason">
                <Input
                  id="prod-price-reason"
                  value={form.priceChangeReason}
                  onChange={(e) => update('priceChangeReason', e.target.value)}
                />
              </Field>
              <label className="flex items-center gap-2 pt-4 text-sm text-ink">
                <input
                  type="checkbox"
                  className="accent-[var(--color-accent)]"
                  checked={form.isActive}
                  onChange={(e) => update('isActive', e.target.checked)}
                />
                Producto activo
              </label>
            </>
          )}
          {formError ? (
            <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200 sm:col-span-2">
              {formError}
            </p>
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}
