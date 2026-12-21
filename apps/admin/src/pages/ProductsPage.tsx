import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PERMISSIONS } from '@vintia/shared';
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
  tableClass,
  tdClass,
  thClass,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { useAuthStore } from '../lib/auth-store';
import { usePermissions } from '../lib/permissions';
import type { BrandResponse, CategoryResponse, ProductListResponse, ProductResponse } from '../lib/types';

interface ProductForm {
  name: string;
  categoryId: string;
  brandId: string;
  preparationArea: 'BARRA' | 'COCINA';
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

const EMPTY_FORM: ProductForm = {
  name: '',
  categoryId: '',
  brandId: '',
  preparationArea: 'BARRA',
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
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ProductResponse | null>(null);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);

  const productsQuery = useQuery({
    queryKey: ['products', search],
    queryFn: () =>
      api<ProductListResponse>(
        `/productos?page=1&pageSize=100${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ''}`,
      ),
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

  const update = <K extends keyof ProductForm>(key: K, value: ProductForm[K]): void =>
    setForm((current) => ({ ...current, [key]: value }));

  const openCreate = (): void => {
    const firstCategory = categoriesQuery.data?.[0];
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      taxRate: defaultTaxRate,
      categoryId: firstCategory ? String(firstCategory.id) : '',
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
      preparationArea: product.preparationArea,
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
      if (form.name.trim().length < 2) throw new Error('El nombre es obligatorio.');
      if (!Number.isInteger(categoryId) || categoryId <= 0) throw new Error('Selecciona una categoría.');
      if (!Number.isFinite(salePrice) || salePrice < 0) throw new Error('Ingresa un precio de venta válido.');
      if (!Number.isFinite(cost) || cost < 0) throw new Error('Ingresa un costo válido.');
      if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) throw new Error('IGV inválido.');
      if (!Number.isFinite(minStock) || minStock < 0) throw new Error('Stock mínimo inválido.');
      if (!editing && (!Number.isFinite(initialStock) || initialStock < 0)) throw new Error('Stock inicial inválido.');

      if (editing) {
        const payload: Record<string, unknown> = {
          name: form.name.trim(),
          categoryId,
          brandId: form.brandId ? Number(form.brandId) : null,
          preparationArea: form.preparationArea,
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
          preparationArea: form.preparationArea,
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

  return (
    <div>
      <PageHeader
        title="Productos"
        subtitle="Carta de productos, precios con IGV, área de preparación y stock del local."
        actions={
          can(PERMISSIONS.inventario.productos.crear) ? (
            <Button onClick={openCreate} disabled={(categoriesQuery.data?.length ?? 0) === 0}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Nuevo producto
            </Button>
          ) : null
        }
      />
      {can(PERMISSIONS.inventario.productos.crear) && categoriesQuery.data && categoriesQuery.data.length === 0 ? (
        <p className="mb-3 text-xs text-amber-300">
          Primero crea una categoría en «Catálogo» para poder agregar productos.
        </p>
      ) : null}

      <div className="mb-4 max-w-sm">
        <Input
          aria-label="Buscar productos"
          placeholder="Buscar por nombre, SKU o código…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      {productsQuery.isLoading ? <LoadingBlock /> : null}
      {productsQuery.isError ? (
        <ErrorState message={errorMessage(productsQuery.error)} onRetry={() => void productsQuery.refetch()} />
      ) : null}
      {productsQuery.data && products.length === 0 ? (
        <EmptyState
          title="Sin productos"
          description="Crea tu primer producto para empezar a vender."
          action={
            can(PERMISSIONS.inventario.productos.crear) ? (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Nuevo producto
              </Button>
            ) : null
          }
        />
      ) : null}
      {products.length > 0 ? (
        <Card className="overflow-x-auto p-0" data-tour="products-list">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Producto</th>
                <th className={thClass}>Área</th>
                <th className={thClass}>Precio</th>
                <th className={thClass}>Costo</th>
                <th className={thClass}>Stock</th>
                <th className={thClass}>Estado</th>
                <th className={thClass}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <tr key={product.id}>
                  <td className={tdClass}>
                    <p className="font-medium">{product.name}</p>
                    <p className="text-xs text-muted">
                      {product.category.name}
                      {product.brand ? ` · ${product.brand.name}` : ''}
                      {product.sku ? ` · ${product.sku}` : ''}
                    </p>
                  </td>
                  <td className={tdClass}>{product.preparationArea}</td>
                  <td className={tdClass}>
                    S/ {product.salePrice}
                    <span className="ml-1 text-xs text-muted">
                      {product.priceIncludesIgv ? 'IGV incl.' : `+IGV ${product.taxRate}%`}
                    </span>
                  </td>
                  <td className={tdClass}>S/ {product.cost}</td>
                  <td className={tdClass}>
                    {product.stock.quantity} {product.unit}
                    {product.stock.lowStock ? (
                      <span className="ml-1">
                        <Badge tone="accent">Stock bajo</Badge>
                      </span>
                    ) : null}
                  </td>
                  <td className={tdClass}>
                    <Badge tone={product.isActive ? 'success' : 'neutral'}>
                      {product.isActive ? 'Activo' : 'Inactivo'}
                    </Badge>
                  </td>
                  <td className={tdClass}>
                    <div className="flex flex-wrap gap-1.5">
                      {can(PERMISSIONS.inventario.productos.editar) ? (
                        <Button variant="secondary" size="sm" onClick={() => openEdit(product)}>
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Editar
                        </Button>
                      ) : null}
                      {can(PERMISSIONS.inventario.productos.eliminar) && product.isActive ? (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            if (window.confirm(`¿Desactivar "${product.name}"?`)) removeMutation.mutate(product.id);
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Desactivar
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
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
            <Select
              id="prod-category"
              value={form.categoryId}
              onChange={(e) => update('categoryId', e.target.value)}
            >
              <option value="">Selecciona…</option>
              {(categoriesQuery.data ?? []).map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Marca (opcional)" htmlFor="prod-brand">
            <Select id="prod-brand" value={form.brandId} onChange={(e) => update('brandId', e.target.value)}>
              <option value="">Sin marca</option>
              {(brandsQuery.data ?? []).map((brand) => (
                <option key={brand.id} value={brand.id}>
                  {brand.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Área de preparación">
            <Select
              value={form.preparationArea}
              onChange={(e) => update('preparationArea', e.target.value as 'BARRA' | 'COCINA')}
            >
              <option value="BARRA">Barra</option>
              <option value="COCINA">Cocina</option>
            </Select>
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
          <label className="flex items-center gap-2 pt-4 text-sm text-slate-300">
            <input
              type="checkbox"
              className="accent-amber-500"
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
              <label className="flex items-center gap-2 pt-4 text-sm text-slate-300">
                <input
                  type="checkbox"
                  className="accent-amber-500"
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
