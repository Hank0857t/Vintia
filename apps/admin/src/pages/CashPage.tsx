import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  PERMISSIONS,
  type CashMovementType,
  type PaymentMethod,
} from '@vintia/shared';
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
import { formatDateTime } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import type {
  CashCurrentResponse,
  CashMovementListResponse,
  CashRegisterResponse,
} from '../lib/types';

const METHODS: PaymentMethod[] = ['EFECTIVO', 'TARJETA', 'YAPE_PLIN', 'OTRO'];

export function CashPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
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

  const currentQuery = useQuery({
    queryKey: ['cash', 'current'],
    queryFn: () => api<CashCurrentResponse>('/caja/actual'),
    enabled: canView,
    refetchInterval: 15_000,
  });
  const historyQuery = useQuery({
    queryKey: ['cash', 'movements'],
    queryFn: () => api<CashMovementListResponse>('/caja/movimientos?page=1&pageSize=25'),
    enabled: canView,
  });

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['cash'] });
  };

  const openMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      const amount = Number(initialAmount);
      if (!Number.isFinite(amount) || amount < 0) throw new Error('Ingresa un monto inicial válido.');
      return api<CashRegisterResponse>('/caja/apertura', {
        method: 'POST',
        body: { initialAmount: amount },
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
      const amount = Number(moveAmount);
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('Ingresa un monto mayor a cero.');
      if (moveConcept.trim().length < 3) throw new Error('Indica el concepto (mínimo 3 caracteres).');
      if (moveReason.trim().length < 3) throw new Error('Indica el motivo (mínimo 3 caracteres).');
      return api('/caja/movimientos', {
        method: 'POST',
        body: {
          type: moveType,
          amount,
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

  const current = currentQuery.data;
  const register = current?.register ?? null;

  return (
    <div>
      <PageHeader
        title="Caja"
        subtitle="Apertura, ingresos/egresos, cobros de cuentas y cierre por efectivo."
      />

      {!canView ? (
        <EmptyState
          title="Sin permiso para ver la caja"
          description="Tu rol no incluye «Ver movimientos de caja»."
        />
      ) : null}
      {canView && currentQuery.isLoading ? <LoadingBlock /> : null}
      {canView && currentQuery.isError ? (
        <ErrorState message={errorMessage(currentQuery.error)} onRetry={() => void currentQuery.refetch()} />
      ) : null}

      {canView && current ? (
        current.open && register ? (
          <>
            <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-tour="cash-summary">
              <Card className="p-4">
                <p className="text-xs text-muted">Monto inicial</p>
                <p className="mt-1 text-xl font-semibold">S/ {register.initialAmount}</p>
                <p className="mt-1 text-xs text-muted">
                  Abierta {formatDateTime(register.openedAt)} por {register.openedBy.name}
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-muted">Efectivo esperado</p>
                <p className="mt-1 text-xl font-semibold text-amber-300">
                  S/ {register.totals.expectedNow}
                </p>
                <p className="mt-1 text-xs text-muted">
                  Inicial + manuales + cobros EFECTIVO − egresos
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-muted">Ingresos totales</p>
                <p className="mt-1 text-xl font-semibold">S/ {register.totals.income}</p>
                <p className="mt-1 text-xs text-muted">
                  Efectivo: S/ {register.totals.cashIncome} · Egresos: S/ {register.totals.expense}
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-muted">Cobros por medio</p>
                <div className="mt-1 space-y-0.5 text-sm">
                  {METHODS.map((method) => (
                    <p key={method} className="flex justify-between gap-3">
                      <span className="text-muted">{method}</span>
                      <span>S/ {register.totals.byPaymentMethod[method]}</span>
                    </p>
                  ))}
                </div>
              </Card>
            </div>

            <div className="mb-5 grid gap-4 lg:grid-cols-2">
              {canMove ? (
                <Card data-tour="cash-movement-form">
                  <h2 className="mb-3 text-sm font-semibold">Registrar ingreso o egreso</h2>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Tipo">
                      <Select
                        value={moveType}
                        onChange={(e) => setMoveType(e.target.value as CashMovementType)}
                      >
                        <option value="INGRESO">Ingreso</option>
                        <option value="EGRESO">Egreso</option>
                      </Select>
                    </Field>
                    <Field label="Monto (S/)">
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={moveAmount}
                        onChange={(e) => setMoveAmount(e.target.value)}
                      />
                    </Field>
                    <Field label="Concepto" className="sm:col-span-2">
                      <Input
                        value={moveConcept}
                        maxLength={120}
                        onChange={(e) => setMoveConcept(e.target.value)}
                      />
                    </Field>
                    <Field label="Motivo" className="sm:col-span-2">
                      <Input
                        value={moveReason}
                        maxLength={300}
                        onChange={(e) => setMoveReason(e.target.value)}
                      />
                    </Field>
                  </div>
                  <div className="mt-3">
                    <Button loading={moveMutation.isPending} onClick={() => moveMutation.mutate()}>
                      Registrar movimiento
                    </Button>
                  </div>
                </Card>
              ) : null}

              {canClose ? (
                <Card>
                  <h2 className="mb-3 text-sm font-semibold">Cerrar caja</h2>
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
                  <p className="mt-2 text-xs text-muted">
                    La diferencia se calcula contra el efectivo esperado (S/ {register.totals.expectedNow}).
                  </p>
                  <div className="mt-3">
                    <Button
                      variant="danger"
                      loading={closeMutation.isPending}
                      onClick={() => closeMutation.mutate()}
                    >
                      Cerrar caja
                    </Button>
                  </div>
                </Card>
              ) : null}
            </div>

            {formError ? (
              <p role="alert" className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">
                {formError}
              </p>
            ) : null}

            <h2 className="mb-2 text-sm font-semibold" data-tour="cash-movements">
              Movimientos de la caja abierta
            </h2>
            {current.movements.length === 0 ? (
              <EmptyState title="Sin movimientos" description="Los cobros y movimientos manuales aparecerán aquí." />
            ) : (
              <MovementTable movements={current.movements} />
            )}
          </>
        ) : (
          <div className="space-y-4">
            <EmptyState title="Caja cerrada" description="Abre la caja para registrar cobros y movimientos." />
            {canOpen ? (
              <Card className="max-w-md" data-tour="cash-open-form">
                <h2 className="mb-3 text-sm font-semibold">Abrir caja</h2>
                <Field label="Monto inicial en efectivo (S/)" htmlFor="cash-initial">
                  <Input
                    id="cash-initial"
                    type="number"
                    step="0.01"
                    min="0"
                    value={initialAmount}
                    onChange={(e) => setInitialAmount(e.target.value)}
                  />
                </Field>
                {formError ? <p role="alert" className="mt-2 text-sm text-red-300">{formError}</p> : null}
                <div className="mt-3">
                  <Button loading={openMutation.isPending} onClick={() => openMutation.mutate()}>
                    Abrir caja
                  </Button>
                </div>
                <p className="mt-2 text-xs text-muted">Recuerda tener tu asistencia abierta.</p>
              </Card>
            ) : null}
          </div>
        )
      ) : null}

      {canView && historyQuery.data && historyQuery.data.items.length > 0 ? (
        <>
          <h2 className="mb-2 mt-7 text-sm font-semibold">Historial reciente de movimientos</h2>
          <MovementTable movements={historyQuery.data.items} showRegister />
        </>
      ) : null}
    </div>
  );
}

function MovementTable({
  movements,
  showRegister = false,
}: {
  movements: CashMovementListResponse['items'];
  showRegister?: boolean;
}): React.JSX.Element {
  return (
    <Card className="overflow-x-auto p-0">
      <table className={tableClass}>
        <thead>
          <tr>
            <th className={thClass}>Fecha</th>
            <th className={thClass}>Tipo</th>
            <th className={thClass}>Monto</th>
            <th className={thClass}>Concepto</th>
            <th className={thClass}>Motivo</th>
            <th className={thClass}>Usuario</th>
            {showRegister ? <th className={thClass}>Caja</th> : null}
          </tr>
        </thead>
        <tbody>
          {movements.map((movement) => (
            <tr key={movement.id}>
              <td className={tdClass}>{formatDateTime(movement.createdAt)}</td>
              <td className={tdClass}>
                <Badge tone={movement.type === 'INGRESO' ? 'success' : 'danger'}>
                  {movement.type}
                </Badge>
                {movement.payment ? (
                  <span className="ml-1 block text-[11px] text-muted">{movement.payment.method}</span>
                ) : null}
              </td>
              <td className={tdClass}>S/ {movement.amount}</td>
              <td className={tdClass}>{movement.concept}</td>
              <td className={tdClass}>{movement.reason ?? '—'}</td>
              <td className={tdClass}>{movement.createdBy.name}</td>
              {showRegister ? <td className={tdClass}>#{movement.cashRegisterId}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
