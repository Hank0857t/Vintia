import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, XCircle } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PERMISSIONS } from '@vintia/shared';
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
  tableClass,
  tdClass,
  thClass,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import type {
  ProductListResponse,
  PurchaseListResponse,
  SupplierResponse,
} from '../lib/types';

interface PurchaseLine {
  productId: string;
  quantity: string;
  unitCost: string;
}

const EMPTY_LINE: PurchaseLine = { productId: '', quantity: '1', unitCost: '' };

export function PurchasesPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [documentNumber, setDocumentNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<PurchaseLine[]>([{ ...EMPTY_LINE }]);
  const [productSearch, setProductSearch] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const purchasesQuery = useQuery({
    queryKey: ['purchases'],
    queryFn: () => api<PurchaseListResponse>('/compras?page=1&pageSize=50'),
  });
  const suppliersQuery = useQuery({
    queryKey: ['catalog', 'proveedores'],
    queryFn: () => api<SupplierResponse[]>('/proveedores?isActive=true'),
    enabled: can(PERMISSIONS.inventario.proveedores.ver),
  });
  const productsQuery = useQuery({
    queryKey: ['products', 'for-purchases', productSearch],
    queryFn: () => {
      const params = new URLSearchParams({ page: '1', pageSize: '100', isActive: 'true' });
      if (productSearch.trim()) params.set('search', productSearch.trim());
      return api<ProductListResponse>(`/productos?${params.toString()}`);
    },
    enabled: can(PERMISSIONS.inventario.productos.ver),
  });

  const openCreate = (): void => {
    setSupplierId(suppliersQuery.data?.[0] ? String(suppliersQuery.data[0].id) : '');
    setDocumentNumber('');
    setNotes('');
    setLines([{ ...EMPTY_LINE }]);
    setProductSearch('');
    setFormError(null);
    setDialogOpen(true);
  };

  const updateLine = (index: number, patch: Partial<PurchaseLine>): void => {
    setLines((current) =>
      current.map((line, i) => (i === index ? { ...line, ...patch } : line)),
    );
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      const numericSupplier = Number(supplierId);
      if (!Number.isInteger(numericSupplier) || numericSupplier <= 0) throw new Error('Selecciona un proveedor.');
      const items = lines.map((line) => ({
        productId: Number(line.productId),
        quantity: Number(line.quantity),
        unitCost: Number(line.unitCost),
      }));
      if (items.length === 0) throw new Error('Agrega al menos un producto.');
      for (const item of items) {
        if (!Number.isInteger(item.productId) || item.productId <= 0) throw new Error('Selecciona un producto en cada línea.');
        if (!Number.isFinite(item.quantity) || item.quantity <= 0) throw new Error('Cantidad inválida.');
        if (!Number.isFinite(item.unitCost) || item.unitCost < 0) throw new Error('Costo inválido.');
      }
      if (new Set(items.map((i) => i.productId)).size !== items.length) {
        throw new Error('No repitas el mismo producto en una compra.');
      }
      return api('/compras', {
        method: 'POST',
        body: {
          supplierId: numericSupplier,
          documentNumber: documentNumber.trim() || null,
          notes: notes.trim() || null,
          items,
        },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Compra registrada y stock actualizado');
      setDialogOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['purchases'] });
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const annulMutation = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) =>
      api(`/compras/${id}/anular`, {
        method: 'POST',
        body: { reason },
        idem: newIdempotencyKey(),
      }),
    onSuccess: () => {
      toast.success('Compra anulada y stock revertido');
      void queryClient.invalidateQueries({ queryKey: ['purchases'] });
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const onAnnul = (id: number): void => {
    const reason = window.prompt('Motivo de anulación de la compra:');
    if (reason && reason.trim().length >= 3) annulMutation.mutate({ id, reason: reason.trim() });
    else if (reason !== null) toast.error('El motivo debe tener al menos 3 caracteres.');
  };

  const purchases = purchasesQuery.data?.items ?? [];
  const products = productsQuery.data?.items ?? [];
  const suppliers = suppliersQuery.data ?? [];

  return (
    <div>
      <PageHeader
        title="Compras"
        subtitle="Registra compras a proveedores; cada entrada genera movimientos de inventario."
        actions={
          can(PERMISSIONS.inventario.compras.crear) ? (
            <Button
              onClick={openCreate}
              disabled={suppliers.length === 0 || products.length === 0}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Registrar compra
            </Button>
          ) : null
        }
      />
      {can(PERMISSIONS.inventario.compras.crear) && (suppliers.length === 0 || products.length === 0) ? (
        <p className="mb-3 text-xs text-amber-300">
          Necesitas al menos un proveedor (Catálogo) y un producto activo para registrar compras.
        </p>
      ) : null}

      {purchasesQuery.isLoading ? <LoadingBlock /> : null}
      {purchasesQuery.isError ? (
        <ErrorState message={errorMessage(purchasesQuery.error)} onRetry={() => void purchasesQuery.refetch()} />
      ) : null}
      {purchasesQuery.data && purchases.length === 0 ? (
        <EmptyState title="Sin compras registradas" description="Registra la primera compra para cargar stock." />
      ) : null}
      {purchases.length > 0 ? (
        <Card className="overflow-x-auto p-0" data-tour="purchases-list">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Compra</th>
                <th className={thClass}>Proveedor</th>
                <th className={thClass}>Documento</th>
                <th className={thClass}>Ítems</th>
                <th className={thClass}>Total</th>
                <th className={thClass}>Estado</th>
                <th className={thClass}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {purchases.map((purchase) => (
                <tr key={purchase.id}>
                  <td className={tdClass}>
                    <p className="font-medium">#{purchase.id}</p>
                    <p className="text-xs text-muted">{formatDateTime(purchase.receivedAt)}</p>
                  </td>
                  <td className={tdClass}>{purchase.supplier.name}</td>
                  <td className={tdClass}>{purchase.documentNumber ?? '—'}</td>
                  <td className={tdClass}>
                    {purchase.items.map((item) => (
                      <p key={item.id} className="text-xs">
                        {item.product.name} × {item.quantity}
                      </p>
                    ))}
                  </td>
                  <td className={tdClass}>S/ {purchase.total}</td>
                  <td className={tdClass}>
                    <Badge tone={purchase.status === 'RECIBIDA' ? 'success' : 'danger'}>
                      {purchase.status}
                    </Badge>
                  </td>
                  <td className={tdClass}>
                    {can(PERMISSIONS.inventario.compras.anular) && purchase.status === 'RECIBIDA' ? (
                      <Button variant="danger" size="sm" onClick={() => onAnnul(purchase.id)}>
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Anular
                      </Button>
                    ) : null}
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
        title="Registrar compra"
        description="El stock del local se actualiza al guardar."
        wide
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialogOpen(false)}>
              Cancelar
            </Button>
            <Button loading={createMutation.isPending} onClick={() => createMutation.mutate()}>
              Guardar compra
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Proveedor" htmlFor="purchase-supplier">
              <Combobox
                id="purchase-supplier"
                aria-label="Proveedor"
                value={supplierId}
                onChange={setSupplierId}
                placeholder="Buscar proveedor…"
                searchPlaceholder="Buscar por nombre, RUC o contacto…"
                options={suppliers.map((supplier) => ({
                  value: String(supplier.id),
                  label: supplier.name,
                  description: supplier.taxId ? `RUC ${supplier.taxId}` : undefined,
                  keywords: `${supplier.taxId ?? ''} ${supplier.contactName ?? ''} ${supplier.email ?? ''}`,
                }))}
              />
            </Field>
            <Field label="Documento (opcional)">
              <Input value={documentNumber} maxLength={60} onChange={(e) => setDocumentNumber(e.target.value)} />
            </Field>
            <Field label="Notas (opcional)">
              <Input value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium">Productos</h3>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setLines((current) => [...current, { ...EMPTY_LINE }])}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Agregar línea
              </Button>
            </div>
            {lines.map((line, index) => (
              <div key={index} className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]">
                <Combobox
                  aria-label={`Producto línea ${index + 1}`}
                  value={line.productId}
                  onChange={(next) => updateLine(index, { productId: next })}
                  placeholder="Buscar producto…"
                  searchPlaceholder="Buscar por nombre, SKU o código…"
                  onSearchChange={setProductSearch}
                  loading={productsQuery.isFetching}
                  totalMatches={productsQuery.data?.total}
                  options={products.map((product) => ({
                    value: String(product.id),
                    label: product.name,
                    description: `${product.category.name} · ${product.unit}`,
                    keywords: `${product.sku ?? ''} ${product.barcode ?? ''}`,
                  }))}
                />
                <Input
                  aria-label={`Cantidad línea ${index + 1}`}
                  type="number"
                  step="0.001"
                  min="0"
                  placeholder="Cantidad"
                  value={line.quantity}
                  onChange={(e) => updateLine(index, { quantity: e.target.value })}
                />
                <Input
                  aria-label={`Costo unitario línea ${index + 1}`}
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Costo unit."
                  value={line.unitCost}
                  onChange={(e) => updateLine(index, { unitCost: e.target.value })}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Quitar línea ${index + 1}`}
                  disabled={lines.length === 1}
                  onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            ))}
          </div>
          {formError ? (
            <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">
              {formError}
            </p>
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}
