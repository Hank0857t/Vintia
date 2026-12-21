import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { PERMISSIONS } from '@vintia/shared';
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
  tableClass,
  tdClass,
  thClass,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { usePermissions } from '../lib/permissions';
import type { StockItemResponse } from '../lib/types';

export function StockPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const [search, setSearch] = useState('');
  const [onlyLow, setOnlyLow] = useState(false);
  const [productId, setProductId] = useState('');
  const [movementType, setMovementType] = useState<'AJUSTE' | 'MERMA'>('AJUSTE');
  const [direction, setDirection] = useState<'ENTRADA' | 'SALIDA'>('ENTRADA');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['stock', search, onlyLow],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (onlyLow) params.set('onlyLow', 'true');
      const qs = params.toString();
      return api<StockItemResponse[]>(`/stock${qs ? `?${qs}` : ''}`);
    },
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

  return (
    <div>
      <PageHeader
        title="Stock del local"
        subtitle="Existencias y stock mínimo por producto. Las alertas se calculan por local."
      />

      {can(PERMISSIONS.inventario.ajustes.crear) ? (
        <Card className="mb-5" data-tour="stock-quick-adjust">
          <h2 className="mb-3 text-sm font-semibold">Ajuste rápido de stock</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <Field label="Producto" className="lg:col-span-2">
              <Select value={productId} onChange={(e) => setProductId(e.target.value)}>
                <option value="">Selecciona…</option>
                {items.map((item) => (
                  <option key={item.productId} value={item.productId}>
                    {item.product.name} ({item.quantity})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Tipo">
              <Select value={movementType} onChange={(e) => setMovementType(e.target.value as 'AJUSTE' | 'MERMA')}>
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
          {formError ? <p role="alert" className="mt-2 text-sm text-red-300">{formError}</p> : null}
          <div className="mt-3">
            <Button loading={adjustMutation.isPending} onClick={() => adjustMutation.mutate()}>
              Registrar ajuste
            </Button>
          </div>
        </Card>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input
          aria-label="Buscar en stock"
          placeholder="Buscar producto…"
          value={search}
          className="max-w-xs"
          onChange={(e) => setSearch(e.target.value)}
        />
        <label className="inline-flex items-center gap-2 text-sm text-slate-300">
          <input
            type="checkbox"
            className="accent-amber-500"
            checked={onlyLow}
            onChange={(e) => setOnlyLow(e.target.checked)}
          />
          Solo stock bajo ({lowCount})
        </label>
      </div>

      {query.isLoading ? <LoadingBlock /> : null}
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data && items.length === 0 ? (
        <EmptyState title="Sin resultados" description="No hay productos que coincidan con el filtro." />
      ) : null}
      {items.length > 0 ? (
        <Card className="overflow-x-auto p-0" data-tour="stock-list">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Producto</th>
                <th className={thClass}>Categoría</th>
                <th className={thClass}>Área</th>
                <th className={thClass}>Stock actual</th>
                <th className={thClass}>Mínimo</th>
                <th className={thClass}>Estado</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.productId}>
                  <td className={tdClass}>
                    <p className="font-medium">{item.product.name}</p>
                    <p className="text-xs text-muted">{item.product.sku ?? 'Sin SKU'}</p>
                  </td>
                  <td className={tdClass}>{item.product.category.name}</td>
                  <td className={tdClass}>{item.product.preparationArea}</td>
                  <td className={tdClass}>
                    {item.quantity} {item.product.unit}
                  </td>
                  <td className={tdClass}>{item.minStock}</td>
                  <td className={tdClass}>
                    {item.lowStock ? (
                      <Badge tone="accent">Stock bajo</Badge>
                    ) : (
                      <Badge tone="success">OK</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
    </div>
  );
}
