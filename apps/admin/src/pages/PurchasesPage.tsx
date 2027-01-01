import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { ChevronDown, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { PERMISSIONS } from '@vintia/shared';
import { Combobox } from '../components/Combobox';
import { DateRangePicker } from '../components/DatePicker';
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
  Textarea,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { cn } from '../lib/cn';
import { formatDateTime, formatQty } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import type {
  ProductListResponse,
  PurchaseListResponse,
  PurchaseResponse,
  SupplierResponse,
} from '../lib/types';

interface PurchaseLine {
  productId: string;
  presentationId: string;
  quantity: string;
  unitCost: string;
}

const EMPTY_LINE: PurchaseLine = {
  productId: '',
  presentationId: '',
  quantity: '1',
  unitCost: '',
};

function lineSubtotal(line: PurchaseLine): number {
  const quantity = Number(line.quantity);
  const unitCost = Number(line.unitCost);
  if (!Number.isFinite(quantity) || !Number.isFinite(unitCost)) return 0;
  return quantity > 0 && unitCost >= 0 ? quantity * unitCost : 0;
}

export function PurchasesPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canCreate = can(PERMISSIONS.inventario.compras.crear);
  const canAnnul = can(PERMISSIONS.inventario.compras.anular);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [documentNumber, setDocumentNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<PurchaseLine[]>([{ ...EMPTY_LINE }]);
  const [productSearch, setProductSearch] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [filterSupplier, setFilterSupplier] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [annulTarget, setAnnulTarget] = useState<PurchaseResponse | null>(null);
  const [annulReason, setAnnulReason] = useState('');
  const [annulError, setAnnulError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const invalidRange = Boolean(filterFrom && filterTo && filterFrom > filterTo);
  const listParams = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (filterFrom) listParams.set('from', filterFrom);
  if (filterTo) listParams.set('to', filterTo);
  if (filterSupplier) listParams.set('supplierId', filterSupplier);
  if (filterStatus) listParams.set('status', filterStatus);

  const purchasesQuery = useQuery({
    queryKey: [
      'purchases',
      filterFrom,
      filterTo,
      filterSupplier,
      filterStatus,
      page,
      pageSize,
    ],
    queryFn: () => api<PurchaseListResponse>(`/compras?${listParams.toString()}`),
    enabled: !invalidRange,
  });
  const suppliersQuery = useQuery({
    queryKey: ['catalog', 'proveedores'],
    queryFn: () => api<SupplierResponse[]>('/proveedores'),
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

  const suppliers = suppliersQuery.data ?? [];
  const activeSuppliers = suppliers.filter((supplier) => supplier.isActive);
  const products = productsQuery.data?.items ?? [];
  const purchases = purchasesQuery.data?.items ?? [];
  const total = purchasesQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const fromRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const toRow = Math.min(total, page * pageSize);
  const hasFilters = Boolean(filterFrom || filterTo || filterSupplier || filterStatus);
  const pageReceived = purchases.filter((purchase) => purchase.status === 'RECIBIDA');
  const pageInvested = pageReceived.reduce((sum, purchase) => sum + Number(purchase.total), 0);
  const linesTotal = lines.reduce((sum, line) => sum + lineSubtotal(line), 0);
  const readyToCreate = activeSuppliers.length > 0 && products.length > 0;

  const openCreate = (): void => {
    setSupplierId(activeSuppliers[0] ? String(activeSuppliers[0].id) : '');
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

  const clearFilters = (): void => {
    setFilterFrom('');
    setFilterTo('');
    setFilterSupplier('');
    setFilterStatus('');
    setPage(1);
  };

  const openAnnul = (purchase: PurchaseResponse): void => {
    setAnnulTarget(purchase);
    setAnnulReason('');
    setAnnulError(null);
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      const numericSupplier = Number(supplierId);
      if (!Number.isInteger(numericSupplier) || numericSupplier <= 0) {
        throw new Error('Selecciona un proveedor.');
      }
      const items = lines.map((line) => ({
        productId: Number(line.productId),
        ...(line.presentationId ? { presentationId: Number(line.presentationId) } : {}),
        quantity: Number(line.quantity),
        unitCost: Number(line.unitCost),
      }));
      if (items.length === 0) throw new Error('Agrega al menos un producto.');
      for (const item of items) {
        if (!Number.isInteger(item.productId) || item.productId <= 0) {
          throw new Error('Selecciona un producto en cada línea.');
        }
        if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
          throw new Error('Cantidad inválida.');
        }
        if (!Number.isFinite(item.unitCost) || item.unitCost < 0) {
          throw new Error('Costo inválido.');
        }
      }
      if (new Set(items.map((item) => item.productId)).size !== items.length) {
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
    mutationFn: async ({ id, reason }: { id: number; reason: string }) => {
      const trimmed = reason.trim();
      if (trimmed.length < 3) throw new Error('El motivo debe tener al menos 3 caracteres.');
      return api(`/compras/${id}/anular`, {
        method: 'POST',
        body: { reason: trimmed },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Compra anulada y stock revertido');
      setAnnulTarget(null);
      setAnnulReason('');
      setAnnulError(null);
      void queryClient.invalidateQueries({ queryKey: ['purchases'] });
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
    },
    onError: (error) => setAnnulError(errorMessage(error)),
  });

  return (
    <div>
      <PageHeader
        title="Compras"
        subtitle="Registra compras a proveedores; cada entrada genera movimientos de inventario."
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              loading={purchasesQuery.isFetching}
              onClick={() => void purchasesQuery.refetch()}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Actualizar
            </Button>
            {canCreate ? (
              <Button onClick={openCreate} disabled={!readyToCreate}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Registrar compra
              </Button>
            ) : null}
          </>
        }
      />
      {canCreate && !readyToCreate ? (
        <p className="mb-3 text-xs text-amber-300">
          Necesitas al menos un proveedor activo (Catálogo) y un producto activo para registrar
          compras.
        </p>
      ) : null}

      <Card className="mb-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="w-full sm:w-auto">
            <p className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
              Rango de fechas
            </p>
            <DateRangePicker
              from={filterFrom}
              to={filterTo}
              onChange={(next) => {
                setFilterFrom(next.from);
                setFilterTo(next.to);
                setPage(1);
              }}
            />
          </div>
          <div className="w-full sm:w-52">
            <label
              htmlFor="purchases-supplier-filter"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted"
            >
              Proveedor
            </label>
            <Combobox
              id="purchases-supplier-filter"
              aria-label="Filtrar por proveedor"
              value={filterSupplier}
              onChange={(next) => {
                setFilterSupplier(next);
                setPage(1);
              }}
              placeholder="Todos los proveedores"
              searchPlaceholder="Buscar proveedor…"
              options={[
                { value: '', label: 'Todos los proveedores' },
                ...suppliers.map((supplier) => ({
                  value: String(supplier.id),
                  label: supplier.name,
                  description: supplier.taxId ? `RUC ${supplier.taxId}` : undefined,
                  keywords: `${supplier.taxId ?? ''} ${supplier.contactName ?? ''}`,
                })),
              ]}
            />
          </div>
          <div className="w-full sm:w-40">
            <label
              htmlFor="purchases-status"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted"
            >
              Estado
            </label>
            <Select
              id="purchases-status"
              className="h-10"
              value={filterStatus}
              onChange={(event) => {
                setFilterStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="">Todos</option>
              <option value="RECIBIDA">Recibidas</option>
              <option value="ANULADA">Anuladas</option>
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
            Compras <strong className="font-mono text-ink">{total}</strong>
          </span>
          <span>
            Recibidas (página){' '}
            <strong className="font-mono text-ink">{pageReceived.length}</strong>
          </span>
          <span>
            Invertido (página){' '}
            <strong className="font-mono text-ink">S/ {pageInvested.toFixed(2)}</strong>
          </span>
        </div>
      </Card>

      {purchasesQuery.isLoading ? <LoadingBlock /> : null}
      {purchasesQuery.isError ? (
        <ErrorState
          message={errorMessage(purchasesQuery.error)}
          onRetry={() => void purchasesQuery.refetch()}
        />
      ) : null}
      {!invalidRange && purchasesQuery.data && purchases.length === 0 ? (
        <EmptyState
          title={hasFilters ? 'Sin compras con esos filtros' : 'Sin compras registradas'}
          description={
            hasFilters
              ? 'Prueba con otro rango de fechas, proveedor o estado.'
              : 'Registra la primera compra para cargar stock.'
          }
          action={
            !hasFilters && canCreate && readyToCreate ? (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Registrar compra
              </Button>
            ) : null
          }
        />
      ) : null}

      {purchases.length > 0 ? (
        <Card className="overflow-hidden p-0 sm:p-0" data-tour="purchases-list">
          <div className="table-scroll scrollbar-thin min-w-0">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-canvas/50 text-[10px] uppercase tracking-wide text-muted">
                  <th className="px-3 py-2 font-semibold">Compra</th>
                  <th className="hidden px-3 py-2 font-semibold md:table-cell">Proveedor</th>
                  <th className="hidden px-3 py-2 font-semibold lg:table-cell">Productos</th>
                  <th className="px-3 py-2 text-right font-semibold">Total</th>
                  <th className="px-3 py-2 text-right font-semibold">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {purchases.map((purchase) => {
                  const annulled = purchase.status === 'ANULADA';
                  const itemsSummary = purchase.items
                    .map(
                      (item) =>
                        `${formatQty(item.quantity)} × ${item.product.name}${
                          item.presentationName
                            ? ` (${item.presentationName}: ${formatQty(item.baseQuantity)} ${item.product.unit})`
                            : ''
                        }`,
                    )
                    .join(' · ');
                  const expanded = expandedId === purchase.id;
                  return (
                    <Fragment key={purchase.id}>
                    <tr
                      className={cn('align-top', annulled && 'bg-red-500/[0.04]')}
                    >
                      <td className="max-w-[280px] px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-ink">
                            Compra N.° {purchase.id}
                          </span>
                          <Badge tone={annulled ? 'danger' : 'success'}>
                            {annulled ? 'Anulada' : 'Recibida'}
                          </Badge>
                          {purchase.documentNumber ? (
                            <span className="text-[11px] text-muted">
                              {purchase.documentNumber}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted">
                          {formatDateTime(purchase.receivedAt)}
                        </p>
                        <p className="text-[11px] text-muted md:hidden">
                          {purchase.supplier.name}
                        </p>
                        <p
                          className="mt-0.5 line-clamp-2 text-[11px] text-muted lg:hidden"
                          title={itemsSummary}
                        >
                          {itemsSummary}
                        </p>
                        {purchase.notes ? (
                          <p
                            className="mt-0.5 line-clamp-1 text-[11px] text-muted"
                            title={purchase.notes}
                          >
                            Nota: {purchase.notes}
                          </p>
                        ) : null}
                        {annulled ? (
                          <p className="mt-1 text-[11px] text-red-300">
                            Anulada
                            {purchase.annulledAt
                              ? ` el ${formatDateTime(purchase.annulledAt)}`
                              : ''}
                            {purchase.annulledBy ? ` por ${purchase.annulledBy.name}` : ''}
                            {purchase.annulReason ? ` · ${purchase.annulReason}` : ''}
                          </p>
                        ) : null}
                      </td>
                      <td className="hidden max-w-[220px] px-3 py-2.5 md:table-cell">
                        <p className="truncate font-medium text-ink" title={purchase.supplier.name}>
                          {purchase.supplier.name}
                        </p>
                        <p className="truncate text-[11px] text-muted">
                          Registró {purchase.createdBy.name}
                        </p>
                      </td>
                      <td className="hidden max-w-[360px] px-3 py-2.5 lg:table-cell">
                        <p
                          className="line-clamp-2 text-[11px] text-muted"
                          title={itemsSummary}
                        >
                          {itemsSummary}
                        </p>
                      </td>
                      <td
                        className={cn(
                          'whitespace-nowrap px-3 py-2.5 text-right font-mono font-semibold',
                          annulled ? 'text-muted line-through' : 'text-ink',
                        )}
                      >
                        S/ {purchase.total}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <Button
                            variant="secondary"
                            size="sm"
                            className="whitespace-nowrap"
                            aria-expanded={expanded}
                            aria-controls={`purchase-detail-${purchase.id}`}
                            onClick={() =>
                              setExpandedId((current) =>
                                current === purchase.id ? null : purchase.id,
                              )
                            }
                          >
                            {expanded ? 'Ver menos' : 'Ver más'}
                            <ChevronDown
                              className={cn(
                                'h-3.5 w-3.5 transition-transform',
                                expanded && 'rotate-180',
                              )}
                              aria-hidden="true"
                            />
                          </Button>
                          {canAnnul && !annulled ? (
                            <Button
                              variant="danger"
                              size="sm"
                              onClick={() => openAnnul(purchase)}
                            >
                              Anular
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                    {expanded ? (
                      <tr
                        id={`purchase-detail-${purchase.id}`}
                        className="bg-canvas/40"
                      >
                        <td colSpan={5} className="px-3 py-3">
                          <div className="overflow-hidden rounded-xl border border-line bg-surface">
                            <p className="border-b border-line px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-muted">
                              Productos comprados ({purchase.items.length})
                            </p>
                            <ul className="divide-y divide-line">
                              {purchase.items.map((item) => (
                                <li
                                  key={item.id}
                                  className="flex items-start justify-between gap-3 px-3 py-2"
                                >
                                  <div className="min-w-0">
                                    <p className="break-words text-xs font-medium text-ink">
                                      {item.product.name}
                                    </p>
                                    <p className="mt-0.5 text-[11px] text-muted">
                                      {formatQty(item.quantity)} ×{' '}
                                      {item.presentationName
                                        ? `${item.presentationName} (${formatQty(item.factor)} ${item.product.unit})`
                                        : item.product.unit}{' '}
                                      · Costo unit. S/ {item.unitCost}
                                      {item.presentationName
                                        ? ` · ${formatQty(item.baseQuantity)} ${item.product.unit}`
                                        : ''}
                                    </p>
                                  </div>
                                  <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-ink">
                                    S/ {item.subtotal}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {purchasesQuery.data && total > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs text-muted">
              Mostrando {fromRow}–{toRow} de {total} · página {page} de {totalPages}
            </p>
            <label className="inline-flex items-center gap-2 text-xs text-muted">
              Mostrar
              <Select
                aria-label="Compras por página"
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
                options={activeSuppliers.map((supplier) => ({
                  value: String(supplier.id),
                  label: supplier.name,
                  description: supplier.taxId ? `RUC ${supplier.taxId}` : undefined,
                  keywords: `${supplier.taxId ?? ''} ${supplier.contactName ?? ''} ${supplier.email ?? ''}`,
                }))}
              />
            </Field>
            <Field label="Documento (opcional)" htmlFor="purchase-document">
              <Input
                id="purchase-document"
                value={documentNumber}
                maxLength={60}
                placeholder="Factura, boleta o guía (ej. FF03 - 7434)"
                onChange={(event) => setDocumentNumber(event.target.value)}
              />
              <p className="mt-1 text-[11px] text-muted">
                Si ya existe una compra recibida con este documento y proveedor, los productos se
                acumulan en ese mismo registro.
              </p>
            </Field>
            <Field label="Notas (opcional)" htmlFor="purchase-notes">
              <Input
                id="purchase-notes"
                value={notes}
                maxLength={500}
                onChange={(event) => setNotes(event.target.value)}
              />
            </Field>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium text-ink">Productos</h3>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setLines((current) => [...current, { ...EMPTY_LINE }])}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Agregar línea
              </Button>
            </div>

            <div className="hidden gap-2 px-1 text-[10px] font-semibold uppercase tracking-wide text-muted sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)_96px_112px_90px_32px]">
              <span>Producto</span>
              <span>Presentacion</span>
              <span>Cantidad</span>
              <span>Costo unit. (S/)</span>
              <span className="text-right">Subtotal</span>
              <span />
            </div>

            {lines.map((line, index) => {
              const lineProduct = products.find(
                (product) => String(product.id) === line.productId,
              );
              const activePresentations =
                lineProduct?.presentations.filter((presentation) => presentation.isActive) ?? [];
              return (
              <div
                key={index}
                className="grid gap-2 rounded-xl border border-line bg-canvas/40 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)_96px_112px_90px_32px] sm:items-center sm:border-0 sm:bg-transparent sm:p-0"
              >
                <Combobox
                  aria-label={`Producto línea ${index + 1}`}
                  value={line.productId}
                  onChange={(next) =>
                    updateLine(index, { productId: next, presentationId: '' })
                  }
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
                <Select
                  aria-label={`Presentacion linea ${index + 1}`}
                  className="h-10"
                  value={line.presentationId}
                  disabled={!lineProduct}
                  onChange={(event) =>
                    updateLine(index, { presentationId: event.target.value })
                  }
                >
                  <option value="">
                    {lineProduct ? `${lineProduct.unit} (unidad base)` : 'Unidad base'}
                  </option>
                  {activePresentations.map((presentation) => (
                    <option key={presentation.id} value={presentation.id}>
                      {presentation.name} ({formatQty(presentation.factor)} {lineProduct?.unit})
                    </option>
                  ))}
                </Select>
                <Input
                  aria-label={`Cantidad línea ${index + 1}`}
                  type="number"
                  step="0.001"
                  min="0"
                  placeholder="Cantidad"
                  value={line.quantity}
                  onChange={(event) => updateLine(index, { quantity: event.target.value })}
                />
                <Input
                  aria-label={`Costo unitario línea ${index + 1}`}
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Costo unit."
                  value={line.unitCost}
                  onChange={(event) => updateLine(index, { unitCost: event.target.value })}
                />
                <p className="text-right font-mono text-sm font-medium text-ink">
                  S/ {lineSubtotal(line).toFixed(2)}
                </p>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Quitar línea ${index + 1}`}
                  disabled={lines.length === 1}
                  onClick={() =>
                    setLines((current) => current.filter((_, i) => i !== index))
                  }
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-canvas/50 px-4 py-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                Resumen
              </p>
              <p className="text-xs text-muted">
                {lines.length} línea{lines.length === 1 ? '' : 's'} de compra
              </p>
            </div>
            <div className="text-right">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                Total estimado
              </p>
              <p className="font-mono text-xl font-semibold text-ink">
                S/ {linesTotal.toFixed(2)}
              </p>
            </div>
          </div>

          {formError ? (
            <p
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200"
            >
              {formError}
            </p>
          ) : null}
        </div>
      </Dialog>

      <Dialog
        open={annulTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setAnnulTarget(null);
            setAnnulReason('');
            setAnnulError(null);
          }
        }}
        title={annulTarget ? `Anular compra N.° ${annulTarget.id}` : 'Anular compra'}
        description="El stock se revierte con movimientos de inventario; la compra no se elimina."
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setAnnulTarget(null);
                setAnnulReason('');
                setAnnulError(null);
              }}
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={annulMutation.isPending}
              onClick={() => {
                if (annulTarget) {
                  annulMutation.mutate({ id: annulTarget.id, reason: annulReason });
                }
              }}
            >
              Confirmar anulación
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {annulTarget ? (
            <div className="rounded-xl bg-canvas px-3.5 py-3 text-sm">
              <p className="font-medium text-ink">{annulTarget.supplier.name}</p>
              <p className="mt-0.5 text-xs text-muted">
                Total S/ {annulTarget.total} · {formatDateTime(annulTarget.receivedAt)}
              </p>
            </div>
          ) : null}
          <Field
            label="Motivo de anulación"
            htmlFor="annul-reason"
            hint="Mínimo 3 caracteres."
          >
            <Textarea
              id="annul-reason"
              value={annulReason}
              maxLength={300}
              placeholder="Ej. Producto en mal estado o error de registro"
              onChange={(event) => setAnnulReason(event.target.value)}
            />
          </Field>
          {annulError ? (
            <p role="alert" className="text-sm text-red-300">
              {annulError}
            </p>
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}
