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
import { PERMISSIONS, type PaymentMethod } from '@vintia/shared';
import { OrderActions } from '../components/OrderActions';
import { RouteHelpButton } from '../components/RouteHelpButton';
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
  Select,
  Textarea,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { useAuthStore } from '../lib/auth-store';
import { cn } from '../lib/cn';
import { formatDateTime, formatTime } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import { normalizeSearch } from '../lib/search';
import { useDebouncedValue } from '../lib/use-debounced-value';
import type {
  CheckResponse,
  OrderItemResponse,
  ProductListResponse,
  ProductResponse,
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

function checkTone(status: CheckResponse['status']): 'success' | 'info' | 'neutral' {
  if (status === 'PAGADA') return 'success';
  if (status === 'ABIERTA') return 'info';
  return 'neutral';
}

function checkLabel(check: CheckResponse): string {
  return check.label ?? `Cuenta N.° ${check.id}`;
}

function tableStatusBadge(table: TableResponse): {
  label: string;
  tone: 'success' | 'accent' | 'info' | 'neutral';
} {
  if (!table.isActive || table.status === 'INACTIVA') return { label: 'Inactiva', tone: 'neutral' };
  if (table.status === 'POR_COBRAR') return { label: 'Por cobrar', tone: 'info' };
  if (table.status === 'OCUPADA' || table.activeSession) return { label: 'Ocupada', tone: 'accent' };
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
    <div className="rounded-2xl border border-line bg-surface/90 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</p>
          <p className="font-mono mt-1 truncate text-2xl font-semibold tracking-tight text-ink">
            {value}
          </p>
        </div>
        <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', tone)}>
          {icon}
        </span>
      </div>
      {hint ? (
        <p className="mt-1.5 truncate text-[11px] text-muted" title={hint}>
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
      name: string;
      salePrice: string;
      stock: number;
      quantity: number;
      notes: string;
    }>
  >([]);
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
  const [payError, setPayError] = useState<string | null>(null);

  const [splitCheck, setSplitCheck] = useState<CheckResponse | null>(null);
  const [splitLabel, setSplitLabel] = useState('');

  const [moveFromCheck, setMoveFromCheck] = useState<CheckResponse | null>(null);
  const [moveTargetId, setMoveTargetId] = useState('');
  const [moveItemIds, setMoveItemIds] = useState<number[]>([]);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeReason, setCloseReason] = useState('');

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
      const target =
        sessionOpenChecks.find((check) => String(check.id) === orderCheckId) ??
        sessionOpenChecks[0];
      if (!target) throw new Error('La sesión no tiene una cuenta abierta.');
      return api(`/sesiones/${session.id}/pedidos`, {
        method: 'POST',
        body: {
          checkId: target.id,
          items: draftItems.map((item) => ({
            productId: item.productId,
            quantity: item.quantity,
            notes: item.notes.trim() || null,
          })),
        },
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
      return api<CheckResponse>(`/cuentas/${payCheck.id}/cobrar`, {
        method: 'POST',
        body: {
          method: payMethod,
          amount,
          reference: payReference.trim() || null,
        },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Cobro registrado');
      setPayCheck(null);
      setPayAmount('');
      setPayReference('');
      setPayError(null);
      refreshAll();
    },
    onError: (error) => setPayError(errorMessage(error)),
  });

  const splitMutation = useMutation({
    mutationFn: async () => {
      if (!splitCheck) throw new Error('Cuenta no seleccionada.');
      return api<CheckResponse>(`/cuentas/${splitCheck.id}/dividir`, {
        method: 'POST',
        body: { label: splitLabel.trim() || null },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Cuenta dividida');
      setSplitCheck(null);
      setSplitLabel('');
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
      return api('/cuentas/mover-items', {
        method: 'POST',
        body: {
          fromCheckId: moveFromCheck.id,
          toCheckId: numericTarget,
          orderItemIds: moveItemIds,
        },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Ítems movidos');
      setMoveFromCheck(null);
      setMoveItemIds([]);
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
  const targetCheckId =
    openChecks.find((check) => String(check.id) === orderCheckId)?.id ?? openChecks[0]?.id ?? null;
  const movableItems = moveFromCheck
    ? orderItems.filter(
        (item) => item.checkId === moveFromCheck.id && item.status !== 'ANULADO',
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
  const draftCount = draftItems.reduce((sum, item) => sum + item.quantity, 0);
  const estimatedTotal = draftItems.reduce(
    (sum, item) => sum + Number(item.salePrice) * item.quantity,
    0,
  );

  const addDraftProduct = (product: ProductResponse): void => {
    const stock = Number(product.stock.quantity);
    if (stock <= 0) return;
    setDraftItems((current) => {
      const existing = current.find((item) => item.productId === product.id);
      if (existing) {
        return current.map((item) =>
          item.productId === product.id
            ? { ...item, quantity: Math.min(stock, item.quantity + 1) }
            : item,
        );
      }
      return [
        ...current,
        {
          productId: product.id,
          name: product.name,
          salePrice: product.salePrice,
          stock,
          quantity: 1,
          notes: '',
        },
      ];
    });
    setOrderError(null);
  };

  const setDraftQuantity = (productId: number, quantity: number): void => {
    setDraftItems((current) =>
      current.map((item) =>
        item.productId === productId
          ? { ...item, quantity: Math.max(1, Math.min(item.stock, quantity)) }
          : item,
      ),
    );
  };

  const setDraftNotes = (productId: number, notes: string): void => {
    setDraftItems((current) =>
      current.map((item) => (item.productId === productId ? { ...item, notes } : item)),
    );
  };

  const removeDraftItem = (productId: number): void => {
    setDraftItems((current) => current.filter((item) => item.productId !== productId));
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

  const renderOrderCard = (item: OrderItemResponse): React.JSX.Element => {
    const itemCheck = checks.find((check) => check.id === item.checkId);
    const isFinished = item.status === 'ENTREGADO' || item.status === 'ANULADO';
    return (
      <article
        key={item.id}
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
              {item.quantity}×
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold text-ink">{item.product.name}</p>
                <Badge tone={ORDER_STATUS_TONE[item.status]}>
                  {ORDER_STATUS_LABEL[item.status]}
                </Badge>
              </div>
              <p className="mt-1 text-xs text-muted">
                {formatTime(item.createdAt)} ·{' '}
                {itemCheck ? checkLabel(itemCheck) : `Cuenta N.° ${item.checkId}`} ·{' '}
                <span className="font-semibold text-slate-300">S/ {item.lineTotal}</span>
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
            <OrderActions item={item} />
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
                        {item.quantity} × {item.name}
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
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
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
              value={String(activeOrders.length)}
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
            <div className="order-2 space-y-5 xl:order-1">
              {canRegisterOrder && openChecks.length > 0 ? (
                <Card className="overflow-hidden p-0">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/10 text-accent">
                        <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <h2 className="text-sm font-semibold text-ink">Registrar pedido</h2>
                    </div>
                    <div className="flex items-center gap-2">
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
                        {draftCount} ítem{draftCount === 1 ? '' : 's'}
                      </Badge>
                    </div>
                  </div>

                  <div className="grid gap-4 px-5 py-4 lg:grid-cols-[minmax(0,1fr)_270px]">
                    <div className="space-y-3">
                      <div className="relative">
                        <Search
                          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                          aria-hidden="true"
                        />
                        <Input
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
                            'rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors',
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
                                'rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors',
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
                          {filteredProducts.map((product) => {
                            const stock = Number(product.stock.quantity);
                            const inDraft = draftItems.find(
                              (item) => item.productId === product.id,
                            );
                            const outOfStock = stock <= 0;
                            const reachedMax = inDraft ? inDraft.quantity >= stock : false;
                            return (
                              <li key={product.id}>
                                <button
                                  type="button"
                                  disabled={outOfStock || reachedMax}
                                  onClick={() => addDraftProduct(product)}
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
                                      <span className="truncate text-sm font-medium text-ink">
                                        {product.name}
                                      </span>
                                      {inDraft ? (
                                        <span className="rounded-full bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                                          ×{inDraft.quantity}
                                        </span>
                                      ) : null}
                                    </span>
                                    <span className="mt-0.5 block truncate text-[11px] text-muted">
                                      {[product.brand?.name, product.category.name]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </span>
                                  </span>
                                  <span className="shrink-0 text-right">
                                    <span className="block text-sm font-semibold tabular-nums text-ink">
                                      S/ {product.salePrice}
                                    </span>
                                    <span
                                      className={cn(
                                        'mt-0.5 block text-[10px] font-semibold',
                                        outOfStock
                                          ? 'text-rose-300'
                                          : stock <= 5
                                            ? 'text-amber-300'
                                            : 'text-muted',
                                      )}
                                    >
                                      {outOfStock ? 'Agotado' : `Stock ${stock}`}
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
                              key={item.productId}
                              className="rounded-xl border border-line bg-surface/80 p-2.5"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="truncate text-xs font-semibold text-ink">
                                    {item.name}
                                  </p>
                                  <p className="mt-0.5 text-[11px] text-muted">
                                    S/ {item.salePrice} c/u
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  aria-label={`Quitar ${item.name} del pedido`}
                                  onClick={() => removeDraftItem(item.productId)}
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
                                    disabled={item.quantity <= 1}
                                    onClick={() =>
                                      setDraftQuantity(item.productId, item.quantity - 1)
                                    }
                                    className="flex h-full w-8 items-center justify-center text-muted transition-colors hover:text-ink disabled:opacity-35"
                                  >
                                    <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                  <span className="w-7 text-center text-xs font-semibold tabular-nums text-ink">
                                    {item.quantity}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Agregar una unidad de ${item.name}`}
                                    disabled={item.quantity >= item.stock}
                                    onClick={() =>
                                      setDraftQuantity(item.productId, item.quantity + 1)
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
                                  setDraftNotes(item.productId, event.target.value)
                                }
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="space-y-3 border-t border-line px-5 py-4">
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end">
                      <Field label="Cuenta destino" htmlFor="order-check">
                        <Select
                          id="order-check"
                          value={targetCheckId ? String(targetCheckId) : ''}
                          onChange={(event) => setOrderCheckId(event.target.value)}
                        >
                          {openChecks.map((check) => (
                            <option key={check.id} value={check.id}>
                              {checkLabel(check)} · S/ {check.total}
                            </option>
                          ))}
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

              <section>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-ink">Pedidos de la sesión</h2>
                  {activeOrders.length > 0 ? (
                    <Badge tone="accent">{activeOrders.length} en curso</Badge>
                  ) : null}
                </div>

                {orderItems.length === 0 ? (
                  <EmptyState
                    title="Sin pedidos"
                    description="Los pedidos aparecerán aquí."
                  />
                ) : (
                  <div className="space-y-4">
                    {activeOrders.length > 0 ? (
                      <div className="space-y-2.5">{activeOrders.map(renderOrderCard)}</div>
                    ) : null}
                    {finishedOrders.length > 0 ? (
                      <div>
                        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
                          Finalizados · {finishedOrders.length}
                        </p>
                        <div className="space-y-2.5">{finishedOrders.map(renderOrderCard)}</div>
                      </div>
                    ) : null}
                  </div>
                )}
              </section>
            </div>

            <aside className="order-1 space-y-3 xl:order-2">
              <h2 className="text-base font-semibold text-ink">Cuentas</h2>
              {checks.length === 0 ? (
                <EmptyState title="La sesión no tiene cuentas" />
              ) : (
                checks.map((check) => {
                  const canSplit =
                    can(PERMISSIONS.mesas.cuentas.dividir) && check.status === 'ABIERTA';
                  const canPay =
                    can(PERMISSIONS.mesas.cuentas.cobrar) &&
                    check.status === 'ABIERTA' &&
                    Number(check.remaining) > 0;
                  const canMoveItems =
                    can(PERMISSIONS.mesas.cuentas.moverItems) &&
                    check.status === 'ABIERTA' &&
                    checks.length > 1 &&
                    !checksWithPayments.has(check.id);
                  const totalNumber = Number(check.total);
                  const paidNumber = Number(check.paidAmount);
                  const paidRatio =
                    totalNumber > 0 ? Math.min(1, Math.max(0, paidNumber / totalNumber)) : 0;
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
                            {check.itemCount} ítem{check.itemCount === 1 ? '' : 's'}
                            {check.guest ? ` · ${check.guest.alias}` : ''}
                          </p>
                        </div>
                        <Badge tone={checkTone(check.status)}>
                          {CHECK_STATUS_LABEL[check.status]}
                        </Badge>
                      </div>

                      <div className="mt-3 rounded-xl border border-line bg-canvas/50 p-3.5">
                        <div className="flex items-end justify-between gap-3">
                          <div>
                            <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
                              Total
                            </p>
                            <p className="mt-0.5 text-xl font-semibold tabular-nums text-ink">
                              S/ {check.total}
                            </p>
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

                      {canPay || canSplit || canMoveItems ? (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {canPay ? (
                            <Button
                              size="sm"
                              className="flex-1"
                              onClick={() => {
                                setPayCheck(check);
                                setPayMethod('EFECTIVO');
                                setPayAmount(check.remaining);
                                setPayReference('');
                                setPayError(null);
                              }}
                            >
                              <Banknote className="h-3.5 w-3.5" aria-hidden="true" />
                              Cobrar
                            </Button>
                          ) : null}
                          {canSplit ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                setSplitCheck(check);
                                setSplitLabel('');
                              }}
                            >
                              <SplitSquareHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                              Dividir
                            </Button>
                          ) : null}
                          {canMoveItems ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                setMoveFromCheck(check);
                                setMoveItemIds([]);
                                setMoveTargetId('');
                                setMoveError(null);
                              }}
                            >
                              <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" />
                              Mover ítems
                            </Button>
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
        open={splitCheck !== null}
        onOpenChange={(open) => {
          if (!open) setSplitCheck(null);
        }}
        title="Dividir cuenta"
        description="Crea una cuenta vacía y luego mueve ítems."
        footer={
          <>
            <Button variant="secondary" onClick={() => setSplitCheck(null)}>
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
            <div className="flex gap-2.5 rounded-xl border border-sky-500/25 bg-sky-500/10 p-3 text-xs text-sky-200">
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Después podrás pasarle productos con «Mover ítems».</span>
            </div>
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={moveFromCheck !== null}
        onOpenChange={(open) => {
          if (!open) setMoveFromCheck(null);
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
            <Button variant="secondary" onClick={() => setMoveFromCheck(null)}>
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
                  return (
                    <li key={item.id}>
                      <label
                        className={cn(
                          'flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 text-sm transition-colors',
                          selected
                            ? 'border-accent/60 bg-accent/[0.06]'
                            : 'border-line bg-canvas/40 hover:bg-panel/50',
                        )}
                      >
                        <input
                          type="checkbox"
                          className="mt-1 h-4 w-4 accent-amber-500"
                          checked={selected}
                          onChange={(event) =>
                            setMoveItemIds((current) =>
                              event.target.checked
                                ? [...current, item.id]
                                : current.filter((id) => id !== item.id),
                            )
                          }
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium text-ink">
                              {item.product.name} × {item.quantity}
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
    </div>
  );
}
