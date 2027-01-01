import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  Download,
  FileText,
  Printer,
  RefreshCw,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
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
import { DatePicker, DateRangePicker } from '../components/DatePicker';
import { MenuItem, MoreMenu } from '../components/Disclosure';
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
import { useAuthStore } from '../lib/auth-store';
import { cn } from '../lib/cn';
import { formatDateTime, formatQty } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import { printInternalTicket, type TicketData } from '../lib/ticket';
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
  NOTA_CREDITO: 'Nota de crédito',
  NOTA_DEBITO: 'Nota de débito',
};

const STATUS_LABEL: Record<BillingDocumentStatus, string> = {
  PENDIENTE: 'Pendiente',
  EN_PROCESO: 'En proceso',
  ACEPTADO: 'Aceptado',
  RECHAZADO: 'Rechazado',
  ANULADO: 'Descartado',
};

const STATUS_TONE: Record<
  BillingDocumentStatus,
  'neutral' | 'accent' | 'success' | 'danger' | 'info'
> = {
  ACEPTADO: 'success',
  RECHAZADO: 'danger',
  PENDIENTE: 'accent',
  EN_PROCESO: 'accent',
  ANULADO: 'neutral',
};

function statusTone(status: BillingDocumentStatus): 'neutral' | 'accent' | 'success' | 'danger' | 'info' {
  return STATUS_TONE[status];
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

function formatDateOnly(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return date;
  return new Intl.DateTimeFormat('es-PE', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
    .format(new Date(year, month - 1, day))
    .replace('.', '');
}

function rangeLabel(from: string, to: string): string {
  if (from === to) return `Cobros del ${formatDateOnly(from)}`;
  return `Cobros del ${formatDateOnly(from)} al ${formatDateOnly(to)}`;
}

function tableLabel(row: BillingSaleRow): string {
  if (row.table.isVirtual) return 'Mostrador';
  return row.table.name
    ? `Mesa ${row.table.number} · ${row.table.name}`
    : `Mesa ${row.table.number}`;
}

function saleTitle(row: BillingSaleRow): string {
  return [tableLabel(row), row.label].filter(Boolean).join(' · ');
}

const PAYMENT_LABEL: Record<string, string> = {
  EFECTIVO: 'Efectivo',
  TARJETA: 'Tarjeta',
  YAPE_PLIN: 'Yape / Plin',
  OTRO: 'Otro',
};

function saleTicketData(row: BillingSaleRow): TicketData {
  return {
    kindLabel: row.table.isVirtual ? 'Mostrador' : 'Mesa',
    reference:
      row.table.isVirtual
        ? `Venta #${row.checkId}`
        : [row.table.number ? `Mesa ${row.table.number}` : null, row.label]
            .filter(Boolean)
            .join(' · '),
    dateText: formatDateTime(row.saleDate ?? row.collectedAt),
    items: row.saleItems.map((item) => ({
      name: `${item.productName}${item.presentationName ? ` (${item.presentationName})` : ''}`,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineTotal: item.lineTotal,
    })),
    total: row.total,
    payments: row.payments.map((payment) => ({
      label: PAYMENT_LABEL[payment.method] ?? payment.method,
      amount: payment.amount,
    })),
    customerName: row.customer?.name ?? null,
    footer: 'Ticket interno · No es comprobante de pago',
  };
}

function documentTicketData(detail: BillingDocumentResponse): TicketData {
  return {
    kindLabel: DOC_LABEL[detail.documentType],
    reference: detail.fullNumber,
    dateText: formatDateTime(detail.issueDate),
    items: detail.items.map((item) => ({
      name: item.description,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineTotal: item.lineTotal,
    })),
    total: detail.total,
    payments: [],
    customerName: detail.customerName,
    footer: 'Ticket interno · Copia de control',
  };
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

function PendingTicketChip(): React.JSX.Element {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-canvas px-2 py-0.5 text-[11px] font-medium text-muted">
      <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
      Por emitir
    </span>
  );
}

function Pagination({
  total,
  page,
  pageSize,
  onPage,
  noun,
}: {
  total: number;
  page: number;
  pageSize: number;
  onPage: (next: number) => void;
  noun: string;
}): React.JSX.Element | null {
  if (total <= 0) return null;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-muted">
        Mostrando {start}–{end} de {total} {noun}
      </p>
      {totalPages > 1 ? (
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={page <= 1}
            onClick={() => onPage(Math.max(1, page - 1))}
          >
            Anterior
          </Button>
          <span className="text-xs font-medium text-muted">
            {page} / {totalPages}
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={page >= totalPages}
            onClick={() => onPage(Math.min(totalPages, page + 1))}
          >
            Siguiente
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function ComprobanteDetailDialog({
  documentId,
  onClose,
}: {
  documentId: number | null;
  onClose: () => void;
}): React.JSX.Element {
  const detailQuery = useQuery({
    queryKey: ['comprobantes', 'detail', documentId],
    queryFn: () => api<BillingDocumentResponse>(`/comprobantes/${documentId}`),
    enabled: documentId !== null,
  });
  const userSettings = useAuthStore((state) => state.user?.settings);
  const detail = detailQuery.data;
  const printDetailTicket = (): void => {
    if (!detail) return;
    try {
      printInternalTicket(documentTicketData(detail), userSettings ?? {});
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  return (
    <Dialog
      open={documentId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={detail ? `${DOC_LABEL[detail.documentType]} ${detail.fullNumber}` : 'Comprobante'}
      wide
      footer={
        <>
          {detail ? (
            <Button variant="secondary" onClick={printDetailTicket}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              Imprimir ticket interno
            </Button>
          ) : null}
          <Button onClick={onClose}>Cerrar</Button>
        </>
      }
    >
      {detailQuery.isLoading ? <LoadingBlock /> : null}
      {detailQuery.isError ? (
        <ErrorState
          message={errorMessage(detailQuery.error)}
          onRetry={() => void detailQuery.refetch()}
        />
      ) : null}
      {detail ? (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted">Emitido {formatDateTime(detail.issueDate)}</p>
            <Badge tone={statusTone(detail.status)}>{STATUS_LABEL[detail.status]}</Badge>
          </div>

          {detail.errorMessage ? (
            <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
              {detail.errorMessage}
            </p>
          ) : null}

          <div className="grid gap-3 rounded-xl border border-line bg-canvas/50 p-3 text-xs sm:grid-cols-2">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                Cliente
              </p>
              <p className="mt-0.5 break-words font-medium text-ink">
                {detail.customerName}
                {detail.customerDocumentNumber
                  ? ` · ${detail.customerDocumentType} ${detail.customerDocumentNumber}`
                  : ''}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                Emisor
              </p>
              <p className="mt-0.5 break-words font-medium text-ink">
                {detail.issuerName ?? '—'}
                {detail.issuerTaxId ? ` · RUC ${detail.issuerTaxId}` : ''}
              </p>
            </div>
            {detail.cdrDescription ? (
              <div className="min-w-0 sm:col-span-2">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                  Respuesta SUNAT
                </p>
                <p className="mt-0.5 break-words text-muted">
                  {detail.cdrCode ? `CDR ${detail.cdrCode}: ` : ''}
                  {detail.cdrDescription}
                </p>
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl border border-line bg-canvas/50 p-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted">
                Base imponible
              </p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-ink">
                S/ {detail.taxableBase}
              </p>
            </div>
            <div className="rounded-xl border border-line bg-canvas/50 p-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted">
                Exonerado
              </p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-ink">
                S/ {detail.exemptAmount}
              </p>
            </div>
            <div className="rounded-xl border border-line bg-canvas/50 p-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted">IGV</p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-ink">
                S/ {detail.igvAmount}
              </p>
            </div>
            <div className="rounded-xl border border-accent/30 bg-accent/[0.05] p-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted">Total</p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-ink">
                S/ {detail.total}
              </p>
            </div>
          </div>

          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
              Productos
            </p>
            <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
              {detail.items.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start justify-between gap-3 px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="break-words font-medium text-ink">{item.description}</p>
                    <p className="mt-0.5 text-muted">
                      {formatQty(item.quantity)} {item.unit} × S/ {item.unitPrice}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono font-semibold tabular-nums text-ink">
                    S/ {item.lineTotal}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}

function VentasTab({ canEmit }: { canEmit: boolean }): React.JSX.Element {
  const queryClient = useQueryClient();
  const userSettings = useAuthStore((state) => state.user?.settings);
  const [period, setPeriod] = useState<'dia' | 'semana' | 'mes'>('dia');
  const [anchor, setAnchor] = useState(limaToday());
  const [productId, setProductId] = useState('');
  const [statusFilter, setStatusFilter] = useState<'todos' | 'sin_comprobante' | 'con_comprobante'>(
    'todos',
  );
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [detailId, setDetailId] = useState<number | null>(null);
  const [facturaSale, setFacturaSale] = useState<BillingSaleRow | null>(null);
  const [facturaSelection, setFacturaSelection] = useState<BillingSelection>(() =>
    defaultBillingSelection('FACTURA'),
  );
  const [facturaError, setFacturaError] = useState<string | null>(null);

  const range = periodRange(period, anchor);
  const pageSize = 20;

  useEffect(() => {
    setSelected(new Set());
  }, [period, anchor, productId, statusFilter, search, page]);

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
        pageSize: String(pageSize),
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
    mutationFn: async (checkIds: number[]) => {
      if (checkIds.length === 0) throw new Error('Selecciona al menos una venta.');
      return api<EmitBillingResponse>('/comprobantes/emitir', {
        method: 'POST',
        idem: newIdempotencyKey(),
        body: {
          entries: checkIds.map((checkId) => ({ checkId, documentType: 'BOLETA' })),
        },
      });
    },
    onSuccess: (result, checkIds) => {
      const count = result.documents.length;
      toast.success(
        count === 1
          ? 'Boleta en cola de envío a SUNAT'
          : `${count} boletas en cola de envío a SUNAT`,
      );
      setSelected((current) => {
        const next = new Set(current);
        for (const id of checkIds) next.delete(id);
        return next;
      });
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
      toast.success(`Factura ${result.documents[0]?.fullNumber ?? ''} en cola de envío a SUNAT`);
      setFacturaSale(null);
      setFacturaError(null);
      setSelected(new Set());
      void queryClient.invalidateQueries({ queryKey: ['comprobantes'] });
    },
    onError: (error) => setFacturaError(errorMessage(error)),
  });

  const rows = ventasQuery.data?.items ?? [];
  const total = ventasQuery.data?.total ?? 0;
  const selectableRows = rows.filter((row) => !row.billingDocument);
  const allSelected =
    selectableRows.length > 0 && selectableRows.every((row) => selected.has(row.checkId));
  const selectedTotal = rows
    .filter((row) => selected.has(row.checkId))
    .reduce((sum, row) => sum + Number(row.billingTotal), 0)
    .toFixed(2);

  const toggle = (checkId: number): void => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(checkId)) next.delete(checkId);
      else next.add(checkId);
      return next;
    });
  };

  const toggleAll = (): void => {
    if (allSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(selectableRows.map((row) => row.checkId)));
    }
  };

  const toggleExpanded = (checkId: number): void => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(checkId)) next.delete(checkId);
      else next.add(checkId);
      return next;
    });
  };

  const openFactura = (row: BillingSaleRow): void => {
    const base = defaultBillingSelection('FACTURA');
    if (row.customer && row.customer.documentType === 'RUC') {
      setFacturaSelection({
        ...base,
        mode: 'existing',
        customerId: String(row.customer.id),
        docType: 'RUC',
      });
    } else {
      setFacturaSelection(base);
    }
    setFacturaError(null);
    setFacturaSale(row);
  };

  const printSaleTicket = (row: BillingSaleRow): void => {
    try {
      printInternalTicket(saleTicketData(row), userSettings ?? {});
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const resetFilters = (): void => {
    setPeriod('mes');
    setStatusFilter('todos');
    setProductId('');
    setSearch('');
    setPage(1);
  };

  return (
    <div className={cn('space-y-4', selected.size > 0 && 'pb-24')}>
      <Card className="p-3.5 sm:p-4">
        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 max-[359px]:grid-cols-1 sm:grid-cols-2 lg:grid-cols-[auto_190px_minmax(0,1fr)_minmax(190px,250px)] lg:items-end">
          <Field label="Periodo">
            <div
              role="group"
              aria-label="Periodo"
              className="grid h-11 grid-cols-[repeat(3,auto)] items-center rounded-[10px] border border-line bg-canvas p-0.5 max-[359px]:w-full max-[359px]:grid-cols-3 sm:h-10 lg:w-48 lg:grid-cols-3"
            >
              {(
                [
                  ['dia', 'Día'],
                  ['semana', 'Semana'],
                  ['mes', 'Mes'],
                ] as const
              ).map(([value, label]) => {
                const active = period === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setPeriod(value);
                      setPage(1);
                    }}
                    className={cn(
                      'h-10 rounded-lg px-2 text-xs transition-colors sm:h-8',
                      active
                        ? 'bg-accent/15 font-semibold text-accent'
                        : 'font-medium text-muted hover:text-ink',
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label="Fecha de referencia" htmlFor="bill-anchor" className="min-w-0">
            <DatePicker
              id="bill-anchor"
              value={anchor}
              onChange={(event) => {
                setAnchor(event.target.value || limaToday());
                setPage(1);
              }}
            />
          </Field>
          <Field label="Buscar" htmlFor="bill-search" className="col-span-2 max-[359px]:col-span-1 sm:col-span-1">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
              <Input
                id="bill-search"
                value={search}
                placeholder="Mesa, cliente o DNI/RUC"
                className="pl-9"
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
              />
            </div>
          </Field>
          <Field label="Producto (opcional)" className="col-span-2 max-[359px]:col-span-1 sm:col-span-1">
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
          </Field>
        </div>

        <div className="mt-3 flex flex-col gap-2 border-t border-line pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            role="group"
            aria-label="Estado del comprobante"
            className="scrollbar-none -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 sm:mx-0 sm:flex-wrap sm:px-0 sm:pb-0"
          >
            {(
              [
                ['todos', 'Todas'],
                ['sin_comprobante', 'Por emitir'],
                ['con_comprobante', 'Emitidas'],
              ] as const
            ).map(([value, label]) => {
              const active = statusFilter === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setStatusFilter(value);
                    setPage(1);
                  }}
                  className={cn(
                    'inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-xs font-medium transition-colors',
                    active
                      ? 'border-transparent bg-accent text-accent-ink'
                      : 'border-line bg-surface text-muted hover:border-accent/40 hover:text-ink',
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-muted">
            {rangeLabel(range.from, range.to)} · por fecha de cobro
          </p>
        </div>
      </Card>

      {ventasQuery.isLoading ? <LoadingBlock label="Cargando ventas…" /> : null}
      {ventasQuery.isError ? (
        <ErrorState
          message={errorMessage(ventasQuery.error)}
          onRetry={() => void ventasQuery.refetch()}
        />
      ) : null}
      {ventasQuery.data && rows.length === 0 ? (
        <EmptyState
          title="Sin ventas cobradas en el periodo"
          description="Cambia el periodo, el estado o los filtros para encontrar las ventas cobradas."
          action={
            <Button variant="secondary" size="sm" onClick={resetFilters}>
              Ver el mes completo
            </Button>
          }
        />
      ) : null}

      {rows.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted">
              <span className="font-medium text-ink">{total}</span>{' '}
              {total === 1 ? 'venta' : 'ventas'} en el filtro
            </p>
            {canEmit && selectableRows.length > 0 ? (
              <Button variant="secondary" size="sm" onClick={toggleAll}>
                {allSelected
                  ? 'Quitar selección'
                  : `Seleccionar página (${selectableRows.length})`}
              </Button>
            ) : null}
          </div>

          <Card className="overflow-hidden p-0">
            <ul className="divide-y divide-line">
              {rows.map((row) => {
                const doc = row.billingDocument;
                const canSelect = canEmit && !doc;
                const selectedRow = selected.has(row.checkId);
                const expandedRow = expanded.has(row.checkId);
                const unitCount = row.items.reduce((sum, item) => sum + Number(item.quantity), 0);
                const rowPending = emitBoletas.isPending && emitBoletas.variables?.includes(row.checkId);
                return (
                  <li
                    key={row.checkId}
                    className={cn(
                      'flex items-start gap-3 px-4 py-4 transition-colors sm:px-5',
                      selectedRow ? 'bg-accent/[0.04]' : 'hover:bg-panel/30',
                    )}
                  >
                    {canEmit ? (
                      canSelect || selectedRow ? (
                        <label className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center">
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-[var(--color-accent)]"
                            aria-label={`Seleccionar venta #${row.checkId}`}
                            disabled={!canSelect}
                            checked={selectedRow}
                            onChange={() => toggle(row.checkId)}
                          />
                        </label>
                      ) : (
                        <span className="w-6 shrink-0" aria-hidden="true" />
                      )
                    ) : null}

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                        <div className="min-w-0">
                          <h3 className="break-words text-[15px] font-semibold leading-snug text-ink">
                            {saleTitle(row)}
                          </h3>
                          <p
                            className="mt-1 text-xs text-muted"
                            title={`Venta: ${formatDateTime(row.saleDate ?? row.collectedAt)} · Cobro: ${formatDateTime(row.collectedAt)}`}
                          >
                            Venta #{row.checkId} · Cobro {formatDateTime(row.collectedAt)}
                          </p>
                          {row.customer ? (
                            <p
                              className="mt-0.5 min-w-0 break-words text-xs text-muted"
                              title={`${row.customer.name} (${row.customer.documentType} ${row.customer.documentNumber})`}
                            >
                              {row.customer.name} · {row.customer.documentType}{' '}
                              {row.customer.documentNumber}
                            </p>
                          ) : null}
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="font-mono text-base font-semibold tabular-nums text-ink">
                            S/ {row.billingTotal}
                          </p>
                          {row.total !== row.billingTotal ? (
                            <p className="mt-0.5 text-[11px] text-muted">
                              Cobrado S/ {row.total}
                            </p>
                          ) : null}
                        </div>
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <button
                            type="button"
                            aria-expanded={expandedRow}
                            onClick={() => toggleExpanded(row.checkId)}
                            className="-ml-1.5 inline-flex min-h-8 items-center gap-1 rounded-lg px-1.5 text-xs font-medium text-muted transition-colors hover:bg-panel hover:text-ink"
                          >
                            <span>
                              {row.items.length} producto{row.items.length === 1 ? '' : 's'} ·{' '}
                              {formatQty(unitCount)} uds
                            </span>
                            <ChevronDown
                              className={cn(
                                'h-3.5 w-3.5 transition-transform',
                                expandedRow && 'rotate-180',
                              )}
                              aria-hidden="true"
                            />
                          </button>
                          {expandedRow ? (
                            <ul className="mt-1.5 max-w-xl space-y-1 text-[11px] text-muted">
                              {row.items.map((item) => (
                                <li
                                  key={item.id}
                                  className="flex items-baseline justify-between gap-3"
                                >
                                  <span className="min-w-0 break-words">
                                    {formatQty(item.quantity)} × {item.productName}
                                    {item.presentationName ? ` (${item.presentationName})` : ''}
                                  </span>
                                  <span className="shrink-0 font-mono tabular-nums">
                                    S/ {item.lineTotal}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {doc ? (
                            <>
                              <Badge tone={statusTone(doc.status)}>
                                {DOC_LABEL[doc.documentType]} {doc.fullNumber}
                              </Badge>
                              <span className="text-[11px] font-medium text-muted">
                                {STATUS_LABEL[doc.status]}
                              </span>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => setDetailId(doc.id)}
                              >
                                Ver detalle
                              </Button>
                            </>
                          ) : (
                            <PendingTicketChip />
                          )}
                          {canSelect ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={rowPending}
                              disabled={emitBoletas.isPending}
                              onClick={() => emitBoletas.mutate([row.checkId])}
                            >
                              <Send className="h-3.5 w-3.5" aria-hidden="true" />
                              Emitir boleta
                            </Button>
                          ) : null}
                          <MoreMenu label="Más">
                            {canSelect ? (
                              <MenuItem onClick={() => openFactura(row)}>
                                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                                Emitir factura
                              </MenuItem>
                            ) : null}
                            <MenuItem onClick={() => printSaleTicket(row)}>
                              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                              Imprimir ticket interno
                            </MenuItem>
                          </MoreMenu>
                        </div>
                      </div>
                      {doc?.errorMessage ? (
                        <p
                          className="mt-2 line-clamp-2 text-[11px] text-red-300"
                          title={doc.errorMessage}
                        >
                          {doc.errorMessage}
                        </p>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Pagination
            total={total}
            page={page}
            pageSize={pageSize}
            onPage={setPage}
            noun={total === 1 ? 'venta' : 'ventas'}
          />
        </div>
      ) : null}

      {selected.size > 0 ? (
        <div
          role="region"
          aria-label="Acciones de ventas seleccionadas"
          className="fixed inset-x-3 bottom-3 z-40 mx-auto flex max-w-xl flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface p-3 shadow-2xl sm:flex-nowrap sm:gap-3"
        >
          <div className="min-w-0 pl-1">
            <p className="text-sm font-semibold text-ink">
              {selected.size} {selected.size === 1 ? 'venta seleccionada' : 'ventas seleccionadas'}
            </p>
            <p className="text-[11px] text-muted">Total S/ {selectedTotal}</p>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={emitBoletas.isPending}
              onClick={() => setSelected(new Set())}
            >
              Limpiar
            </Button>
            <Button
              size="sm"
              loading={emitBoletas.isPending}
              onClick={() => emitBoletas.mutate(Array.from(selected))}
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              Emitir boletas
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
        description="La factura incluye todos los ítems de la venta. Ingresa un cliente con RUC."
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
            <Button loading={emitFactura.isPending} onClick={() => emitFactura.mutate()}>
              Emitir factura
            </Button>
          </>
        }
      >
        {facturaSale ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-line bg-canvas/50 px-3 py-2 text-xs text-muted">
              <p className="font-semibold text-ink">
                Total S/ {facturaSale.billingTotal} · {saleTitle(facturaSale)}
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

      <ComprobanteDetailDialog documentId={detailId} onClose={() => setDetailId(null)} />
    </div>
  );
}

function DocumentosTab({ canEmit }: { canEmit: boolean }): React.JSX.Element {
  const queryClient = useQueryClient();
  const userSettings = useAuthStore((state) => state.user?.settings);
  const today = limaToday();
  const [from, setFrom] = useState(addDays(today, -30));
  const [to, setTo] = useState(today);
  const [status, setStatus] = useState<'' | BillingDocumentStatus>('');
  const [documentType, setDocumentType] = useState<'' | BillingDocumentType>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [detailId, setDetailId] = useState<number | null>(null);
  const pageSize = 20;

  const docsQuery = useQuery({
    queryKey: ['comprobantes', 'docs', from, to, status, documentType, search, page],
    queryFn: () => {
      const params = new URLSearchParams({ from, to, page: String(page), pageSize: String(pageSize) });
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

  const printDocumentTicket = async (doc: BillingDocumentSummary): Promise<void> => {
    try {
      const detail = await api<BillingDocumentResponse>(`/comprobantes/${doc.id}`);
      printInternalTicket(documentTicketData(detail), userSettings ?? {});
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const docs = docsQuery.data?.items ?? [];
  const total = docsQuery.data?.total ?? 0;

  return (
    <div className="space-y-4">
      <Card className="p-3.5 sm:p-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(240px,1.1fr)_minmax(0,1fr)_170px_170px] xl:items-end">
          <Field label="Rango de fechas" className="col-span-2 xl:col-span-1">
            <DateRangePicker
              from={from}
              to={to}
              className="sm:w-full"
              onChange={(next) => {
                setFrom(next.from);
                setTo(next.to);
                setPage(1);
              }}
            />
          </Field>
          <Field label="Buscar" htmlFor="docs-search" className="col-span-2 xl:col-span-1">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
              <Input
                id="docs-search"
                value={search}
                placeholder="Cliente, documento o serie"
                className="pl-9"
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
              />
            </div>
          </Field>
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
      </Card>

      {docsQuery.isLoading ? <LoadingBlock label="Cargando comprobantes…" /> : null}
      {docsQuery.isError ? (
        <ErrorState
          message={errorMessage(docsQuery.error)}
          onRetry={() => void docsQuery.refetch()}
        />
      ) : null}
      {docsQuery.data && docs.length === 0 ? (
        <EmptyState
          title="Sin comprobantes en el rango"
          description="Emite boletas o facturas desde Ventas para SUNAT o desde el cobro de una venta."
        />
      ) : null}

      {docs.length > 0 ? (
        <div className="space-y-3">
          <Card className="overflow-hidden p-0">
            <ul className="divide-y divide-line">
              {docs.map((doc) => (
                <li key={doc.id} className="flex flex-wrap items-start gap-3 px-4 py-4 sm:px-5">
                  <span
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-canvas text-accent"
                    aria-hidden="true"
                  >
                    <FileText className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                      <div className="min-w-0">
                        <h3 className="break-words text-[15px] font-semibold leading-snug text-ink">
                          {DOC_LABEL[doc.documentType]} {doc.fullNumber}
                        </h3>
                        <p className="mt-1 text-xs text-muted">
                          {formatDateTime(doc.createdAt)}
                        </p>
                      </div>
                      <p className="shrink-0 font-mono text-base font-semibold tabular-nums text-ink">
                        S/ {doc.total}
                      </p>
                    </div>
                    <div className="mt-2 flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Badge tone={statusTone(doc.status)}>
                          {STATUS_LABEL[doc.status]}
                        </Badge>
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
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {doc.status === 'ACEPTADO' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void openPdf(doc)}
                          >
                            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                            Abrir PDF
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setDetailId(doc.id)}
                        >
                          Ver detalle
                        </Button>
                        <MoreMenu label="Más">
                          <MenuItem onClick={() => void printDocumentTicket(doc)}>
                            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                            Imprimir ticket interno
                          </MenuItem>
                          <MenuItem onClick={() => void downloadXml(doc)}>
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            Descargar XML
                          </MenuItem>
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
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          <Pagination
            total={total}
            page={page}
            pageSize={pageSize}
            onPage={setPage}
            noun={total === 1 ? 'comprobante' : 'comprobantes'}
          />
        </div>
      ) : null}

      <ComprobanteDetailDialog documentId={detailId} onClose={() => setDetailId(null)} />
    </div>
  );
}

export function ComprobantesPage(): React.JSX.Element {
  const { can } = usePermissions();
  const canView = can(PERMISSIONS.facturacion.ver);
  const canEmit = can(PERMISSIONS.facturacion.emitir);
  const [tab, setTab] = useState<'ventas' | 'docs'>('ventas');

  if (!canView) {
    return <ErrorState message="No tienes permiso para ver comprobantes electrónicos." />;
  }

  return (
    <div>
      <PageHeader
        title="Comprobantes"
        subtitle="Ventas cobradas para SUNAT y comprobantes electrónicos del local."
      />
      <div
        role="tablist"
        aria-label="Comprobantes"
        className="scrollbar-none mb-4 flex gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'ventas'}
          onClick={() => setTab('ventas')}
          className={cn(
            'inline-flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 py-2 text-sm transition-colors sm:min-h-0',
            tab === 'ventas'
              ? 'border-transparent bg-accent font-medium text-accent-ink'
              : 'border-line bg-surface text-muted hover:bg-panel hover:text-ink',
          )}
        >
          Ventas para SUNAT
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'docs'}
          onClick={() => setTab('docs')}
          className={cn(
            'inline-flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 py-2 text-sm transition-colors sm:min-h-0',
            tab === 'docs'
              ? 'border-transparent bg-accent font-medium text-accent-ink'
              : 'border-line bg-surface text-muted hover:bg-panel hover:text-ink',
          )}
        >
          <FileText className="h-4 w-4" aria-hidden="true" />
          Comprobantes
        </button>
      </div>
      {tab === 'ventas' ? <VentasTab canEmit={canEmit} /> : <DocumentosTab canEmit={canEmit} />}
    </div>
  );
}
