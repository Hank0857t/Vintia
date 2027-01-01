import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  Banknote,
  Copy,
  Info,
  LayoutGrid,
  Minus,
  PackagePlus,
  Percent,
  Plus,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Search,
  ShoppingCart,
  SplitSquareHorizontal,
  Trash2,
  Users,
  UtensilsCrossed,
  Wallet,
  XCircle,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  PERMISSIONS,
  allocateGroupDiscount,
  groupOrderItemsForConsumption,
  type DocumentType,
  type PaymentMethod,
} from '@vintia/shared';
import {
  BillingFields,
  billingSelectionPayload,
  defaultBillingSelection,
  type BillingSelection,
} from '../components/BillingFields';
import { Combobox } from '../components/Combobox';
import { DatePicker } from '../components/DatePicker';
import { OrderActions } from '../components/OrderActions';
import {
  ProductOptionsDialog,
  type AdminOptionSelection,
} from '../components/ProductOptionsDialog';
import { MoreMenu, MenuItem } from '../components/Disclosure';
import { RouteHelpButton } from '../components/RouteHelpButton';
import { SplitFiadoDialog } from '../components/SplitFiadoDialog';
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
  QuantityInput,
  Select,
  Textarea,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { useAuthStore } from '../lib/auth-store';
import { cn } from '../lib/cn';
import { formatDateTime, formatQty, formatQtyExact, formatTime, roundQty } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import { normalizeSearch } from '../lib/search';
import { printInternalTicket, type TicketLine } from '../lib/ticket';
import { useDebouncedValue } from '../lib/use-debounced-value';
import type {
  CheckResponse,
  CustomerListResponse,
  OrderItemResponse,
  ProductListResponse,
  ProductResponse,
  SelectedOptionResponse,
  SessionResponse,
  TableQrImageResponse,
  TableQrResponse,
  TableResponse,
} from '../lib/types';
import { ORDER_STATUS_LABEL, ORDER_STATUS_TONE } from './OrdersPage';

const PAYMENT_METHODS: Array<{ value: PaymentMethod; label: string }> = [
  { value: 'EFECTIVO', label: 'Efectivo' },
  { value: 'TARJETA', label: 'Tarjeta' },
  { value: 'YAPE_PLIN', label: 'Yape / Plin' },
  { value: 'OTRO', label: 'Otro' },
];

const PAYMENT_LABEL: Record<string, string> = {
  EFECTIVO: 'Efectivo',
  TARJETA: 'Tarjeta',
  YAPE_PLIN: 'Yape / Plin',
  OTRO: 'Otro',
};

const CHECK_STATUS_LABEL: Record<CheckResponse['status'], string> = {
  ABIERTA: 'Abierta',
  PAGADA: 'Pagada',
  ANULADA: 'Anulada',
};

const DEBT_STATUS_LABEL: Record<
  'PENDIENTE' | 'PARCIAL' | 'PAGADA' | 'ANULADA',
  string
> = {
  PENDIENTE: 'pendiente',
  PARCIAL: 'parcial',
  PAGADA: 'pagada',
  ANULADA: 'anulada',
};

function checkTone(status: CheckResponse['status']): 'success' | 'info' | 'neutral' {
  if (status === 'PAGADA') return 'success';
  if (status === 'ABIERTA') return 'info';
  return 'neutral';
}

function checkLabel(check: CheckResponse): string {
  return check.label ?? `Cuenta N.° ${check.id}`;
}

/** Agrupa los ítems de la cuenta para que el ticket muestre el consumo acumulado. */
function ticketLinesForCheck(items: OrderItemResponse[]): TicketLine[] {
  return groupOrderItemsForConsumption(items).map((line) => ({
    name: line.label,
    quantity: line.quantity,
    unitPrice: line.unitPrice ?? undefined,
    discountAmount: line.discountTotal !== '0.00' ? line.discountTotal : undefined,
    lineTotal: line.lineTotal,
    notes: [line.optionsLabel, line.notes].filter(Boolean).join(' · ') || undefined,
  }));
}

interface SessionOrderGroup {
  key: string;
  first: OrderItemResponse;
  items: OrderItemResponse[];
  quantity: number;
  lineTotal: string;
  discountAmount: string;
  accountDiscountAmount: string;
}

interface DiscountLineRow {
  key: string;
  orderItemIds: number[];
  targets: Array<{ orderItemId: number; quantity: number; unitPrice: string }>;
  label: string;
  quantity: number;
  unitPrice: string;
  type: '' | 'PERCENT' | 'FIXED';
  value: string;
  discountQuantity: string;
}

function centsOf(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : 0;
}

/**
 * Agrupa comandas visualmente cuando comparten cuenta, estado, producto,
 * presentación, opciones, canal, nota, precio y origen. Las acciones del grupo
 * se aplican a cada comanda original para no alterar su ciclo de vida.
 */
function groupSessionOrderItems(items: OrderItemResponse[]): SessionOrderGroup[] {
  const groups = new Map<
    string,
    {
      first: OrderItemResponse;
      items: OrderItemResponse[];
      quantity: number;
      lineTotalCents: number;
      discountCents: number;
      accountDiscountCents: number;
    }
  >();
  for (const item of items) {
    const notes = item.notes?.trim() ?? '';
    const optionIds = item.selectedOptions
      .map((option) => option.optionId)
      .sort((a, b) => a - b);
    const key = [
      item.checkId,
      item.status,
      item.product.id,
      item.presentationId ?? 0,
      item.saleChannel,
      optionIds.join(','),
      notes,
      item.unitPrice,
      item.cancelReason?.trim() ?? '',
      item.createdByGuestId ?? 0,
    ].join('|');
    const existing = groups.get(key);
    if (existing) {
      existing.items.push(item);
      existing.quantity = roundQty(existing.quantity + item.quantity);
      existing.lineTotalCents += centsOf(item.lineTotal);
      existing.discountCents += centsOf(item.discountAmount);
      existing.accountDiscountCents += centsOf(item.accountDiscountAmount);
      continue;
    }
    groups.set(key, {
      first: item,
      items: [item],
      quantity: item.quantity,
      lineTotalCents: centsOf(item.lineTotal),
      discountCents: centsOf(item.discountAmount),
      accountDiscountCents: centsOf(item.accountDiscountAmount),
    });
  }
  return Array.from(groups.values()).map((group) => ({
    key: `${group.first.checkId}:${group.first.status}:${group.first.product.id}:${group.first.id}`,
    first: group.first,
    items: group.items,
    quantity: group.quantity,
    lineTotal: (group.lineTotalCents / 100).toFixed(2),
    discountAmount: (group.discountCents / 100).toFixed(2),
    accountDiscountAmount: (group.accountDiscountCents / 100).toFixed(2),
  }));
}

function tableStatusBadge(table: TableResponse): {
  label: string;
  tone: 'success' | 'accent' | 'info' | 'neutral';
} {
  if (!table.isActive || table.status === 'INACTIVA') return { label: 'Inactiva', tone: 'neutral' };
  if (table.status === 'POR_COBRAR') return { label: 'Por cobrar', tone: 'info' };
  if (table.status === 'OCUPADA' || table.activeSession) return { label: 'Abierta', tone: 'accent' };
  return { label: 'Disponible', tone: 'success' };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function printQrCard(options: {
  brandName: string;
  logoUrl: string | null;
  primaryColor: string;
  tableNumber: string;
  tableDetail: string;
  svg: string;
}): void {
  const color = /^#[0-9a-fA-F]{6}$/.test(options.primaryColor)
    ? options.primaryColor
    : '#f59e0b';
  const win = window.open('', '_blank', 'width=720,height=900');
  if (!win) {
    throw new Error('Habilita las ventanas emergentes para imprimir la tarjeta.');
  }
  const logo = options.logoUrl
    ? `<img class="logo" src="${escapeHtml(new URL(options.logoUrl, window.location.origin).href)}" alt="">`
    : `<div class="logo fallback" style="background:${color}">${escapeHtml(options.brandName.slice(0, 1).toUpperCase() || 'L')}</div>`;
  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>QR Mesa ${escapeHtml(options.tableNumber)}</title>
<style>
  @page { size: A6 portrait; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #f5f5f4; font-family: "Segoe UI", system-ui, sans-serif; color: #1c1917; display: flex; min-height: 100vh; align-items: center; justify-content: center; }
  .card { width: 100mm; height: 148mm; background: #fff; border-radius: 6mm; overflow: hidden; display: flex; flex-direction: column; align-items: center; text-align: center; box-shadow: 0 20px 60px rgba(0,0,0,.18); }
  .band { width: 100%; height: 7mm; background: ${color}; }
  .inner { flex: 1; width: 100%; padding: 9mm 9mm 8mm; display: flex; flex-direction: column; align-items: center; }
  .logo { width: 17mm; height: 17mm; border-radius: 4mm; object-fit: cover; border: 1px solid #e7e5e4; }
  .fallback { display: flex; align-items: center; justify-content: center; font-size: 8mm; font-weight: 800; color: #111; }
  .brand { margin: 3mm 0 0; font-size: 4.2mm; letter-spacing: .16em; text-transform: uppercase; font-weight: 700; color: #57534e; }
  .table { margin: 4mm 0 0; font-size: 13mm; line-height: 1; font-weight: 800; letter-spacing: -.02em; }
  .detail { margin: 1.5mm 0 0; font-size: 3.4mm; color: #78716c; min-height: 4mm; }
  .qr { margin: 6mm 0 0; width: 62mm; height: 62mm; padding: 2mm; border: 0.4mm solid #e7e5e4; border-radius: 5mm; }
  .qr svg { width: 100%; height: 100%; display: block; }
  .hint { margin: 5mm 0 0; font-size: 3.6mm; line-height: 1.4; color: #44403c; max-width: 70mm; }
  .hint strong { color: #1c1917; }
  .foot { margin-top: auto; font-size: 2.8mm; letter-spacing: .12em; text-transform: uppercase; color: #a8a29e; }
  @media print { body { background: #fff; } .card { box-shadow: none; } }
</style>
</head>
<body>
  <div class="card">
    <div class="band"></div>
    <div class="inner">
      ${logo}
      <p class="brand">${escapeHtml(options.brandName)}</p>
      <h1 class="table">Mesa ${escapeHtml(options.tableNumber)}</h1>
      <p class="detail">${escapeHtml(options.tableDetail)}</p>
      <div class="qr">${options.svg}</div>
      <p class="hint">Escanea el QR con tu celular para ver la <strong>carta</strong> y hacer tu pedido desde la mesa.</p>
      <p class="foot">Carta digital</p>
    </div>
  </div>
  <script>window.addEventListener('load', function () { setTimeout(function () { window.print(); }, 150); });</script>
</body>
</html>`;
  win.document.open();
  win.document.write(html);
  win.document.close();
}

function StatCard({
  icon,
  label,
  value,
  hint,
  tone,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  hint?: string;
  tone: string;
}): React.JSX.Element {
  return (
    <div className="rounded-2xl border border-line bg-surface/90 p-3 sm:p-4">
      <div className="flex items-start justify-between gap-2 sm:gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-medium uppercase leading-tight tracking-wide text-muted sm:text-[11px]">
            {label}
          </p>
          <p className="font-mono mt-1 break-words text-base font-semibold leading-tight tracking-tight text-ink sm:text-2xl">
            {value}
          </p>
        </div>
        <span
          className={cn(
            'hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl sm:flex sm:h-9 sm:w-9',
            tone,
          )}
        >
          {icon}
        </span>
      </div>
      {hint ? (
        <p className="mt-1.5 truncate text-[10px] text-muted sm:text-[11px]" title={hint}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function TableDetailPage(): React.JSX.Element {
  const params = useParams<{ id: string }>();
  const tableId = Number(params.id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const userSettings = useAuthStore((state) => state.user?.settings);

  const [draftItems, setDraftItems] = useState<
    Array<{
      productId: number;
      presentationId: number | null;
      name: string;
      salePrice: string;
      localPrice: string;
      takeawayPrice: string;
      saleChannel: 'LOCAL' | 'PARA_LLEVAR';
      stock: number;
      quantity: number;
      notes: string;
      optionIds: number[];
      options: SelectedOptionResponse[];
    }>
  >([]);
  const [optionTarget, setOptionTarget] = useState<{
    product: ProductResponse;
    presentation: ProductResponse['presentations'][number] | null;
  } | null>(null);
  const [productSearch, setProductSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [orderCheckId, setOrderCheckId] = useState('');
  const [orderError, setOrderError] = useState<string | null>(null);

  const [qrOpen, setQrOpen] = useState(false);
  const [printingQr, setPrintingQr] = useState(false);

  const [openSessionOpen, setOpenSessionOpen] = useState(false);
  const [openAccountMode, setOpenAccountMode] = useState<'SHARED' | 'SPLIT'>('SHARED');

  const [payCheck, setPayCheck] = useState<CheckResponse | null>(null);
  const [payMethod, setPayMethod] = useState<PaymentMethod>('EFECTIVO');
  const [payAmount, setPayAmount] = useState('');
  const [payReference, setPayReference] = useState('');
  const [payCashReceived, setPayCashReceived] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  const [billingSelection, setBillingSelection] = useState<BillingSelection>(() =>
    defaultBillingSelection('TICKET'),
  );

  const [discountCheck, setDiscountCheck] = useState<CheckResponse | null>(null);
  const [discountCheckType, setDiscountCheckType] = useState<'' | 'PERCENT' | 'FIXED'>('');
  const [discountCheckValue, setDiscountCheckValue] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [discountLines, setDiscountLines] = useState<DiscountLineRow[]>([]);

  const [splitCheck, setSplitCheck] = useState<CheckResponse | null>(null);
  const [splitLabel, setSplitLabel] = useState('');
  const [splitQuantities, setSplitQuantities] = useState<Record<number, number>>({});

  const [moveFromCheck, setMoveFromCheck] = useState<CheckResponse | null>(null);
  const [moveTargetId, setMoveTargetId] = useState('');
  const [moveItemIds, setMoveItemIds] = useState<number[]>([]);
  const [moveQuantities, setMoveQuantities] = useState<Record<number, number>>({});
  const [moveError, setMoveError] = useState<string | null>(null);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeReason, setCloseReason] = useState('');

  const [fiadoCheck, setFiadoCheck] = useState<CheckResponse | null>(null);
  const [fiadoNewCustomer, setFiadoNewCustomer] = useState(false);
  const [fiadoCustomerId, setFiadoCustomerId] = useState('');
  const [fiadoDocType, setFiadoDocType] = useState<DocumentType>('DNI');
  const [fiadoDocNumber, setFiadoDocNumber] = useState('');
  const [fiadoNewName, setFiadoNewName] = useState('');
  const [fiadoNewPhone, setFiadoNewPhone] = useState('');
  const [fiadoDueDate, setFiadoDueDate] = useState('');
  const [fiadoNotes, setFiadoNotes] = useState('');
  const [fiadoError, setFiadoError] = useState<string | null>(null);
  const [splitFiadoCheck, setSplitFiadoCheck] = useState<CheckResponse | null>(null);

  const tableQuery = useQuery({
    queryKey: ['tables', tableId],
    queryFn: () => api<TableResponse>(`/mesas/${tableId}`),
    enabled: Number.isInteger(tableId) && tableId > 0,
  });
  const table = tableQuery.data ?? null;
  const sessionId = table?.activeSession?.id ?? null;

  const sessionQuery = useQuery({
    queryKey: ['session', sessionId],
    queryFn: () => api<SessionResponse>(`/sesiones/${sessionId}`),
    enabled: sessionId !== null,
    refetchInterval: 8_000,
  });
  const session = sessionQuery.data ?? null;

  const canRegisterOrder = can(PERMISSIONS.mesas.pedidos.registrar);
  const canFiado = can(PERMISSIONS.fiados.autorizar);
  const customersQuery = useQuery({
    queryKey: ['clientes', 'for-fiados'],
    queryFn: () => api<CustomerListResponse>('/clientes?page=1&pageSize=100&isActive=true'),
    enabled: canFiado && fiadoCheck !== null,
  });
  const customerOptions = (customersQuery.data?.items ?? []).map((customer) => ({
    value: String(customer.id),
    label: customer.name,
    description: `${customer.documentType} ${customer.documentNumber} · Deuda S/ ${customer.totalDebt}${customer.creditLimit ? ` · Límite S/ ${customer.creditLimit}` : ' · Sin límite'}`,
    keywords: `${customer.documentNumber} ${customer.phone ?? ''} ${customer.email ?? ''}`,
  }));
  const debouncedProductSearch = useDebouncedValue(productSearch, 250);
  const productsQuery = useQuery({
    queryKey: ['products', 'for-orders', debouncedProductSearch],
    queryFn: () => {
      const params = new URLSearchParams({ page: '1', pageSize: '100', isActive: 'true' });
      if (debouncedProductSearch.trim()) params.set('search', debouncedProductSearch.trim());
      return api<ProductListResponse>(`/productos?${params.toString()}`);
    },
    enabled: canRegisterOrder && session !== null,
  });
  const products = productsQuery.data?.items ?? [];

  const canViewQr = can(PERMISSIONS.mesas.qr.generar);
  const qrEnabled =
    canViewQr && Number.isInteger(tableId) && tableId > 0 && table?.isActive === true;
  const qrQuery = useQuery({
    queryKey: ['table-qr', tableId],
    queryFn: () => api<TableQrResponse>(`/mesas/${tableId}/qr`),
    enabled: qrEnabled,
  });
  const qrImageQuery = useQuery({
    queryKey: ['table-qr-image', tableId],
    queryFn: () => api<TableQrImageResponse>(`/mesas/${tableId}/qr/imagen`),
    enabled: qrEnabled,
  });

  const refreshAll = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['session'] });
    void queryClient.invalidateQueries({ queryKey: ['tables'] });
    void queryClient.invalidateQueries({ queryKey: ['orders'] });
    void queryClient.invalidateQueries({ queryKey: ['products'] });
    void queryClient.invalidateQueries({ queryKey: ['stock'] });
    void queryClient.invalidateQueries({ queryKey: ['cash'] });
  };

  const openSessionMutation = useMutation({
    mutationFn: () =>
      api<{ id: number }>(`/mesas/${tableId}/sesiones`, {
        method: 'POST',
        body: { accountMode: openAccountMode },
        idem: newIdempotencyKey(),
      }),
    onSuccess: () => {
      toast.success('Mesa abierta');
      setOpenSessionOpen(false);
      setOpenAccountMode('SHARED');
      refreshAll();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const addOrderMutation = useMutation({
    mutationFn: async () => {
      setOrderError(null);
      if (!session) throw new Error('La mesa no tiene una sesión abierta.');
      if (draftItems.length === 0) throw new Error('Agrega al menos un producto al pedido.');
      const sessionOpenChecks = session.checks.filter((check) => check.status === 'ABIERTA');
      const chosen = sessionOpenChecks.find((check) => String(check.id) === orderCheckId);
      const createNew = orderCheckId === 'new' || sessionOpenChecks.length === 0;
      const target = chosen ?? sessionOpenChecks[0];
      if (!createNew && !target) throw new Error('La sesión no tiene una cuenta abierta.');
      const items = draftItems.map((item) => ({
        productId: item.productId,
        ...(item.presentationId !== null ? { presentationId: item.presentationId } : {}),
        quantity: item.quantity,
        saleChannel: item.saleChannel,
        ...(item.optionIds.length > 0 ? { optionIds: item.optionIds } : {}),
        notes: item.notes.trim() || null,
      }));
      return api(`/sesiones/${session.id}/pedidos`, {
        method: 'POST',
        body: createNew ? { createNewCheck: true, items } : { checkId: target?.id, items },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Pedido registrado');
      setDraftItems([]);
      setOrderError(null);
      refreshAll();
    },
    onError: (error) => setOrderError(errorMessage(error)),
  });

  const payMutation = useMutation({
    mutationFn: async () => {
      setPayError(null);
      if (!payCheck) throw new Error('Cuenta no seleccionada.');
      const amount = Number(payAmount);
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('Ingresa un monto mayor a cero.');
      let cashReceived: number | undefined;
      if (payMethod === 'EFECTIVO' && payCashReceived.trim() !== '') {
        const received = Number(payCashReceived);
        if (!Number.isFinite(received) || received < amount) {
          throw new Error(
            `El efectivo recibido debe cubrir el monto a cobrar (S/ ${amount.toFixed(2)}).`,
          );
        }
        cashReceived = received;
      }
      const payingFull = amount >= Number(payCheck.remaining) - 0.0001;
      if (!payingFull && billingSelection.choice !== 'TICKET') {
        throw new Error('El comprobante se emite al completar el pago de la cuenta.');
      }
      const billing = payingFull ? billingSelectionPayload(billingSelection) : undefined;
      return api<CheckResponse>(`/cuentas/${payCheck.id}/cobrar`, {
        method: 'POST',
        body: {
          method: payMethod,
          amount,
          reference: payReference.trim() || null,
          ...(cashReceived !== undefined ? { cashReceived } : {}),
          ...(billing ? { billing } : {}),
        },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: (response) => {
      if (response.billing) {
        toast.success(
          response.billing.status === 'ACEPTADO'
            ? `Comprobante ${response.billing.fullNumber} aceptado`
            : `Comprobante ${response.billing.fullNumber}: ${response.billing.status}`,
        );
      } else {
        toast.success('Cobro registrado');
        if (userSettings?.autoPrintTicket !== false && session && payCheck) {
          try {
            const items = ticketLinesForCheck(
              session.orderItems.filter((item) => item.checkId === response.id),
            );
            printInternalTicket(
              {
                kindLabel: 'Mesa',
                reference: `${checkLabel(response)} · ${session.table.number}`,
                dateText: formatDateTime(response.closedAt ?? response.createdAt),
                items,
                total: response.total,
                payments: response.payments.map((payment) => ({
                  label: PAYMENT_LABEL[payment.method] ?? payment.method,
                  amount: payment.amount,
                  reference: payment.reference,
                })),
                customerName: response.customer?.name ?? null,
                debtText: response.customerDebt
                  ? `Saldo fiado S/ ${response.customerDebt.balance}`
                  : null,
                status: response.status === 'ANULADA' ? 'ANULADA' : 'PAGADA',
                footer: 'Comprobante interno',
              },
              userSettings ?? {},
            );
          } catch {
            // La impresion no bloquea el cobro.
          }
        }
      }
      setPayCheck(null);
      setPayAmount('');
      setPayReference('');
      setPayCashReceived('');
      setPayError(null);
      setBillingSelection(defaultBillingSelection('TICKET'));
      refreshAll();
      void queryClient.invalidateQueries({ queryKey: ['comprobantes'] });
      void queryClient.invalidateQueries({ queryKey: ['fiados'] });
      void queryClient.invalidateQueries({ queryKey: ['clientes'] });
    },
    onError: (error) => setPayError(errorMessage(error)),
  });

  const reprintCheckTicket = (check: CheckResponse): void => {
    if (!session) return;
    try {
      const items = ticketLinesForCheck(
        session.orderItems.filter((item) => item.checkId === check.id),
      );
      printInternalTicket(
        {
          kindLabel: 'Mesa',
          reference: `${checkLabel(check)} · ${session.table.number}`,
          dateText: formatDateTime(check.closedAt ?? check.createdAt),
          items,
          total: check.total,
          payments: check.payments.map((payment) => ({
            label: PAYMENT_LABEL[payment.method] ?? payment.method,
            amount: payment.amount,
            reference: payment.reference,
          })),
          customerName: check.customer?.name ?? null,
          debtText: check.customerDebt ? `Saldo fiado S/ ${check.customerDebt.balance}` : null,
          status: check.status === 'ANULADA' ? 'ANULADA' : 'PAGADA',
          footer: 'Reimpresion · Comprobante interno',
        },
        userSettings ?? {},
      );
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const printConsumptionTicket = (check: CheckResponse): void => {
    if (!session) return;
    try {
      const items = ticketLinesForCheck(
        session.orderItems.filter((item) => item.checkId === check.id),
      );
      if (items.length === 0) {
        toast.info('Esta cuenta aún no tiene consumo para imprimir.');
        return;
      }
      const pending = Number(check.remaining);
      printInternalTicket(
        {
          kindLabel: 'Consumo',
          reference: `Mesa ${session.table.number} · ${checkLabel(check)}`,
          dateText: formatDateTime(new Date()),
          items,
          total: check.total,
          payments: [],
          debtText: pending > 0 ? `Pendiente S/ ${check.remaining}` : 'Pagado',
          footer: 'Ticket de consumo · No es comprobante de pago',
        },
        userSettings ?? {},
      );
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const fiadoMutation = useMutation({
    mutationFn: async () => {
      setFiadoError(null);
      if (!fiadoCheck) throw new Error('Cuenta no seleccionada.');
      const dueDate = fiadoDueDate || null;
      const notes = fiadoNotes.trim() || null;
      let body:
        | {
            customerId: number;
            dueDate: string | null;
            notes: string | null;
          }
        | {
            newCustomer: {
              documentType: DocumentType;
              documentNumber: string;
              name: string;
              phone: string | null;
            };
            dueDate: string | null;
            notes: string | null;
          };
      if (fiadoNewCustomer) {
        const documentNumber = fiadoDocNumber.trim();
        const name = fiadoNewName.trim();
        if (documentNumber.length < 5) {
          throw new Error('Ingresa un numero de documento valido.');
        }
        if (name.length < 2) {
          throw new Error('El nombre del cliente es obligatorio.');
        }
        body = {
          newCustomer: {
            documentType: fiadoDocType,
            documentNumber,
            name,
            phone: fiadoNewPhone.trim() || null,
          },
          dueDate,
          notes,
        };
      } else {
        const customerId = Number(fiadoCustomerId);
        if (!Number.isInteger(customerId) || customerId <= 0) {
          throw new Error('Selecciona el cliente o registra uno nuevo.');
        }
        body = { customerId, dueDate, notes };
      }
      return api<CheckResponse>(`/cuentas/${fiadoCheck.id}/fiar`, {
        method: 'POST',
        body,
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Cuenta fiada');
      setFiadoCheck(null);
      setFiadoNewCustomer(false);
      setFiadoCustomerId('');
      setFiadoDocType('DNI');
      setFiadoDocNumber('');
      setFiadoNewName('');
      setFiadoNewPhone('');
      setFiadoDueDate('');
      setFiadoNotes('');
      setFiadoError(null);
      refreshAll();
      void queryClient.invalidateQueries({ queryKey: ['fiados'] });
      void queryClient.invalidateQueries({ queryKey: ['clientes'] });
    },
    onError: (error) => setFiadoError(errorMessage(error)),
  });

  const discountMutation = useMutation({
    mutationFn: async () => {
      setDiscountError(null);
      if (!discountCheck) throw new Error('Cuenta no seleccionada.');
      let checkDiscount: { type: 'PERCENT' | 'FIXED'; value: number } | null = null;
      if (discountCheckType !== '') {
        const value = Number(discountCheckValue);
        if (!Number.isFinite(value) || value < 0) {
          throw new Error('Ingresa un valor de descuento valido.');
        }
        if (discountCheckType === 'PERCENT' && value > 100) {
          throw new Error('El descuento por cuenta no puede superar 100%.');
        }
        checkDiscount = { type: discountCheckType, value };
      }
      const items: Array<{
        orderItemId: number;
        discount: { type: 'PERCENT' | 'FIXED'; value: number; quantity: number } | null;
      }> = [];
      for (const line of discountLines) {
        if (line.type === '') {
          for (const target of line.targets) {
            items.push({ orderItemId: target.orderItemId, discount: null });
          }
          continue;
        }
        const value = Number(line.value);
        const quantity = Number(line.discountQuantity);
        if (!Number.isFinite(value) || value < 0) {
          throw new Error(`Ingresa un descuento valido para ${line.label}.`);
        }
        if (line.type === 'PERCENT' && value > 100) {
          throw new Error(`El porcentaje de ${line.label} no puede superar 100%.`);
        }
        if (!Number.isFinite(quantity) || quantity <= 0 || quantity > line.quantity) {
          throw new Error(
            `La cantidad con descuento de ${line.label} debe ser mayor a 0 y no superar ${formatQtyExact(line.quantity)}.`,
          );
        }
        if (
          line.type === 'FIXED' &&
          value > Math.round(Number(line.unitPrice) * quantity * 100) / 100
        ) {
          throw new Error(
            `El descuento fijo de ${line.label} supera el importe de las unidades seleccionadas.`,
          );
        }
        items.push(
          ...allocateGroupDiscount(line.targets, {
            type: line.type,
            value,
            affectedQuantity: quantity,
          }),
        );
      }
      return api<CheckResponse>(`/cuentas/${discountCheck.id}/descuentos`, {
        method: 'POST',
        body: {
          checkDiscount,
          items,
          reason: discountReason.trim() || null,
        },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Descuentos aplicados');
      setDiscountCheck(null);
      setDiscountError(null);
      refreshAll();
    },
    onError: (error) => setDiscountError(errorMessage(error)),
  });

  const splitMutation = useMutation({
    mutationFn: async () => {
      if (!splitCheck) throw new Error('Cuenta no seleccionada.');
      const items = Object.entries(splitQuantities).map(([itemId, quantity]) => ({
        orderItemId: Number(itemId),
        quantity,
      }));
      return api<CheckResponse>(`/cuentas/${splitCheck.id}/dividir`, {
        method: 'POST',
        body: {
          label: splitLabel.trim() || null,
          ...(items.length > 0 ? { items } : {}),
        },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Cuenta dividida');
      setSplitCheck(null);
      setSplitLabel('');
      setSplitQuantities({});
      refreshAll();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const moveMutation = useMutation({
    mutationFn: async () => {
      setMoveError(null);
      if (!moveFromCheck) throw new Error('Cuenta de origen no seleccionada.');
      const numericTarget = Number(moveTargetId);
      if (!Number.isInteger(numericTarget) || numericTarget <= 0) {
        throw new Error('Selecciona la cuenta de destino.');
      }
      if (moveItemIds.length === 0) throw new Error('Selecciona al menos un ítem.');
      const items = moveItemIds.map((itemId) => {
        const item = session?.orderItems.find((candidate) => candidate.id === itemId);
        const max = item?.quantity ?? 1;
        const raw = moveQuantities[itemId] ?? max;
        const quantity = roundQty(Math.min(max, Math.max(0.001, raw)));
        return { orderItemId: itemId, quantity };
      });
      return api('/cuentas/mover-items', {
        method: 'POST',
        body: {
          fromCheckId: moveFromCheck.id,
          toCheckId: numericTarget,
          items,
        },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Ítems movidos');
      setMoveFromCheck(null);
      setMoveItemIds([]);
      setMoveQuantities({});
      setMoveTargetId('');
      refreshAll();
    },
    onError: (error) => setMoveError(errorMessage(error)),
  });

  const regenerateQrMutation = useMutation({
    mutationFn: () =>
      api<TableQrResponse>(`/mesas/${tableId}/qr/regenerar`, {
        method: 'POST',
        idem: newIdempotencyKey(),
      }),
    onSuccess: () => {
      toast.success('QR regenerado');
      void queryClient.invalidateQueries({ queryKey: ['table-qr', tableId] });
      void queryClient.invalidateQueries({ queryKey: ['table-qr-image', tableId] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const closeSessionMutation = useMutation({
    mutationFn: async () => {
      if (!session) throw new Error('La mesa no tiene una sesión abierta.');
      return api<SessionResponse>(`/sesiones/${session.id}/cerrar`, {
        method: 'POST',
        body: { reason: closeReason.trim() || null },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Mesa cerrada');
      setCloseOpen(false);
      setCloseReason('');
      void queryClient.invalidateQueries({ queryKey: ['tables'] });
      void queryClient.invalidateQueries({ queryKey: ['session'] });
      navigate('/mesas');
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const acceptRequestMutation = useMutation({
    mutationFn: async () => {
      if (!table?.openRequest) throw new Error('La mesa no tiene una solicitud pendiente.');
      return api<SessionResponse>(`/mesas/${table.id}/solicitudes/${table.openRequest.id}/aceptar`, {
        method: 'POST',
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Mesa abierta');
      refreshAll();
    },
    onError: (error) => {
      toast.error(errorMessage(error));
      refreshAll();
    },
  });

  const rejectRequestMutation = useMutation({
    mutationFn: async () => {
      if (!table?.openRequest) throw new Error('La mesa no tiene una solicitud pendiente.');
      return api(`/mesas/${table.id}/solicitudes/${table.openRequest.id}/rechazar`, {
        method: 'POST',
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Solicitud rechazada');
      refreshAll();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  useEffect(() => {
    setDraftItems([]);
    setOrderError(null);
  }, [sessionId]);

  if (!Number.isInteger(tableId) || tableId <= 0) {
    return <ErrorState message="La mesa indicada no es válida." />;
  }
  if (tableQuery.isLoading) return <LoadingBlock />;
  if (tableQuery.isError) {
    return (
      <ErrorState
        message={errorMessage(tableQuery.error)}
        onRetry={() => void tableQuery.refetch()}
      />
    );
  }
  if (!table) return <EmptyState title="Mesa no encontrada" />;

  const statusBadge = tableStatusBadge(table);
  const checks = session?.checks ?? [];
  const openChecks = checks.filter((check) => check.status === 'ABIERTA');
  const checksWithPayments = new Set(checks.filter((c) => c.payments.length > 0).map((c) => c.id));
  const orderItems = session?.orderItems ?? [];
  const activeOrders = orderItems.filter(
    (item) => item.status !== 'ENTREGADO' && item.status !== 'ANULADO',
  );
  const finishedOrders = orderItems.filter(
    (item) => item.status === 'ENTREGADO' || item.status === 'ANULADO',
  );
  const activeGroups = groupSessionOrderItems(activeOrders);
  const finishedGroups = groupSessionOrderItems(finishedOrders);
  const targetCheckId =
    openChecks.find((check) => String(check.id) === orderCheckId)?.id ?? openChecks[0]?.id ?? null;
  const orderCheckSelectValue =
    orderCheckId === 'new' || !targetCheckId ? 'new' : String(targetCheckId);
  const movableItems = moveFromCheck
    ? orderItems.filter(
        (item) => item.checkId === moveFromCheck.id && item.status !== 'ANULADO',
      )
    : [];
  const splitMovableItems = splitCheck
    ? orderItems.filter(
        (item) => item.checkId === splitCheck.id && item.status !== 'ANULADO',
      )
    : [];
  const moveTargets = checks.filter(
    (check) =>
      check.id !== moveFromCheck?.id &&
      check.status === 'ABIERTA' &&
      !checksWithPayments.has(check.id),
  );
  const blockingChecks = openChecks.filter((check) => Number(check.remaining) > 0);
  const sessionTotal = checks.reduce((sum, check) => sum + Number(check.total), 0);
  const sessionPaid = checks.reduce((sum, check) => sum + Number(check.paidAmount), 0);
  const sessionRemaining = checks.reduce((sum, check) => sum + Number(check.remaining), 0);
  const canClose = can(PERMISSIONS.mesas.sesiones.cerrar);
  const canOpenSession = can(PERMISSIONS.mesas.sesiones.abrir);
  const allMovableSelected =
    movableItems.length > 0 && moveItemIds.length === movableItems.length;

  const rawCategories = Array.from(
    new Set(products.map((product) => product.category.name)),
  ).sort((a, b) => a.localeCompare(b, 'es'));
  const categories =
    categoryFilter !== 'ALL' && !rawCategories.includes(categoryFilter)
      ? [categoryFilter, ...rawCategories]
      : rawCategories;
  const searchTerm = normalizeSearch(productSearch.trim());
  const filteredProducts = products.filter((product) => {
    if (categoryFilter !== 'ALL' && product.category.name !== categoryFilter) return false;
    if (searchTerm.length === 0) return true;
    return normalizeSearch(
      [
        product.name,
        product.sku ?? '',
        product.barcode ?? '',
        product.brand?.name ?? '',
        product.category.name,
      ].join(' '),
    ).includes(searchTerm);
  });
  const productVariants: Array<{
    key: string;
    product: ProductResponse;
    presentation: ProductResponse['presentations'][number] | null;
  }> = filteredProducts.flatMap((product) => [
    { key: `${product.id}:0`, product, presentation: null },
    ...product.presentations
      .filter((presentation) => presentation.isActive)
      .map((presentation) => ({
        key: `${product.id}:${presentation.id}`,
        product,
        presentation,
      })),
  ]);
  const draftCount = draftItems.reduce((sum, item) => sum + item.quantity, 0);
  const estimatedTotal = draftItems.reduce(
    (sum, item) => sum + Number(item.salePrice) * item.quantity,
    0,
  );

  const draftKey = (
    productId: number,
    presentationId: number | null,
    saleChannel: 'LOCAL' | 'PARA_LLEVAR' = 'LOCAL',
    optionIds: number[] = [],
  ): string =>
    `${productId}:${presentationId ?? 0}:${saleChannel}:${[...optionIds]
      .sort((a, b) => a - b)
      .join(',')}`;

  const addDraftVariant = (
    product: ProductResponse,
    presentation: ProductResponse['presentations'][number] | null,
    selection?: AdminOptionSelection,
  ): void => {
    const hasOptions = (product.optionGroups?.length ?? 0) > 0;
    if (hasOptions && !selection) {
      setOptionTarget({ product, presentation });
      return;
    }
    const baseStock = Number(product.stock.quantity);
    const factor = presentation ? Number(presentation.factor) : 1;
    const stock = presentation ? roundQty(baseStock / factor) : roundQty(baseStock);
    if (stock <= 0) return;
    const presentationId = presentation ? presentation.id : null;
    const optionIds = selection?.optionIds ?? [];
    const options = selection?.options ?? [];
    const key = draftKey(product.id, presentationId, 'LOCAL', optionIds);
    const delta = options.reduce((sum, option) => sum + Number(option.priceDelta), 0);
    const localPrice = (
      Number(presentation ? presentation.salePrice : product.salePrice) + delta
    ).toFixed(2);
    const takeawayPrice = (
      Number(presentation ? presentation.takeawayPrice : product.takeawayPrice) + delta
    ).toFixed(2);
    const name = presentation ? `${product.name} (${presentation.name})` : product.name;
    setDraftItems((current) => {
      const existing = current.find(
        (item) =>
          draftKey(item.productId, item.presentationId, item.saleChannel, item.optionIds) === key,
      );
      if (existing) {
        return current.map((item) =>
          draftKey(item.productId, item.presentationId, item.saleChannel, item.optionIds) === key
            ? { ...item, quantity: Math.min(stock, item.quantity + 1) }
            : item,
        );
      }
      return [
        ...current,
        {
          productId: product.id,
          presentationId,
          name,
          salePrice: localPrice,
          localPrice,
          takeawayPrice,
          saleChannel: 'LOCAL',
          stock,
          quantity: 1,
          notes: '',
          optionIds,
          options,
        },
      ];
    });
    setOrderError(null);
  };

  const setDraftQuantity = (key: string, quantity: number): void => {
    setDraftItems((current) =>
      current.map((item) =>
        draftKey(item.productId, item.presentationId, item.saleChannel, item.optionIds) === key
          ? {
              ...item,
              quantity: Math.max(0.001, Math.min(item.stock, roundQty(quantity))),
            }
          : item,
      ),
    );
  };

  const repeatOrderItem = async (item: OrderItemResponse): Promise<void> => {
    let product = products.find((candidate) => candidate.id === item.product.id);
    if (!product) {
      try {
        product = await api<ProductResponse>(`/productos/${item.product.id}`);
      } catch (error) {
        toast.error(errorMessage(error));
        return;
      }
    }
    if (!product.isActive) {
      toast.error('El producto ya no está disponible.');
      return;
    }
    const presentation =
      item.presentationId === null
        ? null
        : (product.presentations.find((candidate) => candidate.id === item.presentationId) ??
          null);
    if (item.presentationId !== null && (!presentation || !presentation.isActive)) {
      toast.error('La presentación de este producto ya no está disponible.');
      return;
    }
    const optionIds = item.selectedOptions.map((option) => option.optionId);
    const availableOptionIds = new Set(
      product.optionGroups.flatMap((group) => group.options.map((option) => option.id)),
    );
    if (optionIds.some((optionId) => !availableOptionIds.has(optionId))) {
      toast.error('Las opciones de este producto cambiaron; agrégalo desde la lista.');
      return;
    }
    const stock = roundQty(
      Number(product.stock.quantity) / (presentation ? Number(presentation.factor) : 1),
    );
    if (stock <= 0) {
      toast.error('No hay stock suficiente para repetir este producto.');
      return;
    }
    const saleChannel = item.saleChannel;
    const key = draftKey(product.id, item.presentationId, saleChannel, optionIds);
    const existing = draftItems.find(
      (draft) =>
        draftKey(draft.productId, draft.presentationId, draft.saleChannel, draft.optionIds) ===
        key,
    );
    if (existing && existing.quantity >= stock) {
      toast.error('Ya alcanzaste el stock disponible en el pedido actual.');
      return;
    }
    const delta = item.selectedOptions.reduce(
      (sum, option) => sum + Number(option.priceDelta),
      0,
    );
    const localPrice = (
      Number(presentation ? presentation.salePrice : product.salePrice) + delta
    ).toFixed(2);
    const takeawayPrice = (
      Number(presentation ? presentation.takeawayPrice : product.takeawayPrice) + delta
    ).toFixed(2);
    const salePrice = saleChannel === 'PARA_LLEVAR' ? takeawayPrice : localPrice;
    const name = presentation ? `${product.name} (${presentation.name})` : product.name;
    setDraftItems((current) => {
      const currentExisting = current.find(
        (draft) =>
          draftKey(draft.productId, draft.presentationId, draft.saleChannel, draft.optionIds) ===
          key,
      );
      if (currentExisting) {
        return current.map((draft) =>
          draft === currentExisting
            ? { ...draft, quantity: Math.min(stock, roundQty(draft.quantity + 1)) }
            : draft,
        );
      }
      return [
        ...current,
        {
          productId: product.id,
          presentationId: item.presentationId,
          name,
          salePrice,
          localPrice,
          takeawayPrice,
          saleChannel,
          stock,
          quantity: 1,
          notes: item.notes ?? '',
          optionIds,
          options: item.selectedOptions.map((option) => ({ ...option })),
        },
      ];
    });
    setOrderError(null);
    toast.success('Agregado al pedido actual');
  };

  const setDraftNotes = (key: string, notes: string): void => {
    setDraftItems((current) =>
      current.map((item) =>
        draftKey(item.productId, item.presentationId, item.saleChannel, item.optionIds) === key
          ? { ...item, notes }
          : item,
      ),
    );
  };

  const setDraftChannel = (key: string, saleChannel: 'LOCAL' | 'PARA_LLEVAR'): void => {
    setDraftItems((current) => {
      const source = current.find(
        (item) => draftKey(item.productId, item.presentationId, item.saleChannel, item.optionIds) === key,
      );
      if (!source || source.saleChannel === saleChannel) return current;
      const targetKey = draftKey(
        source.productId,
        source.presentationId,
        saleChannel,
        source.optionIds,
      );
      const existing = current.find(
        (item) =>
          item !== source &&
          draftKey(item.productId, item.presentationId, item.saleChannel, item.optionIds) === targetKey,
      );
      if (existing) {
        return current
          .filter((item) => item !== source)
          .map((item) =>
            item === existing
              ? { ...item, quantity: Math.min(item.stock, item.quantity + source.quantity) }
              : item,
          );
      }
      const salePrice =
        saleChannel === 'PARA_LLEVAR' ? source.takeawayPrice : source.localPrice;
      return current.map((item) =>
        item === source ? { ...item, saleChannel, salePrice } : item,
      );
    });
  };

  const removeDraftItem = (key: string): void => {
    setDraftItems((current) =>
      current.filter(
        (item) => draftKey(item.productId, item.presentationId, item.saleChannel, item.optionIds) !== key,
      ),
    );
  };

  const copyQrUrl = (): void => {
    const url = qrQuery.data?.qrUrl;
    if (!url) return;
    void navigator.clipboard
      .writeText(url)
      .then(() => toast.success('Enlace copiado'))
      .catch(() => toast.error('No se pudo copiar el enlace.'));
  };

  const printCurrentQr = (): void => {
    void (async () => {
      try {
        setPrintingQr(true);
        const image =
          qrImageQuery.data ?? (await api<TableQrImageResponse>(`/mesas/${tableId}/qr/imagen`));
        const settings = userSettings;
        printQrCard({
          brandName: settings?.brandName ?? 'Mi local',
          logoUrl: settings?.logoUrl ?? null,
          primaryColor: settings?.primaryColor ?? '#f59e0b',
          tableNumber: qrQuery.data?.number ?? table.number,
          tableDetail: [table.name, table.zone].filter(Boolean).join(' · '),
          svg: image.svg,
        });
      } catch (error) {
        toast.error(errorMessage(error));
      } finally {
        setPrintingQr(false);
      }
    })();
  };

  const openDiscount = (check: CheckResponse): void => {
    const active = orderItems.filter(
      (item) => item.checkId === check.id && item.status !== 'ANULADO',
    );
    const groups = new Map<string, OrderItemResponse[]>();
    for (const item of active) {
      const notes = item.notes?.trim() ?? '';
      const optionIds = item.selectedOptions
        .map((option) => option.optionId)
        .sort((a, b) => a - b);
      const key = [
        item.product.id,
        item.presentationId ?? 0,
        item.saleChannel,
        optionIds.join(','),
        notes,
        item.unitPrice,
        item.discountType ?? '',
      ].join('|');
      const group = groups.get(key);
      if (group) group.push(item);
      else groups.set(key, [item]);
    }
    setDiscountCheck(check);
    setDiscountCheckType(check.discountType ?? '');
    setDiscountCheckValue(check.discountValue ?? '');
    setDiscountReason(check.discountReason ?? '');
    setDiscountError(null);
    setDiscountLines(
      Array.from(groups.entries()).map(([key, group]) => {
        const first = group[0]!;
        const quantity = roundQty(group.reduce((sum, item) => sum + item.quantity, 0));
        const optionsLabel = first.selectedOptions
          .map((option) =>
            Number(option.priceDelta) > 0
              ? `${option.optionName} (+S/ ${option.priceDelta})`
              : option.optionName,
          )
          .join(' · ');
        const notes = first.notes?.trim();
        const label = [
          `${first.product.name}${first.presentationName ? ` (${first.presentationName})` : ''}`,
          optionsLabel,
          notes ? `Nota: ${notes}` : null,
        ]
          .filter(Boolean)
          .join(' · ');
        const discounted = group.filter((item) => item.discountType !== null);
        const type = discounted[0]?.discountType ?? '';
        const discountQuantity = roundQty(
          discounted.reduce(
            (sum, item) => sum + (Number(item.discountQuantity ?? item.quantity) || 0),
            0,
          ),
        );
        const value =
          type === 'FIXED'
            ? discounted
                .reduce((sum, item) => sum + (Number(item.discountValue) || 0), 0)
                .toFixed(2)
            : (discounted[0]?.discountValue ?? '');
        return {
          key,
          orderItemIds: group.map((item) => item.id),
          targets: group.map((item) => ({
            orderItemId: item.id,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
          })),
          label,
          quantity,
          unitPrice: first.unitPrice,
          type,
          value,
          discountQuantity: formatQtyExact(
            discounted.length > 0 ? discountQuantity : quantity,
          ),
        };
      }),
    );
  };

  const startPay = (check: CheckResponse): void => {
    setPayCheck(check);
    setPayMethod('EFECTIVO');
    setPayAmount(check.remaining);
    setPayReference('');
    setPayCashReceived('');
    setPayError(null);
    setBillingSelection(defaultBillingSelection('TICKET'));
  };

  const scrollToSection = (elementId: string): void => {
    document.getElementById(elementId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const focusOrderForm = (): void => {
    scrollToSection('registrar-pedido');
    window.setTimeout(() => {
      document.getElementById('order-product-search')?.focus({ preventScroll: true });
    }, 320);
  };

  const renderOrderCard = (group: SessionOrderGroup): React.JSX.Element => {
    const item = group.first;
    const itemCheck = checks.find((check) => check.id === item.checkId);
    const isFinished = item.status === 'ENTREGADO' || item.status === 'ANULADO';
    return (
      <article
        key={group.key}
        className={cn(
          'rounded-2xl border p-3.5 transition-colors sm:p-4',
          isFinished
            ? 'border-line/60 bg-surface/50'
            : 'border-line bg-surface hover:border-slate-600/70',
        )}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-panel text-sm font-bold text-accent">
              {formatQty(group.quantity)}×
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold text-ink">{item.product.name}{item.presentationName ? <span className="ml-1 text-xs font-normal text-muted">({item.presentationName})</span> : null}</p>
                {item.selectedOptions.length > 0 ? (
                  <p className="mt-0.5 text-[11px] leading-snug text-muted">
                    {item.selectedOptions
                      .map((option) =>
                        Number(option.priceDelta) > 0
                          ? `${option.optionName} (+S/ ${option.priceDelta})`
                          : option.optionName,
                      )
                      .join(' · ')}
                  </p>
                ) : null}
                {item.saleChannel === 'PARA_LLEVAR' ? (
                  <Badge tone="info">Para llevar</Badge>
                ) : null}
                <Badge tone={ORDER_STATUS_TONE[item.status]}>
                  {ORDER_STATUS_LABEL[item.status]}
                </Badge>
              </div>
              <p className="mt-1 text-xs text-muted">
                {formatTime(item.createdAt)} ·{' '}
                {itemCheck ? checkLabel(itemCheck) : `Cuenta N.° ${item.checkId}`}
                {group.items.length > 1 ? ` · ${group.items.length} comandas` : ''} ·{' '}
                <span className="font-semibold text-slate-300">S/ {group.lineTotal}</span>
                {Number(group.discountAmount) > 0 ? (
                  <span className="ml-2 rounded bg-panel px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                    Desc. producto -S/ {group.discountAmount}
                  </span>
                ) : null}
                {Number(group.accountDiscountAmount) > 0 ? (
                  <span className="ml-2 rounded bg-panel px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                    Desc. cuenta -S/ {group.accountDiscountAmount}
                  </span>
                ) : null}
                {item.createdByGuest ? (
                  <span className="ml-2 rounded bg-panel px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                    QR · {item.createdByGuest.alias}
                  </span>
                ) : null}
              </p>
              {item.notes ? (
                <p className="mt-1.5 rounded-lg bg-panel/70 px-2.5 py-1.5 text-xs text-slate-300">
                  {item.notes}
                </p>
              ) : null}
              {item.cancelReason ? (
                <p className="mt-1 text-xs text-rose-300">Motivo: {item.cancelReason}</p>
              ) : null}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-1.5 sm:justify-end">
            {canRegisterOrder ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-label={`Agregar una unidad más de ${item.product.name} al pedido actual`}
                title="Agregar 1 más al pedido actual"
                onClick={() => void repeatOrderItem(item)}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            ) : null}
            <OrderActions items={group.items} />
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link
            to="/mesas"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted transition-colors hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Volver a mesas
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-ink">
              Mesa {table.number}
            </h1>
            <Badge tone={statusBadge.tone}>{statusBadge.label}</Badge>
            {session ? (
              <span className="text-xs text-muted">Sesión N.° {session.id}</span>
            ) : null}
          </div>
          <p className="mt-1 text-sm text-muted">
            {[table.name, table.zone, table.capacity ? `${table.capacity} pers.` : null]
              .filter(Boolean)
              .join(' · ') || 'Detalle de la mesa'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canViewQr && table.isActive ? (
            <Button variant="secondary" aria-label="QR de la mesa" onClick={() => setQrOpen(true)}>
              <QrCode className="h-4 w-4" aria-hidden="true" />
              QR
            </Button>
          ) : null}
          {!session && table.isActive && canOpenSession ? (
            <Button
              onClick={() => {
                setOpenAccountMode('SHARED');
                setOpenSessionOpen(true);
              }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Abrir mesa
            </Button>
          ) : null}
          {session && canClose ? (
            <Button
              variant="danger"
              onClick={() => {
                setCloseReason('');
                setCloseOpen(true);
              }}
            >
              <XCircle className="h-4 w-4" aria-hidden="true" />
              Cerrar mesa
            </Button>
          ) : null}
          <RouteHelpButton fallbackTitle={`Mesa ${table.number}`} />
        </div>
      </div>

      {!table.activeSession ? (
        <Card className="relative overflow-hidden border-line bg-surface px-6 py-12 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-accent/10 text-accent">
            <LayoutGrid className="h-6 w-6" aria-hidden="true" />
          </span>
          <h2 className="mt-4 text-lg font-semibold text-ink">
            {table.isActive
              ? table.openRequest
                ? `Mesa ${table.number}: solicitud pendiente`
                : `La mesa ${table.number} está libre`
              : `La mesa ${table.number} está inactiva`}
          </h2>
          {table.isActive && table.openRequest ? (
            <>
              <div className="mx-auto mt-4 max-w-sm rounded-2xl border border-sky-500/25 bg-sky-500/[0.08] p-4 text-left">
                <p className="text-sm font-semibold text-ink">
                  {table.openRequest.alias} solicita abrir la mesa
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  {table.openRequest.itemCount} ítem(s) · S/ {table.openRequest.estimatedTotal}
                </p>
                <ul className="mt-2.5 space-y-1">
                  {table.openRequest.items.map((item) => (
                    <li
                      key={`${item.productId}-${item.name}`}
                      className="flex justify-between gap-2 text-xs text-slate-300"
                    >
                      <span>
                        {formatQty(item.quantity)} × {item.name}{item.presentationName ? ` (${item.presentationName})` : ''}{item.saleChannel === 'PARA_LLEVAR' ? ' · Para llevar' : ''}
                      </span>
                      <span className="tabular-nums">S/ {item.lineTotal}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <Button
                  variant="secondary"
                  loading={rejectRequestMutation.isPending}
                  disabled={acceptRequestMutation.isPending}
                  onClick={() => rejectRequestMutation.mutate()}
                >
                  Rechazar
                </Button>
                <Button
                  loading={acceptRequestMutation.isPending}
                  disabled={rejectRequestMutation.isPending}
                  onClick={() => acceptRequestMutation.mutate()}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Aceptar y abrir
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted">
                {table.isActive
                  ? 'Abre la mesa para crear la sesión y empezar a pedir.'
                  : 'Reactívala o crea una nueva mesa para operar.'}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {table.isActive && canOpenSession ? (
                  <Button
                    onClick={() => {
                      setOpenAccountMode('SHARED');
                      setOpenSessionOpen(true);
                    }}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Abrir mesa
                  </Button>
                ) : null}
                <Button variant="secondary" onClick={() => navigate('/mesas')}>
                  Ir a mesas
                </Button>
              </div>
            </>
          )}
        </Card>
      ) : null}

      {sessionId !== null && sessionQuery.isLoading ? <LoadingBlock /> : null}
      {sessionId !== null && sessionQuery.isError ? (
        <ErrorState
          message={errorMessage(sessionQuery.error)}
          onRetry={() => void sessionQuery.refetch()}
        />
      ) : null}

      {session ? (
        <>
          <Card className="border-accent/30 bg-surface p-3.5 xl:hidden">
            <div className="flex items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
                  Pendiente
                </p>
                <p className="font-mono text-2xl font-semibold leading-tight text-amber-300">
                  S/ {sessionRemaining.toFixed(2)}
                </p>
                <p className="mt-0.5 text-[11px] text-muted">
                  Total S/ {sessionTotal.toFixed(2)} · {checks.length} cuenta
                  {checks.length === 1 ? '' : 's'}
                </p>
              </div>
              {sessionRemaining <= 0 && canClose ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setCloseReason('');
                    setCloseOpen(true);
                  }}
                >
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  Cerrar mesa
                </Button>
              ) : null}
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {canRegisterOrder ? (
                <Button type="button" onClick={focusOrderForm}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Agregar producto
                </Button>
              ) : null}
              {blockingChecks[0] && can(PERMISSIONS.mesas.cuentas.cobrar) ? (
                <Button
                  type="button"
                  variant={canRegisterOrder ? 'secondary' : 'primary'}
                  onClick={() => startPay(blockingChecks[0]!)}
                >
                  <Banknote className="h-4 w-4" aria-hidden="true" />
                  Cobrar S/ {blockingChecks[0].remaining}
                </Button>
              ) : null}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => scrollToSection('cuentas-sesion')}
              >
                Ver cuenta
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => scrollToSection('pedidos-sesion')}
              >
                Ver pedidos
              </Button>
            </div>
          </Card>

          <div className="hidden gap-2.5 sm:grid sm:grid-cols-2 sm:gap-3 xl:grid-cols-4">
            <StatCard
              icon={<Wallet className="h-4 w-4" aria-hidden="true" />}
              label="Total"
              value={`S/ ${sessionTotal.toFixed(2)}`}
              hint={
                sessionRemaining > 0
                  ? `Pendiente S/ ${sessionRemaining.toFixed(2)}`
                  : 'Todo pagado'
              }
              tone="bg-amber-500/10 text-amber-300"
            />
            <StatCard
              icon={<Receipt className="h-4 w-4" aria-hidden="true" />}
              label="Cuentas"
              value={String(checks.length)}
              hint={`${openChecks.length} abierta${openChecks.length === 1 ? '' : 's'}`}
              tone="bg-sky-500/10 text-sky-300"
            />
            <StatCard
              icon={<UtensilsCrossed className="h-4 w-4" aria-hidden="true" />}
              label="Pedidos"
              value={String(activeGroups.length)}
              hint={`${orderItems.length} en total`}
              tone="bg-rose-500/10 text-rose-300"
            />
            <StatCard
              icon={<Users className="h-4 w-4" aria-hidden="true" />}
              label="Sesión"
              value={`N.° ${session.id}`}
              hint={`${session.guests.length} invitado${session.guests.length === 1 ? '' : 's'}`}
              tone="bg-emerald-500/10 text-emerald-300"
            />
          </div>

          <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className="order-2 min-w-0 space-y-5 xl:order-1">
              {canRegisterOrder ? (
                <Card id="registrar-pedido" className="scroll-mt-20 overflow-hidden p-0">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-3.5 py-3.5 sm:px-5 sm:py-4">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/10 text-accent">
                        <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <h2 className="text-sm font-semibold text-ink">Registrar pedido</h2>
                    </div>
                    <div className="ml-auto flex items-center gap-2">
                      {draftItems.length > 0 ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setDraftItems([]);
                            setOrderError(null);
                          }}
                        >
                          Limpiar
                        </Button>
                      ) : null}
                      <Badge tone={draftItems.length > 0 ? 'accent' : 'neutral'}>
                        {formatQty(draftCount)} ítem{Math.abs(draftCount - 1) < 0.0001 ? '' : 's'}
                      </Badge>
                    </div>
                  </div>

                  <div className="grid gap-4 px-3.5 py-4 sm:px-5 lg:grid-cols-[minmax(0,1fr)_270px]">
                    <div className="space-y-3">
                      <div className="relative">
                        <Search
                          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                          aria-hidden="true"
                        />
                        <Input
                          id="order-product-search"
                          aria-label="Buscar producto por nombre, marca o categoría"
                          placeholder="Buscar producto…"
                          value={productSearch}
                          onChange={(event) => setProductSearch(event.target.value)}
                          className="h-10 pl-9"
                        />
                      </div>

                      {categories.length > 1 ? (
                        <div className="flex flex-wrap gap-1.5" aria-label="Filtrar por categoría">
                        <button
                          type="button"
                          aria-pressed={categoryFilter === 'ALL'}
                          onClick={() => setCategoryFilter('ALL')}
                          className={cn(
                            'min-h-9 rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors',
                            categoryFilter === 'ALL'
                              ? 'border-accent/60 bg-accent/15 text-accent'
                              : 'border-line bg-canvas/40 text-muted hover:border-slate-600 hover:text-ink',
                          )}
                        >
                          Todas
                        </button>
                        {categories.map((category) => {
                          const active = categoryFilter === category;
                          return (
                            <button
                              key={category}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setCategoryFilter(category)}
                              className={cn(
                                'min-h-9 rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors',
                                active
                                  ? 'border-accent/60 bg-accent/15 text-accent'
                                  : 'border-line bg-canvas/40 text-muted hover:border-slate-600 hover:text-ink',
                              )}
                            >
                              {category}
                            </button>
                          );
                        })}
                        </div>
                      ) : null}

                      {productsQuery.isLoading ? (
                        <div className="space-y-1.5" role="status" aria-label="Cargando productos">
                          {[0, 1, 2, 3].map((index) => (
                            <div
                              key={index}
                              className="h-[58px] animate-pulse rounded-xl border border-line bg-panel/40"
                            />
                          ))}
                        </div>
                      ) : productsQuery.isError ? (
                        <ErrorState
                          message={errorMessage(productsQuery.error)}
                          onRetry={() => void productsQuery.refetch()}
                        />
                      ) : filteredProducts.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-line px-3 py-7 text-center">
                          <p className="text-sm font-medium text-ink">
                            No encontramos productos
                          </p>
                          <p className="mt-1 text-xs text-muted">
                            Prueba con otro nombre, marca o categoría.
                          </p>
                        </div>
                      ) : (
                        <ul className="scrollbar-thin max-h-[292px] space-y-1.5 overflow-y-auto pr-1">
                          {productVariants.map(({ key, product, presentation }) => {
                            const baseStock = Number(product.stock.quantity);
                            const factor = presentation ? Number(presentation.factor) : 1;
                            const stock = presentation
                              ? roundQty(baseStock / factor)
                              : roundQty(baseStock);
                            const inDraft = draftItems.find(
                              (item) => draftKey(item.productId, item.presentationId) === key,
                            );
                            const outOfStock = stock <= 0;
                            const reachedMax = inDraft ? inDraft.quantity >= stock : false;
                            const price = presentation ? presentation.salePrice : product.salePrice;
                            const takeawayPrice = presentation
                              ? presentation.takeawayPrice
                              : product.takeawayPrice;
                            return (
                              <li key={key}>
                                <button
                                  type="button"
                                  disabled={outOfStock || reachedMax}
                                  onClick={() => addDraftVariant(product, presentation)}
                                  className={cn(
                                    'group flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors',
                                    inDraft
                                      ? 'border-accent/55 bg-accent/[0.07]'
                                      : 'border-line bg-canvas/40 hover:border-slate-600 hover:bg-panel/50',
                                    (outOfStock || reachedMax) &&
                                      'cursor-not-allowed opacity-50 hover:border-line hover:bg-canvas/40',
                                  )}
                                >
                                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-panel text-xs font-bold text-accent">
                                    {(product.name.trim().slice(0, 1) || 'P').toUpperCase()}
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                      <span className="line-clamp-2 break-words text-sm font-medium text-ink">
                                        {product.name}
                                      </span>
                                      {presentation ? (
                                        <span className="rounded bg-panel px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                                          {presentation.name} · {formatQty(presentation.factor)} {product.unit}
                                        </span>
                                      ) : null}
                                      {inDraft ? (
                                        <span className="rounded-full bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                                          x{formatQty(inDraft.quantity)}
                                        </span>
                                      ) : null}
                                    </span>
                                    <span className="mt-0.5 block break-words text-[11px] text-muted">
                                      {[product.brand?.name, product.category.name]
                                        .filter(Boolean)
                                        .join(' / ')}
                                    </span>
                                    <span className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                      <span className="text-sm font-semibold tabular-nums text-ink">
                                        S/ {price}
                                      </span>
                                      {takeawayPrice !== price ? (
                                        <span className="text-[10px] text-muted">
                                          Llevar S/ {takeawayPrice}
                                        </span>
                                      ) : null}
                                      <span
                                        className={cn(
                                          'text-[10px] font-semibold',
                                          outOfStock
                                            ? 'text-rose-300'
                                            : stock <= 5
                                              ? 'text-amber-300'
                                              : 'text-muted',
                                        )}
                                      >
                                        {outOfStock ? 'Agotado' : `Stock ${formatQty(stock)}`}
                                      </span>
                                    </span>
                                  </span>
                                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-panel text-muted transition-colors group-hover:bg-accent/15 group-hover:text-accent">
                                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>

                    <div className="flex flex-col rounded-xl border border-line bg-canvas/40 p-3">
                      <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
                        <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                        Pedido
                      </p>
                      {draftItems.length === 0 ? (
                        <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-line px-3 py-8 text-center">
                          <PackagePlus className="h-5 w-5 text-slate-500" aria-hidden="true" />
                          <p className="mt-2 text-xs text-muted">Toca un producto para agregarlo.</p>
                        </div>
                      ) : (
                        <div className="scrollbar-thin max-h-[292px] space-y-2 overflow-y-auto pr-0.5">
                          {draftItems.map((item) => (
                            <div
                              key={draftKey(item.productId, item.presentationId, item.saleChannel, item.optionIds)}
                              className="rounded-xl border border-line bg-surface/80 p-2.5"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="truncate text-xs font-semibold text-ink">
                                    {item.name}
                                  </p>
                                  {item.options.length > 0 ? (
                                    <p className="mt-0.5 truncate text-[10px] text-muted">
                                      {item.options
                                        .map((option) =>
                                          Number(option.priceDelta) > 0
                                            ? `${option.optionName} (+S/ ${option.priceDelta})`
                                            : option.optionName,
                                        )
                                        .join(' · ')}
                                    </p>
                                  ) : null}
                                  <p className="mt-0.5 text-[11px] text-muted">
                                    S/ {item.salePrice} c/u
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDraftChannel(
                                        draftKey(item.productId, item.presentationId, item.saleChannel, item.optionIds),
                                        item.saleChannel === 'PARA_LLEVAR' ? 'LOCAL' : 'PARA_LLEVAR',
                                      )
                                    }
                                    className="mt-1 rounded-full border border-line px-1.5 py-0.5 text-[10px] font-semibold text-muted hover:border-accent/50 hover:text-accent"
                                  >
                                    {item.saleChannel === 'PARA_LLEVAR' ? 'Para llevar' : 'En local'}
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  aria-label={`Quitar ${item.name} del pedido`}
                                  onClick={() =>
                                    removeDraftItem(draftKey(item.productId, item.presentationId, item.saleChannel, item.optionIds))
                                  }
                                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-rose-500/10 hover:text-rose-300"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </div>
                              <div className="mt-2 flex items-center justify-between gap-2">
                                <div className="flex h-8 items-center rounded-lg border border-line bg-canvas/60">
                                  <button
                                    type="button"
                                    aria-label={`Quitar una unidad de ${item.name}`}
                                    onClick={() => {
                                      const key = draftKey(
                                        item.productId,
                                        item.presentationId,
                                        item.saleChannel,
                                        item.optionIds,
                                      );
                                      if (item.quantity <= 1) removeDraftItem(key);
                                      else setDraftQuantity(key, roundQty(item.quantity - 1));
                                    }}
                                    className="flex h-full w-8 items-center justify-center text-muted transition-colors hover:text-ink"
                                  >
                                    <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                  <QuantityInput
                                    aria-label={`Cantidad de ${item.name}`}
                                    value={item.quantity}
                                    max={item.stock}
                                    className="h-7 w-14 rounded-md border-0 bg-transparent px-1 py-0 text-center text-xs font-semibold"
                                    onChange={(value) =>
                                      setDraftQuantity(draftKey(item.productId, item.presentationId, item.saleChannel, item.optionIds), value)
                                    }
                                  />
                                  <button
                                    type="button"
                                    aria-label={`Agregar una unidad de ${item.name}`}
                                    disabled={item.quantity >= item.stock}
                                    onClick={() =>
                                      setDraftQuantity(draftKey(item.productId, item.presentationId, item.saleChannel, item.optionIds), Math.min(item.stock, roundQty(item.quantity + 1)))
                                    }
                                    className="flex h-full w-8 items-center justify-center text-muted transition-colors hover:text-ink disabled:opacity-35"
                                  >
                                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                                <span className="text-xs font-semibold tabular-nums text-accent">
                                  S/ {(Number(item.salePrice) * item.quantity).toFixed(2)}
                                </span>
                              </div>
                              <Input
                                aria-label={`Notas para ${item.name}`}
                                value={item.notes}
                                maxLength={200}
                                placeholder="Nota opcional…"
                                className="mt-2 h-8 rounded-lg px-2 py-1 text-xs"
                                onChange={(event) =>
                                  setDraftNotes(draftKey(item.productId, item.presentationId, item.saleChannel, item.optionIds), event.target.value)
                                }
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="space-y-3 border-t border-line px-3.5 py-4 sm:px-5">
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end">
                      <Field label="Cuenta destino" htmlFor="order-check">
                        <Select
                          id="order-check"
                          value={orderCheckSelectValue}
                          onChange={(event) => setOrderCheckId(event.target.value)}
                        >
                          {openChecks.map((check) => (
                            <option key={check.id} value={check.id}>
                              {checkLabel(check)} · S/ {check.total}
                            </option>
                          ))}
                          <option value="new">＋ Nueva cuenta</option>
                        </Select>
                      </Field>
                      <div className="sm:px-2 sm:text-right">
                        <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
                          Total
                        </p>
                        <p className="mt-0.5 text-lg font-semibold tabular-nums text-ink">
                          S/ {estimatedTotal.toFixed(2)}
                        </p>
                      </div>
                      <Button
                        loading={addOrderMutation.isPending}
                        disabled={draftItems.length === 0}
                        onClick={() => addOrderMutation.mutate()}
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        Enviar pedido
                      </Button>
                    </div>
                    {orderError ? (
                      <p
                        role="alert"
                        className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200"
                      >
                        {orderError}
                      </p>
                    ) : null}
                  </div>
                </Card>
              ) : null}

              <section id="pedidos-sesion" className="scroll-mt-20">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-ink">Pedidos de la sesión</h2>
                  {activeGroups.length > 0 ? (
                    <Badge tone="accent">{activeGroups.length} en curso</Badge>
                  ) : null}
                </div>

                {orderItems.length === 0 ? (
                  <EmptyState
                    title="Sin pedidos"
                    description="Los pedidos aparecerán aquí."
                  />
                ) : (
                  <div className="space-y-4">
                    {activeGroups.length > 0 ? (
                      <div className="space-y-2.5">{activeGroups.map(renderOrderCard)}</div>
                    ) : null}
                    {finishedGroups.length > 0 ? (
                      <div>
                        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
                          Finalizados · {finishedGroups.length}
                        </p>
                        <div className="space-y-2.5">{finishedGroups.map(renderOrderCard)}</div>
                      </div>
                    ) : null}
                  </div>
                )}
              </section>
            </div>

            <aside id="cuentas-sesion" className="order-1 min-w-0 scroll-mt-20 space-y-3 xl:order-2">
              <h2 className="text-base font-semibold text-ink">Cuentas</h2>
              {checks.length === 0 ? (
                <EmptyState title="La sesión no tiene cuentas" />
              ) : (
                checks.map((check) => {
                  const canSplit =
                    can(PERMISSIONS.mesas.cuentas.dividir) && check.status === 'ABIERTA';
                  const canDiscount =
                    can(PERMISSIONS.descuentos.aplicar) && check.status === 'ABIERTA';
                  const canPay =
                    can(PERMISSIONS.mesas.cuentas.cobrar) &&
                    check.status === 'ABIERTA' &&
                    Number(check.remaining) > 0;
                  const canMoveItems =
                    can(PERMISSIONS.mesas.cuentas.moverItems) &&
                    check.status === 'ABIERTA' &&
                    checks.length > 1 &&
                    !checksWithPayments.has(check.id);
                  const canFiar =
                    canFiado &&
                    check.status === 'ABIERTA' &&
                    Number(check.remaining) > 0;
                  const canFiarReparto =
                    canFiar && check.payments.length === 0 && check.itemCount > 0;
                  const totalNumber = Number(check.total);
                  const paidNumber = Number(check.paidAmount);
                  const paidRatio =
                    totalNumber > 0 ? Math.min(1, Math.max(0, paidNumber / totalNumber)) : 0;
                  const consumption = groupOrderItemsForConsumption(
                    orderItems.filter((item) => item.checkId === check.id),
                  );
                  const consumptionUnits = roundQty(
                    consumption.reduce((sum, item) => sum + item.quantity, 0),
                  );
                  return (
                    <Card
                      key={check.id}
                      className={cn(
                        'border-line p-4',
                        check.status === 'PAGADA' && 'bg-surface/60',
                        check.status === 'ANULADA' && 'bg-surface/40 opacity-70',
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-ink">{checkLabel(check)}</p>
                          <p className="mt-0.5 text-xs text-muted">
                            {formatQty(consumptionUnits)} unidad
                            {Math.abs(consumptionUnits - 1) < 0.0001 ? '' : 'es'} ·{' '}
                            {consumption.length} producto{consumption.length === 1 ? '' : 's'}
                            {check.guest ? ` · ${check.guest.alias}` : ''}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {check.customerDebt && check.customerDebt.status !== 'ANULADA' ? (
                            <Badge tone="accent">Fiada</Badge>
                          ) : null}
                          <Badge tone={checkTone(check.status)}>
                            {CHECK_STATUS_LABEL[check.status]}
                          </Badge>
                        </div>
                      </div>

                      {check.customerDebt ? (
                        <div className="mt-2.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                          {check.customer?.name ?? 'Cliente'} · Deuda{' '}
                          {DEBT_STATUS_LABEL[check.customerDebt.status]} · Saldo S/{' '}
                          {check.customerDebt.balance}
                        </div>
                      ) : null}

                      <div className="mt-3 rounded-xl border border-line bg-canvas/50 p-3.5">
                        <div className="flex items-end justify-between gap-3">
                          <div>
                            <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
                              Total
                            </p>
                            <p className="mt-0.5 text-xl font-semibold tabular-nums text-ink">
                              S/ {check.total}
                            </p>
                            {Number(check.discountAmount) > 0 ? (
                              <p className="text-[11px] font-medium text-accent">
                                Descuento cuenta -S/ {check.discountAmount}
                              </p>
                            ) : null}
                          </div>
                          <p
                            className={cn(
                              'text-xs font-semibold',
                              Number(check.remaining) > 0 ? 'text-amber-300' : 'text-emerald-300',
                            )}
                          >
                            {Number(check.remaining) > 0
                              ? `Pendiente S/ ${check.remaining}`
                              : 'Pagada'}
                          </p>
                        </div>
                        <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-panel">
                          <div
                            className="h-full origin-left rounded-full bg-emerald-400 transition-transform duration-300"
                            style={{ transform: `scaleX(${paidRatio})` }}
                          />
                        </div>
                      </div>

                      {consumption.length > 0 ? (
                        <div className="mt-3 rounded-xl border border-line bg-canvas/40 p-2.5">
                          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                              Consumo acumulado
                            </p>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] text-muted">
                                {consumption.length} producto
                                {consumption.length === 1 ? '' : 's'}
                              </span>
                              <button
                                type="button"
                                onClick={() => printConsumptionTicket(check)}
                                aria-label={`Imprimir consumo de ${checkLabel(check)}`}
                                title="Imprimir consumo"
                                className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-accent transition-colors hover:bg-panel"
                              >
                                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                                Imprimir
                              </button>
                            </div>
                          </div>
                          <ul className="space-y-1.5">
                            {consumption.map((line) => (
                              <li
                                key={line.key}
                                className="flex items-start justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="text-ink">
                                    <span className="font-mono font-semibold text-accent">
                                      {formatQty(line.quantity)}×
                                    </span>{' '}
                                    {line.label}
                                    {line.saleChannel === 'PARA_LLEVAR' ? (
                                      <span className="ml-1.5 rounded bg-panel px-1.5 py-0.5 text-[10px] text-muted">
                                        Para llevar
                                      </span>
                                    ) : null}
                                  </p>
                                  {line.optionsLabel ? (
                                    <p className="text-[11px] leading-snug text-muted">
                                      {line.optionsLabel}
                                    </p>
                                  ) : null}
                                  {line.notes ? (
                                    <p className="text-[11px] leading-snug text-muted">
                                      Nota: {line.notes}
                                    </p>
                                  ) : null}
                                </div>
                                <span className="shrink-0 font-mono text-[11px] font-medium text-ink">
                                  S/ {line.lineTotal}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}

                      {check.payments.length > 0 ? (
                        <ul className="mt-2.5 space-y-1">
                          {check.payments.map((payment) => (
                            <li
                              key={payment.id}
                              className="flex items-center justify-between gap-2 rounded-lg bg-panel/50 px-2.5 py-1.5 text-xs"
                            >
                              <span className="text-muted">
                                {PAYMENT_LABEL[payment.method] ?? payment.method}
                                {payment.reference ? ` · ${payment.reference}` : ''}
                              </span>
                              <span className="font-medium tabular-nums text-slate-200">
                                S/ {payment.amount}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : null}

                      {canPay || canFiar || canFiarReparto || canSplit || canMoveItems || canDiscount || check.status === 'PAGADA' ? (
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          {canPay ? (
                            <Button
                              className="min-w-[8.5rem] flex-1"
                              onClick={() => startPay(check)}
                            >
                              <Banknote className="h-3.5 w-3.5" aria-hidden="true" />
                              Cobrar
                            </Button>
                          ) : null}
                          {canFiar ? (
                            <Button
                              variant="secondary"
                              onClick={() => {
                                setFiadoCheck(check);
                                setFiadoNewCustomer(false);
                                setFiadoCustomerId('');
                                setFiadoDocType('DNI');
                                setFiadoDocNumber('');
                                setFiadoNewName('');
                                setFiadoNewPhone('');
                                setFiadoDueDate('');
                                setFiadoNotes('');
                                setFiadoError(null);
                              }}
                            >
                              <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                              Fiar
                            </Button>
                          ) : null}
                          {canFiarReparto || canDiscount || canSplit || canMoveItems || check.status === 'PAGADA' ? (
                            <MoreMenu label="Más acciones" align="left">
                              {canFiarReparto ? (
                                <MenuItem onClick={() => setSplitFiadoCheck(check)}>
                                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                                  Fiar por comensal
                                </MenuItem>
                              ) : null}
                              {check.status === 'PAGADA' ? (
                                <MenuItem onClick={() => reprintCheckTicket(check)}>
                                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                                  Reimprimir ticket
                                </MenuItem>
                              ) : null}
                              {canDiscount ? (
                                <MenuItem onClick={() => openDiscount(check)}>
                                  <Percent className="h-3.5 w-3.5" aria-hidden="true" />
                                  Descuento
                                </MenuItem>
                              ) : null}
                              {canSplit ? (
                                <MenuItem
                                  onClick={() => {
                                    setSplitCheck(check);
                                    setSplitLabel('');
                                    setSplitQuantities({});
                                  }}
                                >
                                  <SplitSquareHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                                  Dividir cuenta
                                </MenuItem>
                              ) : null}
                              {canMoveItems ? (
                                <MenuItem
                                  onClick={() => {
                                    setMoveFromCheck(check);
                                    setMoveItemIds([]);
                                    setMoveQuantities({});
                                    setMoveTargetId('');
                                    setMoveError(null);
                                  }}
                                >
                                  <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" />
                                  Mover ?tems
                                </MenuItem>
                              ) : null}
                            </MoreMenu>
                          ) : null}
                        </div>
                      ) : null}
                    </Card>
                  );
                })
              )}
            </aside>
          </div>
        </>
      ) : null}

      <Dialog
        open={qrOpen}
        onOpenChange={(open) => {
          if (!open) setQrOpen(false);
        }}
        title={`QR de la mesa ${table.number}`}
        description="Los clientes lo escanean para ver la carta y pedir."
      >
        {qrQuery.isLoading ? <LoadingBlock label="Cargando QR…" /> : null}
        {qrQuery.isError ? (
          <p className="text-sm text-red-300">{errorMessage(qrQuery.error)}</p>
        ) : null}
        {qrQuery.data ? (
          <div className="space-y-4">
            <div className="grid items-start gap-4 sm:grid-cols-[190px_minmax(0,1fr)]">
              <div className="mx-auto w-44 rounded-2xl border border-line bg-white p-3 sm:mx-0 sm:w-full">
                {qrImageQuery.data ? (
                  <img
                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrImageQuery.data.svg)}`}
                    alt={`Código QR de la mesa ${qrQuery.data.number}`}
                    className="aspect-square w-full"
                  />
                ) : (
                  <div className="aspect-square w-full animate-pulse rounded-xl bg-slate-200" />
                )}
              </div>
              <div className="min-w-0 space-y-3">
                <div className="rounded-xl border border-line bg-canvas/50 p-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
                    Enlace de la mesa
                  </p>
                  <a
                    href={qrQuery.data.qrUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 block break-all text-xs text-sky-300 hover:underline"
                  >
                    {qrQuery.data.qrUrl}
                  </a>
                  <Button variant="secondary" size="sm" className="mt-2.5" onClick={copyQrUrl}>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    Copiar enlace
                  </Button>
                </div>
                <p className="text-xs text-muted">
                  Generado {formatDateTime(qrQuery.data.qrGeneratedAt)} · token{' '}
                  <span className="font-mono">{qrQuery.data.qrToken.slice(0, 8)}…</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button loading={printingQr || qrImageQuery.isLoading} onClick={printCurrentQr}>
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    Imprimir tarjeta
                  </Button>
                  <Button
                    variant="secondary"
                    loading={regenerateQrMutation.isPending}
                    onClick={() => {
                      if (
                        window.confirm(
                          '¿Regenerar el QR de esta mesa? El código impreso anterior dejará de funcionar.',
                        )
                      ) {
                        regenerateQrMutation.mutate();
                      }
                    }}
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    Regenerar QR
                  </Button>
                </div>
              </div>
            </div>
            <p className="rounded-xl border border-line bg-canvas/40 px-3.5 py-2.5 text-xs text-muted">
              El cliente confirma con su nombre y edad. No necesita PIN.
            </p>
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={openSessionOpen}
        onOpenChange={(open) => {
          if (!open) setOpenSessionOpen(false);
        }}
        title={`Abrir mesa ${table.number}`}
        description="Elige el modo de cuenta."
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpenSessionOpen(false)}>
              Cancelar
            </Button>
            <Button loading={openSessionMutation.isPending} onClick={() => openSessionMutation.mutate()}>
              Abrir mesa
            </Button>
          </>
        }
      >
        <div className="grid gap-2.5 sm:grid-cols-2">
          {(
            [
              {
                value: 'SHARED' as const,
                title: 'Cuenta compartida',
                description: 'Una cuenta para toda la mesa.',
                icon: <Receipt className="h-4 w-4" aria-hidden="true" />,
              },
              {
                value: 'SPLIT' as const,
                title: 'Cuenta separada',
                description: 'Una cuenta por invitado o grupo.',
                icon: <SplitSquareHorizontal className="h-4 w-4" aria-hidden="true" />,
              },
            ]
          ).map((option) => {
            const active = openAccountMode === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => setOpenAccountMode(option.value)}
                className={cn(
                  'rounded-xl border p-3.5 text-left transition-colors',
                  active
                    ? 'border-accent bg-accent/[0.08]'
                    : 'border-line bg-canvas/40 hover:border-slate-600 hover:bg-panel/50',
                )}
              >
                <span
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-lg',
                    active ? 'bg-accent/15 text-accent' : 'bg-panel text-muted',
                  )}
                >
                  {option.icon}
                </span>
                <p className="mt-2 text-sm font-semibold text-ink">{option.title}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted">{option.description}</p>
              </button>
            );
          })}
        </div>
      </Dialog>

      <Dialog
        open={payCheck !== null}
        onOpenChange={(open) => {
          if (!open) setPayCheck(null);
        }}
        title={payCheck ? `Cobrar ${checkLabel(payCheck)}` : 'Cobrar'}
        description="Cobra el total o una parte."
        footer={
          <>
            <Button variant="secondary" onClick={() => setPayCheck(null)}>
              Cancelar
            </Button>
            <Button loading={payMutation.isPending} onClick={() => payMutation.mutate()}>
              <Banknote className="h-4 w-4" aria-hidden="true" />
              Registrar cobro
            </Button>
          </>
        }
      >
        {payCheck ? (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 rounded-xl border border-line bg-canvas/50 p-3">
              <div>
                <p className="text-[11px] uppercase tracking-wide text-muted">Total</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums">S/ {payCheck.total}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wide text-muted">Pagado</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums">S/ {payCheck.paidAmount}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wide text-muted">Pendiente</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums text-amber-300">
                  S/ {payCheck.remaining}
                </p>
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-xs font-medium text-muted">Medio de pago</p>
              <div className="grid grid-cols-2 gap-2">
                {PAYMENT_METHODS.map((method) => {
                  const active = payMethod === method.value;
                  return (
                    <button
                      key={method.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setPayMethod(method.value)}
                      className={cn(
                        'flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-sm font-medium transition-colors',
                        active
                          ? 'border-accent bg-accent/[0.08] text-ink'
                          : 'border-line bg-canvas/40 text-muted hover:bg-panel/50 hover:text-ink',
                      )}
                    >
                      <span
                        className={cn(
                          'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                          active ? 'border-accent' : 'border-slate-500',
                        )}
                        aria-hidden="true"
                      >
                        {active ? <span className="h-2 w-2 rounded-full bg-accent" /> : null}
                      </span>
                      {method.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {Number(payAmount || 0) >= Number(payCheck.remaining) - 0.0001 ? (
              <BillingFields
                value={billingSelection}
                onChange={setBillingSelection}
                disabled={payMutation.isPending}
              />
            ) : (
              <p className="rounded-xl border border-line bg-canvas/40 px-3 py-2 text-[11px] text-muted">
                El comprobante electronico se puede emitir al cobrar el total de la cuenta.
              </p>
            )}

            <div className="rounded-xl border border-line bg-canvas/50 p-4">
              <div className="flex items-center justify-between text-xs text-muted">
                <label htmlFor="pay-amount">Monto a cobrar</label>
                <button
                  type="button"
                  className="font-semibold text-accent hover:underline"
                  onClick={() => setPayAmount(payCheck.remaining)}
                >
                  Cobrar todo
                </button>
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <span className="text-lg font-semibold text-muted">S/</span>
                <input
                  id="pay-amount"
                  type="number"
                  step="0.01"
                  min="0"
                  value={payAmount}
                  onChange={(event) => setPayAmount(event.target.value)}
                  className="w-full border-0 bg-transparent text-2xl font-semibold tabular-nums text-ink focus:outline-none"
                />
              </div>
            </div>

            {payMethod === 'EFECTIVO' ? (
              <Field label="Efectivo recibido (opcional)" htmlFor="pay-cash-received">
                <Input
                  id="pay-cash-received"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder={`Exacto S/ ${Number(payAmount || 0).toFixed(2)}`}
                  value={payCashReceived}
                  onChange={(event) => setPayCashReceived(event.target.value)}
                />
                {payCashReceived.trim() !== '' && Number.isFinite(Number(payCashReceived)) ? (
                  Number(payCashReceived) >= Number(payAmount || 0) ? (
                    <p className="text-[11px] font-semibold text-emerald-300">
                      Vuelto: S/ {(Number(payCashReceived) - Number(payAmount || 0)).toFixed(2)}
                    </p>
                  ) : (
                    <p className="text-[11px] font-semibold text-amber-300">
                      Falta S/ {(Number(payAmount || 0) - Number(payCashReceived)).toFixed(2)} para cubrir el cobro.
                    </p>
                  )
                ) : (
                  <p className="text-[11px] text-muted">Deja vacio si entrega el monto exacto.</p>
                )}
              </Field>
            ) : null}

            <Field label="Referencia (opcional)" htmlFor="pay-reference">
              <Input
                id="pay-reference"
                value={payReference}
                maxLength={100}
                placeholder="Nro. voucher, operación…"
                onChange={(event) => setPayReference(event.target.value)}
              />
            </Field>

            {payError ? (
              <p
                role="alert"
                className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200"
              >
                {payError}
              </p>
            ) : null}
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={discountCheck !== null}
        onOpenChange={(open) => {
          if (!open && !discountMutation.isPending) {
            setDiscountCheck(null);
            setDiscountError(null);
          }
        }}
        title={discountCheck ? `Descuento - ${checkLabel(discountCheck)}` : 'Descuento'}
        description="Descuento manual por producto, cantidad o cuenta."
        wide
        footer={
          <>
            <Button
              variant="secondary"
              disabled={discountMutation.isPending}
              onClick={() => {
                setDiscountCheck(null);
                setDiscountError(null);
              }}
            >
              Cancelar
            </Button>
            <Button
              loading={discountMutation.isPending}
              onClick={() => discountMutation.mutate()}
            >
              Aplicar descuentos
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-line bg-canvas/50 p-3.5">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
              Descuento por cuenta
            </p>
            <div className="grid gap-2 sm:grid-cols-[180px_140px]">
              <Select
                aria-label="Tipo de descuento de cuenta"
                value={discountCheckType}
                onChange={(event) =>
                  setDiscountCheckType(event.target.value as '' | 'PERCENT' | 'FIXED')
                }
              >
                <option value="">Sin descuento</option>
                <option value="PERCENT">Porcentaje (%)</option>
                <option value="FIXED">Monto fijo (S/)</option>
              </Select>
              <Input
                aria-label="Valor de descuento de cuenta"
                type="number"
                min="0"
                step="0.01"
                disabled={discountCheckType === ''}
                placeholder={discountCheckType === 'PERCENT' ? '%' : 'S/'}
                value={discountCheckValue}
                onChange={(event) => setDiscountCheckValue(event.target.value)}
              />
            </div>
            <p className="mt-1.5 text-[11px] text-muted">
              Se reparte proporcionalmente entre las lineas activas de la cuenta.
            </p>
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
              Descuento por producto
            </p>
            {discountLines.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-xs text-muted">
                La cuenta no tiene lineas activas.
              </p>
            ) : (
              discountLines.map((line, index) => (
                <div
                  key={line.key}
                  className="rounded-xl border border-line bg-canvas/50 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium text-ink">{line.label}</p>
                    <p className="font-mono text-xs text-muted">
                      {formatQty(line.quantity)} x S/ {line.unitPrice}
                    </p>
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-[150px_110px_110px]">
                    <Select
                      aria-label={`Tipo de descuento de ${line.label}`}
                      value={line.type}
                      onChange={(event) =>
                        setDiscountLines((current) =>
                          current.map((row, rowIndex) =>
                            rowIndex === index
                              ? {
                                  ...row,
                                  type: event.target.value as '' | 'PERCENT' | 'FIXED',
                                }
                              : row,
                          ),
                        )
                      }
                    >
                      <option value="">Sin descuento</option>
                      <option value="PERCENT">Porcentaje (%)</option>
                      <option value="FIXED">Monto fijo (S/)</option>
                    </Select>
                    <Input
                      aria-label={`Valor de descuento de ${line.label}`}
                      type="number"
                      min="0"
                      step="0.01"
                      disabled={line.type === ''}
                      placeholder={line.type === 'PERCENT' ? '%' : 'S/'}
                      value={line.value}
                      onChange={(event) =>
                        setDiscountLines((current) =>
                          current.map((row, rowIndex) =>
                            rowIndex === index ? { ...row, value: event.target.value } : row,
                          ),
                        )
                      }
                    />
                    <Input
                      aria-label={`Cantidad con descuento de ${line.label}`}
                      type="text"
                      inputMode="decimal"
                      disabled={line.type === ''}
                      placeholder="Cantidad"
                      value={line.discountQuantity}
                      onChange={(event) =>
                        setDiscountLines((current) =>
                          current.map((row, rowIndex) =>
                            rowIndex === index
                              ? { ...row, discountQuantity: event.target.value }
                              : row,
                          ),
                        )
                      }
                    />
                  </div>
                </div>
              ))
            )}
          </div>

          <Field label="Motivo (opcional)" htmlFor="discount-reason">
            <Input
              id="discount-reason"
              value={discountReason}
              maxLength={200}
              placeholder="Ej. Cliente frecuente o promocion"
              onChange={(event) => setDiscountReason(event.target.value)}
            />
          </Field>
          {discountError ? (
            <p
              role="alert"
              className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200"
            >
              {discountError}
            </p>
          ) : null}
        </div>
      </Dialog>

      <Dialog
        open={splitCheck !== null}
        onOpenChange={(open) => {
          if (!open) {
            setSplitCheck(null);
            setSplitQuantities({});
          }
        }}
        title="Dividir cuenta"
        description="Crea una cuenta nueva y pásale productos o cantidades parciales de esta cuenta."
        wide
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setSplitCheck(null);
                setSplitQuantities({});
              }}
            >
              Cancelar
            </Button>
            <Button loading={splitMutation.isPending} onClick={() => splitMutation.mutate()}>
              <SplitSquareHorizontal className="h-4 w-4" aria-hidden="true" />
              Crear cuenta
            </Button>
          </>
        }
      >
        {splitCheck ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-canvas/50 px-3.5 py-3 text-sm">
              <div>
                <p className="font-medium text-ink">{checkLabel(splitCheck)}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {splitCheck.itemCount} ítem(s) · S/ {splitCheck.total}
                </p>
              </div>
              <Badge tone={checkTone(splitCheck.status)}>
                {CHECK_STATUS_LABEL[splitCheck.status]}
              </Badge>
            </div>
            <Field label="Nombre de la nueva cuenta (opcional)" htmlFor="split-label">
              <Input
                id="split-label"
                value={splitLabel}
                maxLength={80}
                placeholder="Ej. Juan, Cuenta 2…"
                onChange={(event) => setSplitLabel(event.target.value)}
              />
            </Field>

            {splitMovableItems.length === 0 ? (
              <p className="text-sm text-muted">
                Esta cuenta no tiene ítems. Se creará una cuenta vacía.
              </p>
            ) : (
              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <p className="text-xs font-medium text-muted">
                    Productos a mover (opcional)
                  </p>
                  {Object.keys(splitQuantities).length > 0 ? (
                    <button
                      type="button"
                      className="text-xs font-semibold text-accent hover:underline"
                      onClick={() => setSplitQuantities({})}
                    >
                      Quitar selección
                    </button>
                  ) : null}
                </div>
                <ul className="space-y-2">
                  {splitMovableItems.map((item) => {
                    const quantity = splitQuantities[item.id];
                    const selected = quantity !== undefined;
                    return (
                      <li key={item.id}>
                        <div
                          className={cn(
                            'flex flex-wrap items-start gap-3 rounded-xl border px-3.5 py-3 text-sm transition-colors',
                            selected
                              ? 'border-accent/60 bg-accent/[0.06]'
                              : 'border-line bg-canvas/40 hover:bg-panel/50',
                          )}
                        >
                          <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                            <input
                              type="checkbox"
                              className="mt-1 h-4 w-4 accent-amber-500"
                              checked={selected}
                              aria-label={`Seleccionar ${item.product.name}`}
                              onChange={(event) =>
                                setSplitQuantities((current) => {
                                  const next = { ...current };
                                  if (event.target.checked) next[item.id] = item.quantity;
                                  else delete next[item.id];
                                  return next;
                                })
                              }
                            />
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium text-ink">
                                  {item.product.name}{item.presentationName ? ` (${item.presentationName})` : ''} × {formatQty(item.quantity)}{item.saleChannel === 'PARA_LLEVAR' ? ' · Para llevar' : ''}
                                </span>
                                <span className="font-semibold tabular-nums text-ink">
                                  S/ {item.lineTotal}
                                </span>
                              </span>
                              <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                                {ORDER_STATUS_LABEL[item.status]} · {formatTime(item.createdAt)}
                                {item.notes ? ` · ${item.notes}` : ''}
                              </span>
                            </span>
                          </label>
                          {selected ? (
                            <div className="flex items-center gap-2">
                              <label
                                className="text-xs text-muted"
                                htmlFor={`split-qty-${item.id}`}
                              >
                                Cantidad
                              </label>
                              <QuantityInput
                                id={`split-qty-${item.id}`}
                                value={quantity}
                                max={item.quantity}
                                onChange={(value) =>
                                  setSplitQuantities((current) => ({
                                    ...current,
                                    [item.id]: value,
                                  }))
                                }
                                className="h-8 w-20"
                              />
                              <span className="text-xs text-muted">de {formatQty(item.quantity)}</span>
                            </div>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            <div className="flex gap-2.5 rounded-xl border border-sky-500/25 bg-sky-500/10 p-3 text-xs text-sky-200">
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Los productos elegidos se descuentan de la cuenta original y pasan a la nueva
                cuenta; si no eliges ninguno, la cuenta nueva queda vacía.
              </span>
            </div>
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={moveFromCheck !== null}
        onOpenChange={(open) => {
          if (!open) {
            setMoveFromCheck(null);
            setMoveQuantities({});
          }
        }}
        title="Mover ítems"
        description={
          moveFromCheck
            ? `Desde ${checkLabel(moveFromCheck)} a una cuenta abierta sin pagos.`
            : undefined
        }
        wide
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setMoveFromCheck(null);
                setMoveQuantities({});
              }}
            >
              Cancelar
            </Button>
            <Button
              loading={moveMutation.isPending}
              disabled={moveItemIds.length === 0 || moveTargets.length === 0}
              onClick={() => moveMutation.mutate()}
            >
              <ArrowRightLeft className="h-4 w-4" aria-hidden="true" />
              Mover{moveItemIds.length > 0 ? ` (${moveItemIds.length})` : ''}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Cuenta destino" htmlFor="move-target">
            <Select
              id="move-target"
              value={moveTargetId}
              onChange={(event) => setMoveTargetId(event.target.value)}
            >
              <option value="">Selecciona la cuenta destino…</option>
              {moveTargets.map((check) => (
                <option key={check.id} value={check.id}>
                  {checkLabel(check)} · S/ {check.total}
                </option>
              ))}
            </Select>
          </Field>
          {moveTargets.length === 0 ? (
            <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              No hay otra cuenta abierta sin pagos. Crea una con «Dividir».
            </p>
          ) : null}

          {movableItems.length === 0 ? (
            <p className="text-sm text-muted">Esta cuenta no tiene ítems.</p>
          ) : (
            <div>
              <div className="mb-2 flex items-center justify-between gap-3">
                <p className="text-xs font-medium text-muted">
                  Ítems de {moveFromCheck ? checkLabel(moveFromCheck) : ''}
                </p>
                <button
                  type="button"
                  className="text-xs font-semibold text-accent hover:underline"
                  onClick={() =>
                    setMoveItemIds(allMovableSelected ? [] : movableItems.map((item) => item.id))
                  }
                >
                  {allMovableSelected ? 'Quitar selección' : 'Seleccionar todos'}
                </button>
              </div>
              <ul className="space-y-2">
                {movableItems.map((item) => {
                  const selected = moveItemIds.includes(item.id);
                  const quantity = moveQuantities[item.id] ?? item.quantity;
                  return (
                    <li key={item.id}>
                      <div
                        className={cn(
                          'flex flex-wrap items-start gap-3 rounded-xl border px-3.5 py-3 text-sm transition-colors',
                          selected
                            ? 'border-accent/60 bg-accent/[0.06]'
                            : 'border-line bg-canvas/40 hover:bg-panel/50',
                        )}
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                          <input
                            type="checkbox"
                            className="mt-1 h-4 w-4 accent-amber-500"
                            checked={selected}
                            aria-label={`Seleccionar ${item.product.name}`}
                            onChange={(event) =>
                              setMoveItemIds((current) => {
                                if (event.target.checked) {
                                  setMoveQuantities((quantities) => ({
                                    ...quantities,
                                    [item.id]: item.quantity,
                                  }));
                                  return [...current, item.id];
                                }
                                setMoveQuantities((quantities) => {
                                  const next = { ...quantities };
                                  delete next[item.id];
                                  return next;
                                });
                                return current.filter((id) => id !== item.id);
                              })
                            }
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium text-ink">
                                {item.product.name}{item.presentationName ? ` (${item.presentationName})` : ''} × {formatQty(item.quantity)}{item.saleChannel === 'PARA_LLEVAR' ? ' · Para llevar' : ''}
                              </span>
                              <span className="font-semibold tabular-nums text-ink">
                                S/ {item.lineTotal}
                              </span>
                            </span>
                            <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                              {ORDER_STATUS_LABEL[item.status]} · {formatTime(item.createdAt)}
                              {item.notes ? ` · ${item.notes}` : ''}
                            </span>
                          </span>
                        </label>
                        {selected ? (
                          <div className="flex items-center gap-2">
                            <label
                              className="text-xs text-muted"
                              htmlFor={`move-qty-${item.id}`}
                            >
                              Cantidad
                            </label>
                            <QuantityInput
                              id={`move-qty-${item.id}`}
                              value={quantity}
                              max={item.quantity}
                              onChange={(value) =>
                                setMoveQuantities((quantities) => ({
                                  ...quantities,
                                  [item.id]: value,
                                }))
                              }
                              className="h-8 w-20"
                            />
                            <span className="text-xs text-muted">de {formatQty(item.quantity)}</span>
                          </div>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {moveError ? (
            <p
              role="alert"
              className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200"
            >
              {moveError}
            </p>
          ) : null}
        </div>
      </Dialog>

      <Dialog
        open={fiadoCheck !== null}
        onOpenChange={(open) => {
          if (!fiadoMutation.isPending && !open) {
            setFiadoCheck(null);
            setFiadoError(null);
          }
        }}
        title={fiadoCheck ? `Fiar ${checkLabel(fiadoCheck)}` : 'Fiar cuenta'}
        description="La mesa se libera y la deuda queda a nombre del cliente."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={fiadoMutation.isPending}
              onClick={() => {
                setFiadoCheck(null);
                setFiadoError(null);
              }}
            >
              Cancelar
            </Button>
            <Button loading={fiadoMutation.isPending} onClick={() => fiadoMutation.mutate()}>
              <Wallet className="h-4 w-4" aria-hidden="true" />
              Fiar cuenta
            </Button>
          </>
        }
      >
        {fiadoCheck ? (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 rounded-xl border border-line bg-canvas/50 p-3">
              <div>
                <p className="text-[11px] uppercase tracking-wide text-muted">Total</p>
                <p className="font-mono mt-0.5 text-sm font-semibold">S/ {fiadoCheck.total}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wide text-muted">Pagado</p>
                <p className="font-mono mt-0.5 text-sm font-semibold">S/ {fiadoCheck.paidAmount}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wide text-muted">A fiar</p>
                <p className="font-mono mt-0.5 text-sm font-semibold text-amber-300">
                  S/ {fiadoCheck.remaining}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={!fiadoNewCustomer}
                onClick={() => setFiadoNewCustomer(false)}
                className={cn(
                  'rounded-xl border px-3 py-2.5 text-sm font-semibold transition-colors',
                  !fiadoNewCustomer
                    ? 'border-accent bg-accent/[0.08] text-ink'
                    : 'border-line bg-canvas/40 text-muted hover:bg-panel/50 hover:text-ink',
                )}
              >
                Cliente registrado
              </button>
              <button
                type="button"
                aria-pressed={fiadoNewCustomer}
                onClick={() => setFiadoNewCustomer(true)}
                className={cn(
                  'rounded-xl border px-3 py-2.5 text-sm font-semibold transition-colors',
                  fiadoNewCustomer
                    ? 'border-accent bg-accent/[0.08] text-ink'
                    : 'border-line bg-canvas/40 text-muted hover:bg-panel/50 hover:text-ink',
                )}
              >
                Cliente nuevo
              </button>
            </div>
            {fiadoNewCustomer ? (
              <div className="space-y-3 rounded-xl border border-line bg-canvas/40 p-3">
                <div className="grid gap-3 sm:grid-cols-[140px_minmax(0,1fr)]">
                  <Field label="Documento" htmlFor="fiado-new-doc-type">
                    <Select
                      id="fiado-new-doc-type"
                      value={fiadoDocType}
                      onChange={(event) => setFiadoDocType(event.target.value as DocumentType)}
                    >
                      <option value="DNI">DNI</option>
                      <option value="RUC">RUC</option>
                      <option value="CE">CE</option>
                      <option value="PASAPORTE">Pasaporte</option>
                    </Select>
                  </Field>
                  <Field label="Numero de documento" htmlFor="fiado-new-doc-number">
                    <Input
                      id="fiado-new-doc-number"
                      value={fiadoDocNumber}
                      maxLength={20}
                      placeholder="Ej. 45678901"
                      onChange={(event) => setFiadoDocNumber(event.target.value)}
                    />
                  </Field>
                </div>
                <Field label="Nombre o razon social" htmlFor="fiado-new-name">
                  <Input
                    id="fiado-new-name"
                    value={fiadoNewName}
                    maxLength={120}
                    placeholder="Ej. Maria Perez"
                    onChange={(event) => setFiadoNewName(event.target.value)}
                  />
                </Field>
                <Field label="Telefono (opcional)" htmlFor="fiado-new-phone">
                  <Input
                    id="fiado-new-phone"
                    value={fiadoNewPhone}
                    maxLength={30}
                    placeholder="Ej. 999888777"
                    onChange={(event) => setFiadoNewPhone(event.target.value)}
                  />
                </Field>
                <p className="text-[11px] text-muted">
                  Si el documento ya existe, se usara el cliente registrado.
                </p>
              </div>
            ) : (
            <Field label="Cliente" htmlFor="fiado-customer">
              <Combobox
                id="fiado-customer"
                value={fiadoCustomerId}
                onChange={setFiadoCustomerId}
                options={customerOptions}
                placeholder="Selecciona el cliente..."
                searchPlaceholder="Buscar por nombre, documento o teléfono..."
                emptyMessage="Sin clientes"
                loading={customersQuery.isLoading}
                aria-label="Cliente para fiado"
              />
            </Field>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Vencimiento (opcional)" htmlFor="fiado-due-date">
                <DatePicker
                  id="fiado-due-date"
                  value={fiadoDueDate}
                  onChange={(event) => setFiadoDueDate(event.target.value)}
                  placeholder="Sin vencimiento"
                />
              </Field>
              <Field label="Nota (opcional)" htmlFor="fiado-notes">
                <Input
                  id="fiado-notes"
                  value={fiadoNotes}
                  maxLength={200}
                  placeholder="Ej. Paga el viernes"
                  onChange={(event) => setFiadoNotes(event.target.value)}
                />
              </Field>
            </div>
            <p className="rounded-xl border border-line bg-canvas/40 px-3 py-2 text-[11px] text-muted">
              Fiar no registra ingreso en caja. El abono posterior se cobra desde Deudas y sí entra a
              la caja abierta.
            </p>
            {fiadoError ? (
              <p
                role="alert"
                className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200"
              >
                {fiadoError}
              </p>
            ) : null}
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={closeOpen}
        onOpenChange={setCloseOpen}
        title={`Cerrar mesa ${table.number}`}
        description="Se libera la mesa para una nueva sesión."
        footer={
          <>
            <Button variant="secondary" onClick={() => setCloseOpen(false)}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={closeSessionMutation.isPending}
              disabled={blockingChecks.length > 0}
              onClick={() => closeSessionMutation.mutate()}
            >
              <XCircle className="h-4 w-4" aria-hidden="true" />
              Cerrar mesa
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {blockingChecks.length > 0 ? (
            <div className="flex gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-sm text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-medium">
                  Hay {blockingChecks.length} cuenta{blockingChecks.length === 1 ? '' : 's'} con
                  saldo pendiente
                </p>
                <p className="mt-0.5 text-xs text-amber-200/80">
                  Cóbralas o anula sus consumos antes de cerrar.
                </p>
              </div>
            </div>
          ) : (
            <div className="flex gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3.5 text-sm text-emerald-200">
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Todo pagado. Puedes cerrar la mesa.</span>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2 rounded-xl border border-line bg-canvas/50 p-3">
            <div>
              <p className="text-[11px] uppercase tracking-wide text-muted">Total</p>
              <p className="mt-0.5 text-sm font-semibold tabular-nums">S/ {sessionTotal.toFixed(2)}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wide text-muted">Pagado</p>
              <p className="mt-0.5 text-sm font-semibold tabular-nums">S/ {sessionPaid.toFixed(2)}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wide text-muted">Pendiente</p>
              <p className="mt-0.5 text-sm font-semibold tabular-nums text-amber-300">
                S/ {sessionRemaining.toFixed(2)}
              </p>
            </div>
          </div>

          <Field label="Motivo (opcional)" htmlFor="close-reason">
            <Textarea
              id="close-reason"
              value={closeReason}
              maxLength={300}
              rows={2}
              placeholder="Ej. Los clientes terminaron y se retiraron"
              onChange={(event) => setCloseReason(event.target.value)}
            />
          </Field>
        </div>
      </Dialog>

      {splitFiadoCheck && session ? (
        <SplitFiadoDialog
          key={splitFiadoCheck.id}
          check={splitFiadoCheck}
          items={session.orderItems}
          guests={session.guests}
          onClose={() => setSplitFiadoCheck(null)}
          onDone={() => {
            setSplitFiadoCheck(null);
            refreshAll();
            void queryClient.invalidateQueries({ queryKey: ['fiados'] });
            void queryClient.invalidateQueries({ queryKey: ['clientes'] });
          }}
        />
      ) : null}

      {optionTarget ? (
        <ProductOptionsDialog
          key={`${optionTarget.product.id}-${optionTarget.presentation?.id ?? 0}`}
          open={optionTarget !== null}
          productName={optionTarget.product.name}
          optionGroups={optionTarget.product.optionGroups ?? []}
          basePrice={
            optionTarget.presentation
              ? optionTarget.presentation.salePrice
              : optionTarget.product.salePrice
          }
          onClose={() => setOptionTarget(null)}
          onConfirm={(selection) => {
            addDraftVariant(optionTarget.product, optionTarget.presentation, selection);
            setOptionTarget(null);
          }}
        />
      ) : null}
    </div>
  );
}
