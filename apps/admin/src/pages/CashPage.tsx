import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarClock,
  Info,
  LockKeyhole,
  Printer,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  PERMISSIONS,
  type CashMovementType,
  type PaymentMethod,
} from '@vintia/shared';
import { DonutChart } from '../components/charts';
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
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { useAuthStore } from '../lib/auth-store';
import { formatDateTime, formatQty, formatTime } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import { printInternalTicket, type TicketData, type TicketPayment } from '../lib/ticket';
import type {
  CashCurrentResponse,
  CashMovementDetailResponse,
  CashMovementListResponse,
  CashMovementResponse,
  CashMovementSaleDetailResponse,
  CashRegisterResponse,
} from '../lib/types';

const PAYMENT_METHODS: Array<{ key: PaymentMethod; label: string; color: string }> = [
  { key: 'EFECTIVO', label: 'Efectivo', color: 'var(--color-accent)' },
  { key: 'TARJETA', label: 'Tarjeta', color: 'var(--color-info)' },
  { key: 'YAPE_PLIN', label: 'Yape / Plin', color: 'var(--color-secondary)' },
  { key: 'OTRO', label: 'Otro', color: 'var(--color-muted)' },
];

function amount(value: string | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function paymentMethodLabel(method: PaymentMethod): string {
  return PAYMENT_METHODS.find((item) => item.key === method)?.label ?? method;
}

function saleDetailTitle(sale: CashMovementSaleDetailResponse): string {
  if (sale.kind === 'MOSTRADOR') return `Venta de mostrador #${sale.checkId}`;
  if (sale.kind === 'FIADO') return `Abono de deuda · ${sale.checkLabel}`;
  return `Mesa ${sale.tableNumber ?? '-'} · ${sale.checkLabel}`;
}

function movementTicketData(detail: CashMovementDetailResponse): TicketData | null {
  const sale = detail.sale;
  if (!sale) return null;
  const movement = detail.movement;
  const kindLabel =
    sale.kind === 'MOSTRADOR' ? 'Mostrador' : sale.kind === 'FIADO' ? 'Abono fiado' : 'Mesa';
  const reference =
    sale.kind === 'MOSTRADOR'
      ? `Venta #${sale.checkId}`
      : sale.kind === 'FIADO'
        ? sale.checkLabel
        : [sale.tableNumber ? `Mesa ${sale.tableNumber}` : null, sale.checkLabel]
            .filter(Boolean)
            .join(' · ');
  const payments: TicketPayment[] = movement.payment
    ? [
        {
          label: paymentMethodLabel(movement.payment.method),
          amount: sale.paymentAmount,
          reference: movement.payment.reference,
        },
      ]
    : [];
  return {
    kindLabel,
    reference,
    dateText: formatDateTime(movement.createdAt),
    items: sale.items.map((line) => ({
      name: line.label,
      quantity: line.quantity,
      unitPrice: line.unitPrice ?? undefined,
      discountAmount: Number(line.discountTotal) > 0 ? line.discountTotal : undefined,
      lineTotal: line.lineTotal,
      notes:
        [line.optionsLabel, line.notes ? `Nota: ${line.notes}` : null]
          .filter(Boolean)
          .join(' · ') || undefined,
    })),
    total: sale.total,
    payments,
    footer: 'Ticket interno · No es comprobante de pago',
  };
}

export function CashPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const userSettings = useAuthStore((state) => state.user?.settings);
  const canView = can(PERMISSIONS.caja.movimientos.ver);
  const canOpen = can(PERMISSIONS.caja.apertura.ejecutar);
  const canClose = can(PERMISSIONS.caja.cierre.ejecutar);
  const canMove = can(PERMISSIONS.caja.movimientos.crear);

  const [initialAmount, setInitialAmount] = useState('');
  const [moveType, setMoveType] = useState<CashMovementType>('INGRESO');
  const [moveAmount, setMoveAmount] = useState('');
  const [moveConcept, setMoveConcept] = useState('');
  const [moveReason, setMoveReason] = useState('');
  const [countedAmount, setCountedAmount] = useState('');
  const [closingNote, setClosingNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [historyFrom, setHistoryFrom] = useState('');
  const [historyTo, setHistoryTo] = useState('');
  const [historyType, setHistoryType] = useState('');
  const [historyRegister, setHistoryRegister] = useState('');
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(10);
  const [movementsTab, setMovementsTab] = useState<'abierta' | 'historial'>('abierta');
  const [detailMovement, setDetailMovement] = useState<CashMovementResponse | null>(null);

  const currentQuery = useQuery({
    queryKey: ['cash', 'current'],
    queryFn: () => api<CashCurrentResponse>('/caja/actual'),
    enabled: canView,
    refetchInterval: 15_000,
  });
  const current = currentQuery.data;
  const register = current?.register ?? null;
  const invalidHistoryRange = Boolean(historyFrom && historyTo && historyFrom > historyTo);
  const historyParams = new URLSearchParams({
    page: String(historyPage),
    pageSize: String(historyPageSize),
  });
  if (historyFrom) historyParams.set('from', historyFrom);
  if (historyTo) historyParams.set('to', historyTo);
  if (historyType) historyParams.set('type', historyType);
  if (historyRegister) historyParams.set('cashRegisterId', historyRegister);
  const historyQuery = useQuery({
    queryKey: [
      'cash',
      'movements',
      historyFrom,
      historyTo,
      historyType,
      historyRegister,
      historyPage,
      historyPageSize,
    ],
    queryFn: () =>
      api<CashMovementListResponse>(`/caja/movimientos?${historyParams.toString()}`),
    enabled: canView && !invalidHistoryRange,
  });
  const detailMovementId = detailMovement?.id ?? null;
  const detailQuery = useQuery({
    queryKey: ['cash', 'movement-detail', detailMovementId],
    queryFn: () => {
      if (detailMovementId === null) throw new Error('Movimiento no seleccionado.');
      return api<CashMovementDetailResponse>(`/caja/movimientos/${detailMovementId}/detalle`);
    },
    enabled: canView && detailMovementId !== null,
  });

  const printDetailTicket = (): void => {
    const detail = detailQuery.data;
    if (!detail) return;
    const ticket = movementTicketData(detail);
    if (!ticket) {
      toast.info('Este movimiento no tiene una venta con productos para imprimir.');
      return;
    }
    try {
      printInternalTicket(ticket, userSettings ?? {});
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  const historyHasFilters = Boolean(historyFrom || historyTo || historyType || historyRegister);
  const historyTotal = historyQuery.data?.total ?? 0;
  const historyTotalPages = Math.max(1, Math.ceil(historyTotal / historyPageSize));
  const historyFromRow =
    historyTotal === 0 ? 0 : (historyPage - 1) * historyPageSize + 1;
  const historyToRow = Math.min(historyTotal, historyPage * historyPageSize);

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['cash'] });
  };

  const openMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      const parsed = Number(initialAmount);
      if (!Number.isFinite(parsed) || parsed < 0) throw new Error('Ingresa un monto inicial válido.');
      return api<CashRegisterResponse>('/caja/apertura', {
        method: 'POST',
        body: { initialAmount: parsed },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Caja abierta');
      setInitialAmount('');
      refresh();
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const moveMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      const parsed = Number(moveAmount);
      if (!Number.isFinite(parsed) || parsed <= 0) throw new Error('Ingresa un monto mayor a cero.');
      if (moveConcept.trim().length < 3) throw new Error('Indica el concepto (mínimo 3 caracteres).');
      if (moveReason.trim().length < 3) throw new Error('Indica el motivo (mínimo 3 caracteres).');
      return api('/caja/movimientos', {
        method: 'POST',
        body: {
          type: moveType,
          amount: parsed,
          concept: moveConcept.trim(),
          reason: moveReason.trim(),
        },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Movimiento registrado');
      setMoveAmount('');
      setMoveConcept('');
      setMoveReason('');
      refresh();
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const closeMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      const counted = Number(countedAmount);
      if (!Number.isFinite(counted) || counted < 0) throw new Error('Ingresa el monto contado.');
      return api<CashRegisterResponse>('/caja/cierre', {
        method: 'POST',
        body: {
          countedAmount: counted,
          closingNote: closingNote.trim() || null,
        },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: (closed) => {
      toast.success(`Caja cerrada. Diferencia: S/ ${closed.difference ?? '0.00'}`);
      setCountedAmount('');
      setClosingNote('');
      refresh();
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const expected = amount(register?.totals.expectedNow);
  const countedNumber = countedAmount.trim() === '' ? null : Number(countedAmount);
  const difference =
    countedNumber !== null && Number.isFinite(countedNumber) ? countedNumber - expected : null;
  const paymentItems = register
    ? PAYMENT_METHODS.map((method) => ({
        label: method.label,
        value: amount(register.totals.byPaymentMethod[method.key]),
        display: `S/ ${register.totals.byPaymentMethod[method.key]}`,
        color: method.color,
      }))
    : [];
  const paymentsTotal = paymentItems.reduce((sum, item) => sum + item.value, 0);

  return (
    <div>
      <PageHeader
        title="Caja"
        subtitle="Apertura, movimientos y cierre de caja."
        actions={
          canView ? (
            <Button
              variant="secondary"
              size="sm"
              loading={currentQuery.isFetching}
              onClick={() => {
                void currentQuery.refetch();
                void historyQuery.refetch();
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Actualizar
            </Button>
          ) : undefined
        }
      />

      {!canView ? (
        <EmptyState
          title="Sin permiso para ver la caja"
          description="Tu rol no incluye «Ver movimientos de caja»."
        />
      ) : null}
      {canView && currentQuery.isLoading ? <LoadingBlock label="Cargando caja…" /> : null}
      {canView && currentQuery.isError ? (
        <ErrorState
          message={errorMessage(currentQuery.error)}
          onRetry={() => void currentQuery.refetch()}
        />
      ) : null}

      {canView && current ? (
        current.open && register ? (
          <>
            <div
              className="mb-4 grid gap-4 xl:grid-cols-[1.25fr_1fr]"
              data-tour="cash-summary"
            >
              <Card className="overflow-hidden p-0">
                <div className="h-1.5 w-full bg-[var(--color-success)]" aria-hidden="true" />
                <div className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[var(--color-success)]/35 bg-[var(--color-success)]/12 text-[var(--color-success)]">
                        <Wallet className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="font-display text-xl font-semibold leading-none text-ink">
                            Caja abierta
                          </h2>
                          <Badge tone="success">En operación</Badge>
                        </div>
                        <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                          <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                          {formatDateTime(register.openedAt)} · {register.openedBy.name}
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                        Efectivo esperado
                      </p>
                      <p className="font-mono text-3xl font-bold leading-tight text-amber-300">
                        S/ {register.totals.expectedNow}
                      </p>
                    </div>
                  </div>

                  <div className="mt-5 grid gap-2.5 sm:grid-cols-3">
                    <div className="rounded-xl bg-canvas px-3.5 py-3">
                      <p className="text-[11px] uppercase tracking-wide text-muted">Monto inicial</p>
                      <p className="mt-0.5 font-mono text-lg font-semibold text-ink">
                        S/ {register.initialAmount}
                      </p>
                    </div>
                    <div className="rounded-xl bg-canvas px-3.5 py-3">
                      <p className="text-[11px] uppercase tracking-wide text-muted">
                        Ingreso total
                      </p>
                      <p className="mt-0.5 font-mono text-lg font-semibold text-[var(--color-success)]">
                        + S/ {register.totals.income}
                      </p>
                      <dl className="mt-2 space-y-1 border-t border-line/70 pt-2 text-[10px]">
                        {PAYMENT_METHODS.map((method) => (
                          <div
                            key={method.key}
                            className="flex items-center justify-between gap-2"
                          >
                            <dt className="truncate text-muted">{method.label}</dt>
                            <dd className="whitespace-nowrap font-mono font-semibold text-ink">
                              S/ {register.totals.incomeByMethod[method.key]}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                    <div className="rounded-xl bg-canvas px-3.5 py-3">
                      <p className="text-[11px] uppercase tracking-wide text-muted">Egresos</p>
                      <p className="mt-0.5 font-mono text-lg font-semibold text-[var(--color-danger)]">
                        − S/ {register.totals.expense}
                      </p>
                      <p className="text-[10px] text-muted">Salidas manuales</p>
                    </div>
                  </div>
                </div>
              </Card>

              <Card>
                <h2 className="font-display mb-4 flex items-center gap-2 text-base font-semibold text-ink">
                  <TrendingUp className="h-4 w-4 text-accent" aria-hidden="true" />
                  Cobros por medio
                </h2>
                <DonutChart
                  items={paymentItems}
                  centerLabel="Cobros"
                  centerValue={`S/ ${paymentsTotal.toFixed(2)}`}
                  ariaLabel="Cobros por medio de pago de la caja abierta"
                />
              </Card>
            </div>

            <div className="mb-4 grid gap-4 lg:grid-cols-2">
              {canMove ? (
                <Card data-tour="cash-movement-form">
                  <h2 className="font-display mb-4 text-base font-semibold text-ink">
                    Registrar movimiento
                  </h2>
                  <div
                    role="group"
                    aria-label="Tipo de movimiento"
                    className="mb-4 grid grid-cols-2 gap-2"
                  >
                    {(['INGRESO', 'EGRESO'] as const).map((option) => {
                      const active = moveType === option;
                      const isIncome = option === 'INGRESO';
                      return (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setMoveType(option)}
                          className={`flex h-11 items-center justify-center gap-2 rounded-xl border text-sm font-semibold transition-colors ${
                            active
                              ? isIncome
                                ? 'border-[var(--color-success)]/45 bg-[var(--color-success)]/12 text-[var(--color-success)]'
                                : 'border-[var(--color-danger)]/45 bg-[var(--color-danger)]/12 text-[var(--color-danger)]'
                              : 'border-line bg-canvas text-muted hover:text-ink'
                          }`}
                        >
                          {isIncome ? (
                            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <ArrowDownLeft className="h-4 w-4" aria-hidden="true" />
                          )}
                          {isIncome ? 'Ingreso' : 'Egreso'}
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Monto (S/)" htmlFor="cash-move-amount">
                      <Input
                        id="cash-move-amount"
                        type="number"
                        step="0.01"
                        min="0"
                        value={moveAmount}
                        onChange={(e) => setMoveAmount(e.target.value)}
                      />
                    </Field>
                    <Field label="Concepto" htmlFor="cash-move-concept">
                      <Input
                        id="cash-move-concept"
                        value={moveConcept}
                        maxLength={120}
                        onChange={(e) => setMoveConcept(e.target.value)}
                      />
                    </Field>
                    <Field label="Motivo" htmlFor="cash-move-reason" className="sm:col-span-2">
                      <Input
                        id="cash-move-reason"
                        value={moveReason}
                        maxLength={300}
                        onChange={(e) => setMoveReason(e.target.value)}
                      />
                    </Field>
                  </div>
                  <div className="mt-4">
                    <Button
                      className="w-full sm:w-auto"
                      loading={moveMutation.isPending}
                      onClick={() => moveMutation.mutate()}
                    >
                      Registrar movimiento
                    </Button>
                  </div>
                </Card>
              ) : null}

              {canClose ? (
                <Card>
                  <h2 className="font-display mb-4 flex items-center gap-2 text-base font-semibold text-ink">
                    <LockKeyhole className="h-4 w-4 text-accent" aria-hidden="true" />
                    Cierre de caja
                  </h2>
                  <div className="mb-4 grid grid-cols-3 gap-2">
                    <div className="rounded-xl bg-canvas px-2.5 py-2.5 text-center">
                      <p className="text-[10px] uppercase tracking-wide text-muted">Esperado</p>
                      <p className="mt-0.5 font-mono text-sm font-semibold text-amber-300">
                        S/ {register.totals.expectedNow}
                      </p>
                    </div>
                    <div className="rounded-xl bg-canvas px-2.5 py-2.5 text-center">
                      <p className="text-[10px] uppercase tracking-wide text-muted">Contado</p>
                      <p className="mt-0.5 font-mono text-sm font-semibold text-ink">
                        {countedNumber !== null && Number.isFinite(countedNumber)
                          ? `S/ ${countedNumber.toFixed(2)}`
                          : '—'}
                      </p>
                    </div>
                    <div className="rounded-xl bg-canvas px-2.5 py-2.5 text-center">
                      <p className="text-[10px] uppercase tracking-wide text-muted">Diferencia</p>
                      <p
                        className={`mt-0.5 font-mono text-sm font-semibold ${
                          difference === null
                            ? 'text-muted'
                            : Math.abs(difference) < 0.005
                              ? 'text-[var(--color-success)]'
                              : difference < 0
                                ? 'text-[var(--color-danger)]'
                                : 'text-amber-300'
                        }`}
                      >
                        {difference === null
                          ? '—'
                          : `${difference > 0 ? '+' : ''}S/ ${difference.toFixed(2)}`}
                      </p>
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Monto contado en efectivo (S/)" htmlFor="cash-counted">
                      <Input
                        id="cash-counted"
                        type="number"
                        step="0.01"
                        min="0"
                        value={countedAmount}
                        onChange={(e) => setCountedAmount(e.target.value)}
                      />
                    </Field>
                    <Field label="Nota de cierre (opcional)" htmlFor="cash-note">
                      <Input
                        id="cash-note"
                        value={closingNote}
                        maxLength={300}
                        onChange={(e) => setClosingNote(e.target.value)}
                      />
                    </Field>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                    <p className="text-[11px] text-muted">
                      Cierra las mesas abiertas antes de cerrar caja.
                    </p>
                    <Button
                      variant="danger"
                      loading={closeMutation.isPending}
                      onClick={() => closeMutation.mutate()}
                    >
                      <LockKeyhole className="h-4 w-4" aria-hidden="true" />
                      Cerrar caja
                    </Button>
                  </div>
                </Card>
              ) : null}
            </div>

            {formError ? (
              <p
                role="alert"
                className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200"
              >
                {formError}
              </p>
            ) : null}
          </>
        ) : (
          <div className="grid gap-4 lg:grid-cols-[1fr_420px] lg:items-start">
            <Card className="flex min-h-64 flex-col items-center justify-center p-8 text-center">
              <span className="flex h-16 w-16 items-center justify-center rounded-2xl border border-line bg-panel text-muted">
                <Wallet className="h-7 w-7" aria-hidden="true" />
              </span>
              <h2 className="font-display mt-4 text-2xl font-semibold text-ink">
                Caja cerrada
              </h2>
              <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted">
                Abre la caja para registrar cobros, ingresos y egresos del turno.
              </p>
            </Card>

            {canOpen ? (
              <Card className="border-accent/35" data-tour="cash-open-form">
                <h2 className="font-display mb-4 flex items-center gap-2 text-lg font-semibold text-ink">
                  <Wallet className="h-4 w-4 text-accent" aria-hidden="true" />
                  Abrir caja
                </h2>
                <Field label="Monto inicial en efectivo (S/)" htmlFor="cash-initial">
                  <Input
                    id="cash-initial"
                    type="number"
                    step="0.01"
                    min="0"
                    autoFocus
                    value={initialAmount}
                    onChange={(e) => setInitialAmount(e.target.value)}
                  />
                </Field>
                {formError ? (
                  <p role="alert" className="mt-3 text-sm text-red-300">
                    {formError}
                  </p>
                ) : null}
                <Button
                  className="mt-4 w-full"
                  loading={openMutation.isPending}
                  onClick={() => openMutation.mutate()}
                >
                  Abrir caja
                </Button>
                <p className="mt-3 text-center text-[11px] text-muted">
                  Necesitas tu asistencia abierta para iniciar.
                </p>
              </Card>
            ) : null}
          </div>
        )
      ) : null}

      {canView ? (
        <section className={current?.open && register ? 'mt-4' : 'mt-7'}>
          {current?.open && register ? (
            <div className="mb-3 flex flex-wrap items-center gap-2" data-tour="cash-movements">
              <Button
                size="sm"
                variant={movementsTab === 'abierta' ? 'primary' : 'secondary'}
                onClick={() => setMovementsTab('abierta')}
              >
                <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
                Caja abierta
                <span className="rounded-full bg-black/10 px-1.5 text-[10px] font-semibold">
                  {current.movements.length}
                </span>
              </Button>
              <Button
                size="sm"
                variant={movementsTab === 'historial' ? 'primary' : 'secondary'}
                onClick={() => setMovementsTab('historial')}
              >
                Historial de movimientos
                {historyQuery.data ? (
                  <span className="rounded-full bg-black/10 px-1.5 text-[10px] font-semibold">
                    {historyTotal}
                  </span>
                ) : null}
              </Button>
            </div>
          ) : (
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-ink">
                Historial de movimientos
              </h2>
              {historyQuery.data ? <Badge>{historyTotal}</Badge> : null}
            </div>
          )}

          {current?.open && register && movementsTab === 'abierta' ? (
            current.movements.length === 0 ? (
              <EmptyState
                title="Sin movimientos"
                description="Los cobros y movimientos manuales aparecerán aquí."
              />
            ) : (
              <MovementList movements={current.movements} onViewDetail={setDetailMovement} />
            )
          ) : (
            <>
            <Card className="mb-4 p-3 sm:p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
              <div className="w-full sm:w-auto">
                <p className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
                  Rango de fechas
                </p>
                <DateRangePicker
                  from={historyFrom}
                  to={historyTo}
                  onChange={(next) => {
                    setHistoryFrom(next.from);
                    setHistoryTo(next.to);
                    setHistoryPage(1);
                  }}
                />
              </div>
              <div className="w-full sm:w-40">
                <label
                  htmlFor="cash-type"
                  className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted"
                >
                  Tipo
                </label>
                <Select
                  id="cash-type"
                  value={historyType}
                  onChange={(event) => {
                    setHistoryType(event.target.value);
                    setHistoryPage(1);
                  }}
                >
                  <option value="">Todos</option>
                  <option value="INGRESO">Ingresos</option>
                  <option value="EGRESO">Egresos</option>
                </Select>
              </div>
              <div className="w-full sm:w-48">
                <label
                  htmlFor="cash-register"
                  className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted"
                >
                  Caja
                </label>
                <Select
                  id="cash-register"
                  value={historyRegister}
                  onChange={(event) => {
                    setHistoryRegister(event.target.value);
                    setHistoryPage(1);
                  }}
                >
                  <option value="">Todas</option>
                  {register ? (
                    <option value={String(register.id)}>
                      Caja abierta N.° {register.id}
                    </option>
                  ) : null}
                  {historyRegister &&
                  !(register && String(register.id) === historyRegister) ? (
                    <option value={historyRegister}>Caja N.° {historyRegister}</option>
                  ) : null}
                </Select>
              </div>
              {historyHasFilters ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setHistoryFrom('');
                    setHistoryTo('');
                    setHistoryType('');
                    setHistoryRegister('');
                    setHistoryPage(1);
                  }}
                >
                  Limpiar filtros
                </Button>
              ) : null}
            </div>
            {invalidHistoryRange ? (
              <p role="alert" className="mt-3 text-sm text-red-300">
                La fecha «Desde» no puede ser posterior a «Hasta».
              </p>
            ) : null}
          </Card>

          {historyQuery.isLoading ? <LoadingBlock /> : null}
          {historyQuery.isError ? (
            <ErrorState
              message={errorMessage(historyQuery.error)}
              onRetry={() => void historyQuery.refetch()}
            />
          ) : null}
          {!invalidHistoryRange &&
          historyQuery.data &&
          historyQuery.data.items.length === 0 ? (
            <EmptyState
              title={
                historyHasFilters ? 'Sin movimientos con esos filtros' : 'Sin movimientos'
              }
              description={
                historyHasFilters
                  ? 'Prueba con otro rango de fechas, tipo o caja.'
                  : 'Los movimientos de caja aparecerán aquí.'
              }
            />
          ) : null}
          {historyQuery.data && historyQuery.data.items.length > 0 ? (
            <>
              <MovementList
                movements={historyQuery.data.items}
                showRegister
                onViewDetail={setDetailMovement}
              />
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-xs text-muted">
                    Mostrando {historyFromRow}–{historyToRow} de {historyTotal} · página{' '}
                    {historyPage} de {historyTotalPages}
                  </p>
                  <label className="inline-flex items-center gap-2 text-xs text-muted">
                    Mostrar
                    <Select
                      aria-label="Movimientos por página"
                      className="h-8 w-20 py-1 text-xs"
                      value={historyPageSize}
                      onChange={(event) => {
                        setHistoryPageSize(Number(event.target.value));
                        setHistoryPage(1);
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
                    disabled={historyPage <= 1}
                    onClick={() => setHistoryPage((currentPage) => Math.max(1, currentPage - 1))}
                  >
                    Anterior
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={historyPage >= historyTotalPages}
                    onClick={() =>
                      setHistoryPage((currentPage) =>
                        Math.min(historyTotalPages, currentPage + 1),
                      )
                    }
                  >
                    Siguiente
                  </Button>
                </div>
              </div>
            </>
          ) : null}
            </>
          )}
        </section>
      ) : null}

      <Dialog
        open={detailMovement !== null}
        onOpenChange={(open) => {
          if (!open) setDetailMovement(null);
        }}
        title="Detalle de la venta"
        description={
          detailMovement
            ? `${detailMovement.concept} · ${formatDateTime(detailMovement.createdAt)}`
            : undefined
        }
        wide
        footer={
          <>
            {detailQuery.data?.sale ? (
              <Button variant="secondary" onClick={printDetailTicket}>
                <Printer className="h-4 w-4" aria-hidden="true" />
                Imprimir ticket interno
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => setDetailMovement(null)}>
              Cerrar
            </Button>
          </>
        }
      >
        {detailQuery.isLoading ? <LoadingBlock label="Cargando detalle…" /> : null}
        {detailQuery.isError ? (
          <ErrorState
            message={errorMessage(detailQuery.error)}
            onRetry={() => void detailQuery.refetch()}
          />
        ) : null}
        {detailQuery.data ? (
          detailQuery.data.sale ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-line bg-canvas/50 p-3.5">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">
                    {saleDetailTitle(detailQuery.data.sale)}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {detailQuery.data.movement.payment ? (
                      <Badge tone="info">
                        {paymentMethodLabel(detailQuery.data.movement.payment.method)}
                      </Badge>
                    ) : null}
                    <span className="text-xs text-muted">
                      {detailQuery.data.sale.items.length} producto
                      {detailQuery.data.sale.items.length === 1 ? '' : 's'}
                    </span>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-[11px] uppercase tracking-wide text-muted">
                    Pagado en esta operación
                  </p>
                  <p className="font-mono text-xl font-semibold text-[var(--color-success)]">
                    S/ {detailQuery.data.sale.paymentAmount}
                  </p>
                  <p className="text-[11px] text-muted">
                    Total venta S/ {detailQuery.data.sale.total}
                  </p>
                </div>
              </div>

              {detailQuery.data.sale.items.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-sm text-muted">
                  Esta venta no tiene productos registrados.
                </p>
              ) : (
                <ul className="divide-y divide-line rounded-xl border border-line">
                  {detailQuery.data.sale.items.map((line) => (
                    <li
                      key={line.key}
                      className="flex items-start justify-between gap-3 px-3.5 py-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink">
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
                          <p className="mt-0.5 text-xs text-muted">{line.optionsLabel}</p>
                        ) : null}
                        {line.notes ? (
                          <p className="mt-0.5 text-xs text-muted">Nota: {line.notes}</p>
                        ) : null}
                        {line.unitPrice ? (
                          <p className="mt-0.5 text-xs text-muted">
                            S/ {line.unitPrice} c/u
                            {line.discountTotal !== '0.00'
                              ? ` · Descuento -S/ ${line.discountTotal}`
                              : ''}
                          </p>
                        ) : null}
                      </div>
                      <p className="shrink-0 font-mono text-sm font-semibold text-ink">
                        S/ {line.lineTotal}
                      </p>
                    </li>
                  ))}
                </ul>
              )}

              <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-canvas/50 px-3.5 py-3 text-sm">
                <span className="text-muted">Total de la venta</span>
                <span className="font-mono font-semibold text-ink">
                  S/ {detailQuery.data.sale.total}
                </span>
              </div>
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-sm text-muted">
              Este movimiento no tiene una venta con productos asociada.
            </p>
          )
        ) : null}
      </Dialog>
    </div>
  );
}

function MovementList({
  movements,
  showRegister = false,
  onViewDetail,
}: {
  movements: CashMovementListResponse['items'];
  showRegister?: boolean;
  onViewDetail: (movement: CashMovementResponse) => void;
}): React.JSX.Element {
  return (
    <Card className="overflow-hidden p-0 sm:p-0">
      <div className="table-scroll scrollbar-thin min-w-0">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-line bg-canvas/50 text-[10px] uppercase tracking-wide text-muted">
              <th className="px-3 py-2 font-semibold">Tipo</th>
              <th className="px-3 py-2 font-semibold">Concepto</th>
              <th className="px-3 py-2 font-semibold">Fecha / usuario</th>
              {showRegister ? <th className="px-3 py-2 font-semibold">Caja</th> : null}
              <th className="px-3 py-2 text-right font-semibold">Monto</th>
              <th className="px-3 py-2 text-right font-semibold">Detalle</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {movements.map((movement: CashMovementResponse) => {
              const isIncome = movement.type === 'INGRESO';
              return (
                <tr key={movement.id} className="align-top">
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <span
                      className={`inline-flex items-center gap-1.5 font-medium ${
                        isIncome ? 'text-[var(--color-success)]' : 'text-[var(--color-danger)]'
                      }`}
                    >
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${
                          isIncome
                            ? 'bg-[var(--color-success)]/12 text-[var(--color-success)]'
                            : 'bg-[var(--color-danger)]/12 text-[var(--color-danger)]'
                        }`}
                        aria-hidden="true"
                      >
                        {isIncome ? (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        ) : (
                          <ArrowDownLeft className="h-3.5 w-3.5" />
                        )}
                      </span>
                      {isIncome ? 'Ingreso' : 'Egreso'}
                    </span>
                  </td>
                  <td className="max-w-[440px] px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="truncate font-medium text-ink" title={movement.concept}>
                        {movement.concept}
                      </p>
                      {movement.payment ? (
                        <Badge tone="info">{movement.payment.method}</Badge>
                      ) : null}
                    </div>
                    {movement.reason ? (
                      <p
                        className="mt-0.5 truncate text-[11px] text-muted"
                        title={movement.reason}
                      >
                        Motivo: {movement.reason}
                      </p>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <p className="font-mono text-[11px] text-ink">
                      {showRegister
                        ? formatDateTime(movement.createdAt)
                        : formatTime(movement.createdAt)}
                    </p>
                    <p className="text-[11px] text-muted">{movement.createdBy.name}</p>
                  </td>
                  {showRegister ? (
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-muted">
                      Caja N.° {movement.cashRegisterId}
                    </td>
                  ) : null}
                  <td
                    className={`whitespace-nowrap px-3 py-2.5 text-right font-mono font-semibold ${
                      isIncome ? 'text-[var(--color-success)]' : 'text-[var(--color-danger)]'
                    }`}
                  >
                    {isIncome ? '+' : '−'} S/ {movement.amount}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right">
                    {movement.payment ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => onViewDetail(movement)}
                      >
                        <Info className="h-3.5 w-3.5" aria-hidden="true" />
                        Ver información
                      </Button>
                    ) : (
                      <span className="text-[11px] text-muted">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
