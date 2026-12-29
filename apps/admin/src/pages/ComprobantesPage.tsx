import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, RefreshCw, Search, Send, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  PERMISSIONS,
  type BillingDocumentStatus,
  type BillingDocumentType,
} from '@vintia/shared';
import {
  BillingFields,
  billingSelectionPayload,
  defaultBillingSelection,
  type BillingSelection,
} from '../components/BillingFields';
import { Combobox } from '../components/Combobox';
import { DatePicker } from '../components/DatePicker';
import { CollapsibleSection, MenuItem, MoreMenu } from '../components/Disclosure';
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
import { api, downloadFile, errorMessage, newIdempotencyKey } from '../lib/api';
import { cn } from '../lib/cn';
import { formatDateTime, formatQty } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import type {
  BillingDocumentListResponse,
  BillingDocumentResponse,
  BillingDocumentSummary,
  BillingSaleRow,
  BillingSalesResponse,
  EmitBillingResponse,
  ProductListResponse,
} from '../lib/types';

const DOC_LABEL: Record<BillingDocumentType, string> = {
  BOLETA: 'Boleta',
  FACTURA: 'Factura',
  NOTA_CREDITO: 'Nota de credito',
  NOTA_DEBITO: 'Nota de debito',
};

const STATUS_LABEL: Record<BillingDocumentStatus, string> = {
  PENDIENTE: 'Pendiente',
  EN_PROCESO: 'En proceso',
  ACEPTADO: 'Aceptado',
  RECHAZADO: 'Rechazado',
  ANULADO: 'Descartado',
};

function statusTone(status: BillingDocumentStatus): 'neutral' | 'accent' | 'success' | 'danger' | 'info' {
  if (status === 'ACEPTADO') return 'success';
  if (status === 'RECHAZADO') return 'danger';
  if (status === 'PENDIENTE' || status === 'EN_PROCESO') return 'accent';
  return 'neutral';
}

function limaToday(): string {
  return new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 10);
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + days));
  return dt.toISOString().slice(0, 10);
}

function periodRange(period: 'dia' | 'semana' | 'mes', anchor: string): { from: string; to: string } {
  if (period === 'dia') return { from: anchor, to: anchor };
  if (period === 'semana') {
    const day = new Date(`${anchor}T00:00:00.000Z`).getUTCDay();
    const offset = (day + 6) % 7;
    const from = addDays(anchor, -offset);
    return { from, to: addDays(from, 6) };
  }
  const [y, m] = anchor.split('-').map(Number);
  const last = new Date(Date.UTC(y ?? 1970, m ?? 1, 0)).getUTCDate();
  const prefix = `${String(y)}-${String(m).padStart(2, '0')}`;
  return { from: `${prefix}-01`, to: `${prefix}-${String(last).padStart(2, '0')}` };
}

function tableLabel(row: BillingSaleRow): string {
  if (row.table.isVirtual) return 'Mostrador';
  return row.table.name ? `${row.table.number} · ${row.table.name}` : row.table.number;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function openBlob(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function VentasTab({ canEmit }: { canEmit: boolean }): React.JSX.Element {
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState<'dia' | 'semana' | 'mes'>('dia');
  const [anchor, setAnchor] = useState(limaToday());
  const [productId, setProductId] = useState('');
  const [statusFilter, setStatusFilter] = useState<'todos' | 'sin_comprobante' | 'con_comprobante'>(
    'todos',
  );
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [facturaSale, setFacturaSale] = useState<BillingSaleRow | null>(null);
  const [facturaSelection, setFacturaSelection] = useState<BillingSelection>(() =>
    defaultBillingSelection('FACTURA'),
  );
  const [facturaError, setFacturaError] = useState<string | null>(null);

  const range = periodRange(period, anchor);
  const productsQuery = useQuery({
    queryKey: ['products', 'for-billing-filter'],
    queryFn: () => api<ProductListResponse>('/productos?page=1&pageSize=100&isActive=true'),
  });
  const productOptions = (productsQuery.data?.items ?? []).map((product) => ({
    value: String(product.id),
    label: product.name,
    description: product.category.name,
    keywords: product.sku ?? '',
  }));

  const ventasQuery = useQuery({
    queryKey: ['comprobantes', 'ventas', range.from, range.to, productId, statusFilter, search, page],
    queryFn: () => {
      const params = new URLSearchParams({
        from: range.from,
        to: range.to,
        page: String(page),
        pageSize: '20',
        status: statusFilter,
      });
      if (productId) params.set('productId', productId);
      if (search.trim()) params.set('search', search.trim());
      return api<BillingSalesResponse>(`/comprobantes/ventas?${params.toString()}`);
    },
    refetchInterval: (query) => {
      const data = query.state.data as BillingSalesResponse | undefined;
      const pending = data?.items.some(
        (row) =>
          row.billingDocument &&
          (row.billingDocument.status === 'PENDIENTE' ||
            row.billingDocument.status === 'EN_PROCESO'),
      );
      return pending ? 3000 : false;
    },
  });

  const emitBoletas = useMutation({
    mutationFn: async () => {
      const checkIds = Array.from(selected);
      if (checkIds.length === 0) throw new Error('Selecciona al menos una venta.');
      return api<EmitBillingResponse>('/comprobantes/emitir', {
        method: 'POST',
        idem: newIdempotencyKey(),
        body: {
          entries: checkIds.map((checkId) => ({ checkId, documentType: 'BOLETA' })),
        },
      });
    },
    onSuccess: (result) => {
      toast.success(
        `${result.documents.length} boleta(s) en cola de envio a SUNAT`,
      );
      setSelected(new Set());
      void queryClient.invalidateQueries({ queryKey: ['comprobantes'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const emitFactura = useMutation({
    mutationFn: async () => {
      if (!facturaSale) throw new Error('Venta no seleccionada.');
      const payload = billingSelectionPayload(facturaSelection);
      if (!payload || payload.documentType !== 'FACTURA') {
        throw new Error('La factura requiere un cliente con RUC.');
      }
      return api<EmitBillingResponse>('/comprobantes/emitir', {
        method: 'POST',
        idem: newIdempotencyKey(),
        body: { entries: [{ checkId: facturaSale.checkId, ...payload }] },
      });
    },
    onSuccess: (result) => {
      toast.success(`Factura ${result.documents[0]?.fullNumber ?? ''} en cola de envio a SUNAT`);
      setFacturaSale(null);
      setFacturaError(null);
      setSelected(new Set());
      void queryClient.invalidateQueries({ queryKey: ['comprobantes'] });
    },
    onError: (error) => setFacturaError(errorMessage(error)),
  });

  const rows = ventasQuery.data?.items ?? [];
  const total = ventasQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 20));
  const selectableRows = rows.filter((row) => !row.billingDocument);

  const toggle = (checkId: number): void => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(checkId)) next.delete(checkId);
      else next.add(checkId);
      return next;
    });
  };

  const openFactura = (row: BillingSaleRow): void => {
    const base = defaultBillingSelection('FACTURA');
    if (row.customer && row.customer.documentType === 'RUC') {
      setFacturaSelection({ ...base, mode: 'existing', customerId: String(row.customer.id), docType: 'RUC' });
    } else {
      setFacturaSelection(base);
    }
    setFacturaError(null);
    setFacturaSale(row);
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[150px_160px_minmax(0,1fr)]">
          <Field label="Periodo" htmlFor="bill-period">
            <Select
              id="bill-period"
              value={period}
              onChange={(event) => {
                setPeriod(event.target.value as 'dia' | 'semana' | 'mes');
                setPage(1);
              }}
            >
              <option value="dia">Dia</option>
              <option value="semana">Semana</option>
              <option value="mes">Mes</option>
            </Select>
          </Field>
          <Field label="Fecha de referencia" htmlFor="bill-anchor">
            <DatePicker
              id="bill-anchor"
              value={anchor}
              onChange={(event) => {
                setAnchor(event.target.value || limaToday());
                setPage(1);
              }}
            />
          </Field>
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted">Producto (opcional)</p>
            <Combobox
              value={productId}
              onChange={(value) => {
                setProductId(value);
                setPage(1);
              }}
              options={productOptions}
              placeholder="Todos los productos"
              searchPlaceholder="Buscar producto..."
              emptyMessage="Sin productos"
              loading={productsQuery.isLoading}
              aria-label="Filtrar ventas por producto"
            />
          </div>
        </div>
        <p className="mt-2 text-[11px] text-muted">
          Periodo {range.from} al {range.to}: ventas cobradas por fecha de cobro (ultimo pago).
        </p>
        <CollapsibleSection title="Más filtros" description="Estado del comprobante y búsqueda" className="mt-3 bg-canvas/30">
          <div className="grid gap-2 sm:grid-cols-2">
              <Field label="Comprobante" htmlFor="bill-status-filter">
                <Select
                  id="bill-status-filter"
                  value={statusFilter}
                  onChange={(event) => {
                    setStatusFilter(
                      event.target.value as 'todos' | 'sin_comprobante' | 'con_comprobante',
                    );
                    setPage(1);
                  }}
                >
                  <option value="todos">Todas las ventas</option>
                  <option value="sin_comprobante">Sin comprobante</option>
                  <option value="con_comprobante">Con comprobante</option>
                </Select>
              </Field>
              <Field label="Buscar" htmlFor="bill-search">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                    aria-hidden="true"
                  />
                  <Input
                    id="bill-search"
                    value={search}
                    placeholder="Mesa, cliente o DNI/RUC"
                    className="pl-8"
                    onChange={(event) => {
                      setSearch(event.target.value);
                      setPage(1);
                    }}
                  />
                </div>
              </Field>
    
          </div>
        </CollapsibleSection>
      </Card>

      {canEmit && selectableRows.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-canvas/50 px-3 py-2">
          <p className="text-xs text-muted">
            {selected.size} venta(s) seleccionada(s) sin comprobante
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={selected.size === 0}
              onClick={() =>
                setSelected(new Set(selectableRows.map((row) => row.checkId)))
              }
            >
              Seleccionar todas
            </Button>
            <Button
              size="sm"
              loading={emitBoletas.isPending}
              disabled={selected.size === 0}
              onClick={() => emitBoletas.mutate()}
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              Emitir boleta(s)
            </Button>
          </div>
        </div>
      ) : null}

      {ventasQuery.isLoading ? <LoadingBlock /> : null}
      {ventasQuery.isError ? (
        <ErrorState
          message={errorMessage(ventasQuery.error)}
          onRetry={() => void ventasQuery.refetch()}
        />
      ) : null}
      {ventasQuery.data && rows.length === 0 ? (
        <EmptyState
          title="Sin ventas cobradas en el periodo"
          description="Cambia el periodo o los filtros para ver ventas cobradas."
        />
      ) : null}

      {rows.length > 0 ? (
        <Card className="overflow-hidden p-0 sm:p-0">
          <div className="table-scroll scrollbar-thin min-w-0">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-canvas/50 text-[10px] uppercase tracking-wide text-muted">
                  {canEmit ? (
                    <th className="w-8 px-3 py-2">
                      <span className="sr-only">Seleccionar</span>
                    </th>
                  ) : null}
                  <th className="px-3 py-2 font-semibold">Venta</th>
                  <th className="hidden px-3 py-2 font-semibold lg:table-cell">Productos</th>
                  <th className="px-3 py-2 text-right font-semibold">Total</th>
                  <th className="px-3 py-2 font-semibold">Comprobante</th>
                  <th className="px-3 py-2 text-right font-semibold">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((row) => {
                  const doc = row.billingDocument;
                  const canSelect = canEmit && !doc;
                  const itemsSummary = row.items
                    .map(
                      (item) =>
                        `${formatQty(item.quantity)} × ${item.productName}${
                          item.presentationName ? ` (${item.presentationName})` : ''
                        }`,
                    )
                    .join(' · ');
                  const itemsTitle = row.items
                    .map(
                      (item) =>
                        `${formatQty(item.quantity)} × ${item.productName}${
                          item.presentationName ? ` (${item.presentationName})` : ''
                        } — S/ ${item.lineTotal}`,
                    )
                    .join('\n');
                  return (
                    <tr key={row.checkId} className="align-top">
                      {canEmit ? (
                        <td className="px-3 py-2.5">
                          {canSelect || selected.has(row.checkId) ? (
                            <input
                              type="checkbox"
                              className="mt-0.5 h-4 w-4 accent-amber-500"
                              aria-label={`Seleccionar venta #${row.checkId}`}
                              disabled={!canSelect}
                              checked={selected.has(row.checkId)}
                              onChange={() => toggle(row.checkId)}
                            />
                          ) : null}
                        </td>
                      ) : null}
                      <td className="max-w-[300px] px-3 py-2.5">
                        <p className="font-semibold text-ink">
                          Venta #{row.checkId} · {tableLabel(row)}
                          {row.label ? ` · ${row.label}` : ''}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted">
                          Venta {formatDateTime(row.saleDate ?? row.collectedAt)} · Cobro{' '}
                          {formatDateTime(row.collectedAt)}
                        </p>
                        {row.customer ? (
                          <p
                            className="truncate text-[11px] text-muted"
                            title={`${row.customer.name} (${row.customer.documentType} ${row.customer.documentNumber})`}
                          >
                            {row.customer.name} ({row.customer.documentType}{' '}
                            {row.customer.documentNumber})
                          </p>
                        ) : null}
                        <p
                          className="mt-0.5 line-clamp-2 text-[11px] text-muted lg:hidden"
                          title={itemsTitle}
                        >
                          {itemsSummary}
                        </p>
                      </td>
                      <td className="hidden max-w-[340px] px-3 py-2.5 lg:table-cell">
                        <p className="line-clamp-2 text-[11px] text-muted" title={itemsTitle}>
                          {itemsSummary}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono font-semibold text-ink">
                        S/ {row.total}
                      </td>
                      <td className="max-w-[260px] px-3 py-2.5">
                        {doc ? (
                          <>
                            <Badge tone={statusTone(doc.status)}>
                              {DOC_LABEL[doc.documentType]} {doc.fullNumber} ·{' '}
                              {STATUS_LABEL[doc.status]}
                            </Badge>
                            {doc.errorMessage ? (
                              <p
                                className="mt-1 line-clamp-2 text-[11px] text-red-300"
                                title={doc.errorMessage}
                              >
                                {doc.errorMessage}
                              </p>
                            ) : null}
                          </>
                        ) : (
                          <Badge tone="accent">Sin comprobante</Badge>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {canSelect ? (
                          <MoreMenu label="Más">
                            <MenuItem onClick={() => openFactura(row)}>
                              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                              Emitir factura
                            </MenuItem>
                          </MoreMenu>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {ventasQuery.data && total > 20 ? (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted">
            Pagina {page} de {totalPages} · {total} venta(s)
          </p>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              Anterior
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            >
              Siguiente
            </Button>
          </div>
        </div>
      ) : null}

      <Dialog
        open={facturaSale !== null}
        onOpenChange={(open) => {
          if (!emitFactura.isPending && !open) {
            setFacturaSale(null);
            setFacturaError(null);
          }
        }}
        title={facturaSale ? `Emitir factura · Venta #${facturaSale.checkId}` : 'Emitir factura'}
        description="La factura incluye todos los items de la venta. Ingresa un cliente con RUC."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={emitFactura.isPending}
              onClick={() => {
                setFacturaSale(null);
                setFacturaError(null);
              }}
            >
              Cancelar
            </Button>
            <Button
              loading={emitFactura.isPending}
              onClick={() => emitFactura.mutate()}
            >
              Emitir factura
            </Button>
          </>
        }
      >
        {facturaSale ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-line bg-canvas/50 px-3 py-2 text-xs text-muted">
              <p className="font-semibold text-ink">
                Total S/ {facturaSale.total} · {tableLabel(facturaSale)}
              </p>
              <p>
                {facturaSale.customer
                  ? `Cliente de la venta: ${facturaSale.customer.name} (${facturaSale.customer.documentType} ${facturaSale.customer.documentNumber})`
                  : 'La venta no tiene cliente registrado.'}
              </p>
            </div>
            <BillingFields
              value={facturaSelection}
              onChange={setFacturaSelection}
              disabled={emitFactura.isPending}
            />
            {facturaError ? (
              <p
                role="alert"
                className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
              >
                {facturaError}
              </p>
            ) : null}
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

function DocumentosTab({ canEmit }: { canEmit: boolean }): React.JSX.Element {
  const queryClient = useQueryClient();
  const today = limaToday();
  const [from, setFrom] = useState(addDays(today, -30));
  const [to, setTo] = useState(today);
  const [status, setStatus] = useState<'' | BillingDocumentStatus>('');
  const [documentType, setDocumentType] = useState<'' | BillingDocumentType>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [detailId, setDetailId] = useState<number | null>(null);

  const docsQuery = useQuery({
    queryKey: ['comprobantes', 'docs', from, to, status, documentType, search, page],
    queryFn: () => {
      const params = new URLSearchParams({ from, to, page: String(page), pageSize: '20' });
      if (status) params.set('status', status);
      if (documentType) params.set('documentType', documentType);
      if (search.trim()) params.set('search', search.trim());
      return api<BillingDocumentListResponse>(`/comprobantes?${params.toString()}`);
    },
    refetchInterval: (query) => {
      const data = query.state.data as BillingDocumentListResponse | undefined;
      const pending = data?.items.some(
        (doc) => doc.status === 'PENDIENTE' || doc.status === 'EN_PROCESO',
      );
      return pending ? 3000 : false;
    },
  });

  const detailQuery = useQuery({
    queryKey: ['comprobantes', 'detail', detailId],
    queryFn: () => api<BillingDocumentResponse>(`/comprobantes/${detailId}`),
    enabled: detailId !== null,
  });

  const retryMutation = useMutation({
    mutationFn: (id: number) =>
      api<BillingDocumentSummary>(`/comprobantes/${id}/reintentar`, {
        method: 'POST',
        idem: newIdempotencyKey(),
        body: {},
      }),
    onSuccess: () => {
      toast.success('Reintento encolado');
      void queryClient.invalidateQueries({ queryKey: ['comprobantes'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const discardMutation = useMutation({
    mutationFn: (id: number) =>
      api<BillingDocumentSummary>(`/comprobantes/${id}/descartar`, {
        method: 'POST',
        idem: newIdempotencyKey(),
        body: {},
      }),
    onSuccess: () => {
      toast.success('Comprobante rechazado descartado');
      void queryClient.invalidateQueries({ queryKey: ['comprobantes'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const downloadXml = async (doc: BillingDocumentSummary): Promise<void> => {
    try {
      const file = await downloadFile(`/comprobantes/${doc.id}/xml`, `${doc.fullNumber}.xml`);
      triggerBlobDownload(file.blob, file.filename);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  const openPdf = async (doc: BillingDocumentSummary): Promise<void> => {
    try {
      const file = await downloadFile(`/comprobantes/${doc.id}/pdf`, `${doc.fullNumber}.pdf`);
      openBlob(file.blob);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const docs = docsQuery.data?.items ?? [];
  const total = docsQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 20));

  return (
    <div className="space-y-4">
      <Card>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[150px_150px_minmax(0,1fr)]">
          <Field label="Desde" htmlFor="docs-from">
            <DatePicker
              id="docs-from"
              value={from}
              onChange={(event) => {
                setFrom(event.target.value || today);
                setPage(1);
              }}
            />
          </Field>
          <Field label="Hasta" htmlFor="docs-to">
            <DatePicker
              id="docs-to"
              value={to}
              onChange={(event) => {
                setTo(event.target.value || today);
                setPage(1);
              }}
            />
          </Field>
          <Field label="Buscar" htmlFor="docs-search">
            <Input
              id="docs-search"
              value={search}
              placeholder="Cliente, documento o serie"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </Field>
        </div>
        <CollapsibleSection title="Más filtros" description="Tipo y estado del comprobante" className="mt-3 bg-canvas/30">
          <div className="grid gap-2 sm:grid-cols-2">
              <Field label="Tipo" htmlFor="docs-type">
                <Select
                  id="docs-type"
                  value={documentType}
                  onChange={(event) => {
                    setDocumentType(event.target.value as '' | BillingDocumentType);
                    setPage(1);
                  }}
                >
                  <option value="">Todos</option>
                  <option value="BOLETA">Boleta</option>
                  <option value="FACTURA">Factura</option>
                </Select>
              </Field>
              <Field label="Estado" htmlFor="docs-status">
                <Select
                  id="docs-status"
                  value={status}
                  onChange={(event) => {
                    setStatus(event.target.value as '' | BillingDocumentStatus);
                    setPage(1);
                  }}
                >
                  <option value="">Todos</option>
                  <option value="PENDIENTE">Pendiente</option>
                  <option value="EN_PROCESO">En proceso</option>
                  <option value="ACEPTADO">Aceptado</option>
                  <option value="RECHAZADO">Rechazado</option>
                  <option value="ANULADO">Descartado</option>
                </Select>
              </Field>
    
          </div>
        </CollapsibleSection>
      </Card>

      {docsQuery.isLoading ? <LoadingBlock /> : null}
      {docsQuery.isError ? (
        <ErrorState
          message={errorMessage(docsQuery.error)}
          onRetry={() => void docsQuery.refetch()}
        />
      ) : null}
      {docsQuery.data && docs.length === 0 ? (
        <EmptyState
          title="Sin comprobantes"
          description="Emite boletas o facturas desde el cobro o desde Ventas para SUNAT."
        />
      ) : null}

      {docs.length > 0 ? (
        <Card className="overflow-hidden p-0 sm:p-0">
          <div className="table-scroll scrollbar-thin min-w-0">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-canvas/50 text-[10px] uppercase tracking-wide text-muted">
                  <th className="px-3 py-2 font-semibold">Comprobante</th>
                  <th className="px-3 py-2 text-right font-semibold">Total</th>
                  <th className="px-3 py-2 font-semibold">Estado</th>
                  <th className="px-3 py-2 text-right font-semibold">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {docs.map((doc) => (
                  <tr key={doc.id} className="align-top">
                    <td className="px-3 py-2.5">
                      <p className="font-semibold text-ink">
                        {DOC_LABEL[doc.documentType]} {doc.fullNumber}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        {formatDateTime(doc.createdAt)}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono font-semibold text-ink">
                      S/ {doc.total}
                    </td>
                    <td className="max-w-[320px] px-3 py-2.5">
                      <Badge tone={statusTone(doc.status)}>{STATUS_LABEL[doc.status]}</Badge>
                      {doc.cdrDescription ? (
                        <p
                          className="mt-1 line-clamp-2 text-[11px] text-muted"
                          title={`CDR ${doc.cdrCode ?? '—'}: ${doc.cdrDescription}`}
                        >
                          CDR {doc.cdrCode ?? '—'}: {doc.cdrDescription}
                        </p>
                      ) : null}
                      {doc.errorMessage ? (
                        <p
                          className="mt-1 line-clamp-2 text-[11px] text-red-300"
                          title={doc.errorMessage}
                        >
                          {doc.errorMessage}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setDetailId(doc.id)}
                        >
                          Ver detalle
                        </Button>
                        <MoreMenu label="Más">
                          <MenuItem onClick={() => void downloadXml(doc)}>
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            Descargar XML
                          </MenuItem>
                          {doc.status === 'ACEPTADO' ? (
                            <MenuItem onClick={() => void openPdf(doc)}>
                              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                              Abrir PDF
                            </MenuItem>
                          ) : null}
                          {canEmit &&
                          (doc.status === 'PENDIENTE' || doc.status === 'RECHAZADO') ? (
                            <MenuItem
                              disabled={retryMutation.isPending}
                              onClick={() => retryMutation.mutate(doc.id)}
                            >
                              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                              Reintentar envío
                            </MenuItem>
                          ) : null}
                          {canEmit && doc.status === 'RECHAZADO' ? (
                            <MenuItem
                              danger
                              disabled={discardMutation.isPending}
                              onClick={() => discardMutation.mutate(doc.id)}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Descartar rechazado
                            </MenuItem>
                          ) : null}
                        </MoreMenu>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {docsQuery.data && total > 20 ? (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted">
            Pagina {page} de {totalPages} · {total} comprobante(s)
          </p>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              Anterior
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            >
              Siguiente
            </Button>
          </div>
        </div>
      ) : null}

      <Dialog
        open={detailId !== null}
        onOpenChange={(open) => {
          if (!open) setDetailId(null);
        }}
        title={
          detailQuery.data
            ? `${DOC_LABEL[detailQuery.data.documentType]} ${detailQuery.data.fullNumber}`
            : 'Comprobante'
        }
        wide
        footer={<Button onClick={() => setDetailId(null)}>Cerrar</Button>}
      >
        {detailQuery.isLoading ? <LoadingBlock /> : null}
        {detailQuery.isError ? <ErrorState message={errorMessage(detailQuery.error)} /> : null}
        {detailQuery.data ? (
          <div className="space-y-3 text-sm">
            <div className="grid gap-2 rounded-xl border border-line bg-canvas/50 p-3 text-xs sm:grid-cols-2">
              <p>
                <span className="text-muted">Estado: </span>
                <span className="font-semibold text-ink">{STATUS_LABEL[detailQuery.data.status]}</span>
              </p>
              <p>
                <span className="text-muted">Emitido: </span>
                {formatDateTime(detailQuery.data.issueDate)}
              </p>
              <p>
                <span className="text-muted">Cliente: </span>
                {detailQuery.data.customerName}
                {detailQuery.data.customerDocumentNumber
                  ? ` (${detailQuery.data.customerDocumentType} ${detailQuery.data.customerDocumentNumber})`
                  : ''}
              </p>
              <p>
                <span className="text-muted">Emisor: </span>
                {detailQuery.data.issuerName} · RUC {detailQuery.data.issuerTaxId}
              </p>
              <p>
                <span className="text-muted">Base / IGV / Total: </span>
                S/ {detailQuery.data.taxableBase} · S/ {detailQuery.data.igvAmount} · S/ {detailQuery.data.total}
              </p>
              {detailQuery.data.cdrDescription ? (
                <p>
                  <span className="text-muted">CDR: </span>
                  {detailQuery.data.cdrCode} {detailQuery.data.cdrDescription}
                </p>
              ) : null}
            </div>
            {detailQuery.data.errorMessage ? (
              <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                {detailQuery.data.errorMessage}
              </p>
            ) : null}
            <ul className="space-y-1 text-xs">
              {detailQuery.data.items.map((item) => (
                <li key={item.id} className="flex justify-between gap-2 rounded bg-canvas px-2 py-1">
                  <span>
                    {formatQty(item.quantity)} {item.unit} × {item.description}
                  </span>
                  <span className="font-mono">S/ {item.lineTotal}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

export function ComprobantesPage(): React.JSX.Element {
  const { can } = usePermissions();
  const canView = can(PERMISSIONS.facturacion.ver);
  const canEmit = can(PERMISSIONS.facturacion.emitir);
  const [tab, setTab] = useState<'ventas' | 'docs'>('ventas');

  if (!canView) {
    return <ErrorState message="No tienes permiso para ver comprobantes electronicos." />;
  }

  return (
    <div>
      <PageHeader
        title="Comprobantes"
        subtitle="Bandeja de ventas cobradas para SUNAT y comprobantes electronicos."
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={tab === 'ventas' ? 'primary' : 'secondary'}
          onClick={() => setTab('ventas')}
        >
          Ventas para SUNAT
        </Button>
        <Button
          size="sm"
          variant={tab === 'docs' ? 'primary' : 'secondary'}
          onClick={() => setTab('docs')}
        >
          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
          Comprobantes
        </Button>
      </div>
      <div className={cn(tab !== 'ventas' && 'hidden')}>
        <VentasTab canEmit={canEmit} />
      </div>
      <div className={cn(tab !== 'docs' && 'hidden')}>
        <DocumentosTab canEmit={canEmit} />
      </div>
    </div>
  );
}
