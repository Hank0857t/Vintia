import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, Pencil, Plus, RotateCcw, Search, UserRound, Wallet } from 'lucide-react';
import { Fragment, useState } from 'react';
import { toast } from 'sonner';
import {
  PERMISSIONS,
  type CustomerDebtStatus,
  type DocumentType,
  type PaymentMethod,
} from '@vintia/shared';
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
  QuantityInput,
  Select,
} from '../components/ui';
import { CollapsibleSection, MenuItem, MoreMenu } from '../components/Disclosure';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { cn } from '../lib/cn';
import { usePermissions } from '../lib/permissions';
import { useDebouncedValue } from '../lib/use-debounced-value';
import { formatDateTime, formatQty, roundQty } from '../lib/format';
import type {
  CustomerDebtListResponse,
  CustomerDebtResponse,
  CustomerListResponse,
  CustomerResponse,
  DocumentLookupResponse,
} from '../lib/types';

const DOCUMENT_TYPES: Array<{ value: DocumentType; label: string }> = [
  { value: 'DNI', label: 'DNI' },
  { value: 'RUC', label: 'RUC' },
  { value: 'CE', label: 'Carnet de extranjeria' },
  { value: 'PASAPORTE', label: 'Pasaporte' },
];

const PAYMENT_METHODS: Array<{ value: PaymentMethod; label: string }> = [
  { value: 'EFECTIVO', label: 'Efectivo' },
  { value: 'TARJETA', label: 'Tarjeta' },
  { value: 'YAPE_PLIN', label: 'Yape/Plin' },
  { value: 'OTRO', label: 'Otros' },
];

const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  EFECTIVO: 'Efectivo',
  TARJETA: 'Tarjeta',
  YAPE_PLIN: 'Yape/Plin',
  OTRO: 'Otros',
};

const DEBT_STATUS_LABEL: Record<CustomerDebtStatus, string> = {
  PENDIENTE: 'Pendiente',
  PARCIAL: 'Parcial',
  PAGADA: 'Pagada',
  ANULADA: 'Anulada',
};

function debtTone(status: CustomerDebtStatus): 'accent' | 'info' | 'success' | 'neutral' {
  if (status === 'PENDIENTE') return 'accent';
  if (status === 'PARCIAL') return 'info';
  if (status === 'PAGADA') return 'success';
  return 'neutral';
}

interface CustomerForm {
  documentType: DocumentType;
  documentNumber: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  creditLimit: string;
  isActive: boolean;
}

const EMPTY_CUSTOMER_FORM: CustomerForm = {
  documentType: 'DNI',
  documentNumber: '',
  name: '',
  phone: '',
  email: '',
  address: '',
  creditLimit: '',
  isActive: true,
};

export function FiadosPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canViewDebts = can(PERMISSIONS.fiados.ver);
  const canPayDebts = can(PERMISSIONS.fiados.cobrar);
  const canViewCustomers =
    can(PERMISSIONS.fiados.clientes.ver) ||
    can(PERMISSIONS.fiados.autorizar) ||
    can(PERMISSIONS.fiados.cobrar) ||
    can(PERMISSIONS.fiados.clientes.gestionar);
  const canManageCustomers = can(PERMISSIONS.fiados.clientes.gestionar);

  const [tab, setTab] = useState<'deudas' | 'clientes'>(canViewDebts ? 'deudas' : 'clientes');
  const [debtSearch, setDebtSearch] = useState('');
  const [debtStatus, setDebtStatus] = useState<'' | CustomerDebtStatus | 'ABIERTAS'>('ABIERTAS');
  const [showFilters, setShowFilters] = useState(false);
  const [debtDue, setDebtDue] = useState<'' | 'por_vencer' | 'vencida'>('');
  const [debtPage, setDebtPage] = useState(1);
  const [expandedDebtId, setExpandedDebtId] = useState<number | null>(null);
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerPage, setCustomerPage] = useState(1);
  const debouncedDebtSearch = useDebouncedValue(debtSearch, 250);
  const debouncedCustomerSearch = useDebouncedValue(customerSearch, 250);

  const [customerOpen, setCustomerOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerResponse | null>(null);
  const [customerForm, setCustomerForm] = useState<CustomerForm>(EMPTY_CUSTOMER_FORM);
  const [customerError, setCustomerError] = useState<string | null>(null);

  const [payDebt, setPayDebt] = useState<CustomerDebtResponse | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('EFECTIVO');
  const [payReference, setPayReference] = useState('');
  const [payCashReceived, setPayCashReceived] = useState('');
  const [payError, setPayError] = useState<string | null>(null);

  const [returnDebt, setReturnDebt] = useState<CustomerDebtResponse | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnError, setReturnError] = useState<string | null>(null);
  const [returnLines, setReturnLines] = useState<
    Record<number, { selected: boolean; quantity: number }>
  >({});

  const debtsQuery = useQuery({
    queryKey: ['fiados', 'deudas', debtPage, debtStatus, debtDue, debouncedDebtSearch],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(debtPage),
        pageSize: '20',
      });
      if (debtStatus !== '') params.set('status', debtStatus);
      if (debtDue !== '') params.set('due', debtDue);
      if (debouncedDebtSearch.trim()) params.set('search', debouncedDebtSearch.trim());
      return api<CustomerDebtListResponse>(`/fiados?${params.toString()}`);
    },
    enabled: tab === 'deudas' && canViewDebts,
  });

  const customersQuery = useQuery({
    queryKey: ['clientes', customerPage, debouncedCustomerSearch],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(customerPage),
        pageSize: '20',
      });
      if (debouncedCustomerSearch.trim()) params.set('search', debouncedCustomerSearch.trim());
      return api<CustomerListResponse>(`/clientes?${params.toString()}`);
    },
    enabled: tab === 'clientes' && canViewCustomers,
  });

  const lookupDocumentMutation = useMutation({
    mutationFn: async () => {
      setCustomerError(null);
      const documentNumber = customerForm.documentNumber.trim();
      if (customerForm.documentType !== 'DNI' && customerForm.documentType !== 'RUC') {
        throw new Error('La consulta solo aplica a DNI o RUC.');
      }
      if (!documentNumber) throw new Error('Ingresa el numero de documento.');
      return api<DocumentLookupResponse>('/clientes/consultar-documento', {
        method: 'POST',
        idem: newIdempotencyKey(),
        body: { documentType: customerForm.documentType, documentNumber },
      });
    },
    onSuccess: (result) => {
      setCustomerForm((current) => ({
        ...current,
        name: result.name,
        address: result.address ?? current.address,
      }));
      setCustomerError(null);
      toast.success(
        result.cached
          ? 'Datos del documento obtenidos de la cache'
          : `Datos de ${result.documentType} encontrados`,
      );
    },
    onError: (error) => {
      setCustomerError(errorMessage(error));
    },
  });

  const returnDebtMutation = useMutation({
    mutationFn: async () => {
      setReturnError(null);
      if (!returnDebt) throw new Error('Deuda no seleccionada.');
      const reason = returnReason.trim();
      if (reason.length < 3) {
        throw new Error('Indica el motivo de la devolucion (minimo 3 caracteres).');
      }
      const items = Object.entries(returnLines)
        .filter(([, line]) => line.selected && line.quantity > 0)
        .map(([orderItemId, line]) => ({
          orderItemId: Number(orderItemId),
          quantity: roundQty(line.quantity),
        }));
      if (items.length === 0) {
        throw new Error('Selecciona al menos un producto y su cantidad a devolver.');
      }
      return api<CustomerDebtResponse>(`/fiados/${returnDebt.id}/devoluciones`, {
        method: 'POST',
        idem: newIdempotencyKey(),
        body: { items, reason },
      });
    },
    onSuccess: () => {
      toast.success('Devolucion registrada');
      setReturnDebt(null);
      setReturnReason('');
      setReturnLines({});
      setReturnError(null);
      void queryClient.invalidateQueries({ queryKey: ['fiados'] });
      void queryClient.invalidateQueries({ queryKey: ['clientes'] });
      void queryClient.invalidateQueries({ queryKey: ['cash'] });
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (error) => setReturnError(errorMessage(error)),
  });

  const saveCustomerMutation = useMutation({
    mutationFn: async () => {
      setCustomerError(null);
      const name = customerForm.name.trim();
      const documentNumber = customerForm.documentNumber.trim();
      if (documentNumber.length < 5) throw new Error('Ingresa un numero de documento valido.');
      if (name.length < 2) throw new Error('El nombre del cliente es obligatorio.');
      const creditRaw = customerForm.creditLimit.trim();
      let creditLimit: number | null = null;
      if (creditRaw !== '') {
        creditLimit = Number(creditRaw);
        if (!Number.isFinite(creditLimit) || creditLimit < 0) {
          throw new Error('Ingresa un limite de credito valido.');
        }
      }
      const payload = {
        documentType: customerForm.documentType,
        documentNumber,
        name,
        phone: customerForm.phone.trim() || null,
        email: customerForm.email.trim() || null,
        address: customerForm.address.trim() || null,
        creditLimit,
        isActive: customerForm.isActive,
      };
      if (editingCustomer) {
        return api<CustomerResponse>(`/clientes/${editingCustomer.id}`, {
          method: 'PATCH',
          body: payload,
          idem: newIdempotencyKey(),
        });
      }
      return api<CustomerResponse>('/clientes', {
        method: 'POST',
        body: payload,
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success(editingCustomer ? 'Cliente actualizado' : 'Cliente registrado');
      setCustomerOpen(false);
      setEditingCustomer(null);
      setCustomerError(null);
      void queryClient.invalidateQueries({ queryKey: ['clientes'] });
      void queryClient.invalidateQueries({ queryKey: ['fiados'] });
    },
    onError: (error) => setCustomerError(errorMessage(error)),
  });

  const payDebtMutation = useMutation({
    mutationFn: async () => {
      setPayError(null);
      if (!payDebt) throw new Error('Deuda no seleccionada.');
      const amount = Number(payAmount);
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error('Ingresa un monto de abono mayor a cero.');
      }
      if (amount > Number(payDebt.balance)) {
        throw new Error(`El abono no puede superar el saldo pendiente S/ ${payDebt.balance}.`);
      }
      let cashReceived: number | undefined;
      if (payMethod === 'EFECTIVO' && payCashReceived.trim() !== '') {
        const received = Number(payCashReceived);
        if (!Number.isFinite(received) || received < amount) {
          throw new Error('El efectivo recibido debe cubrir el monto del abono.');
        }
        cashReceived = received;
      }
      return api<CustomerDebtResponse>(`/fiados/${payDebt.id}/pagos`, {
        method: 'POST',
        idem: newIdempotencyKey(),
        body: {
          method: payMethod,
          amount,
          reference: payReference.trim() || null,
          ...(cashReceived !== undefined ? { cashReceived } : {}),
        },
      });
    },
    onSuccess: () => {
      toast.success('Abono registrado');
      setPayDebt(null);
      setPayAmount('');
      setPayReference('');
      setPayCashReceived('');
      setPayMethod('EFECTIVO');
      setPayError(null);
      void queryClient.invalidateQueries({ queryKey: ['fiados'] });
      void queryClient.invalidateQueries({ queryKey: ['clientes'] });
      void queryClient.invalidateQueries({ queryKey: ['cash'] });
    },
    onError: (error) => setPayError(errorMessage(error)),
  });

  if (!canViewDebts && !canViewCustomers) {
    return <ErrorState message="No tienes permiso para ver deudas ni clientes." />;
  }

  const openCreateCustomer = (): void => {
    setEditingCustomer(null);
    setCustomerForm(EMPTY_CUSTOMER_FORM);
    setCustomerError(null);
    setCustomerOpen(true);
  };

  const openEditCustomer = (customer: CustomerResponse): void => {
    setEditingCustomer(customer);
    setCustomerForm({
      documentType: customer.documentType,
      documentNumber: customer.documentNumber,
      name: customer.name,
      phone: customer.phone ?? '',
      email: customer.email ?? '',
      address: customer.address ?? '',
      creditLimit: customer.creditLimit ?? '',
      isActive: customer.isActive,
    });
    setCustomerError(null);
    setCustomerOpen(true);
  };

  const openPayDebt = (debt: CustomerDebtResponse): void => {
    setPayDebt(debt);
    setPayAmount(debt.balance === '0.00' ? '' : debt.balance);
    setPayMethod('EFECTIVO');
    setPayReference('');
    setPayCashReceived('');
    setPayError(null);
  };

  const openReturnDebt = (debt: CustomerDebtResponse): void => {
    setReturnDebt(debt);
    setReturnReason('');
    setReturnError(null);
    const next: Record<number, { selected: boolean; quantity: number }> = {};
    for (const item of debt.items) {
      if (item.status !== 'ANULADO' && item.quantity > 0) {
        next[item.id] = { selected: false, quantity: item.quantity };
      }
    }
    setReturnLines(next);
  };

  const updateCustomer = <K extends keyof CustomerForm>(
    key: K,
    value: CustomerForm[K],
  ): void => setCustomerForm((current) => ({ ...current, [key]: value }));

  const debtTotal = debtsQuery.data?.total ?? 0;
  const debtTotalPages = Math.max(1, Math.ceil(debtTotal / 20));
  const customerTotal = customersQuery.data?.total ?? 0;
  const customerTotalPages = Math.max(1, Math.ceil(customerTotal / 20));
  const payAmountNumber = Number(payAmount || 0);
  const payReceivedNumber =
    payCashReceived.trim() === '' ? null : Number(payCashReceived);
  const payChange =
    payReceivedNumber !== null && Number.isFinite(payReceivedNumber)
      ? payReceivedNumber - payAmountNumber
      : null;

  return (
    <div>
      <PageHeader
        title="Deudas"
        subtitle="Clientes, cuentas por cobrar y abonos."
      />

      <div className="mb-4 flex flex-wrap items-center gap-2" data-tour="fiados-tabs">
        {canViewDebts ? (
          <Button
            variant={tab === 'deudas' ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setTab('deudas')}
          >
            <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
            Deudas
          </Button>
        ) : null}
        {canViewCustomers ? (
          <Button
            variant={tab === 'clientes' ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setTab('clientes')}
          >
            <UserRound className="h-3.5 w-3.5" aria-hidden="true" />
            Clientes
          </Button>
        ) : null}
      </div>

      {tab === 'deudas' && canViewDebts ? (
        <div className="space-y-4">
          <Card data-tour="fiados-filters">
            <div className="space-y-2">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="relative w-full sm:min-w-0 sm:flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                    aria-hidden="true"
                  />
                  <Input
                    aria-label="Buscar deuda por cliente o documento"
                    placeholder="Buscar cliente, DNI/RUC o telefono..."
                    value={debtSearch}
                    className="h-10 pl-9"
                    onChange={(event) => {
                      setDebtSearch(event.target.value);
                      setDebtPage(1);
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setShowFilters((current) => !current)}
                  aria-expanded={showFilters}
                >
                  {showFilters ? 'Ocultar filtros' : 'Más filtros'}
                </Button>
              </div>
              <p className="text-[11px] text-muted">
                Mostrando deudas abiertas (pendientes y parciales) por defecto.
              </p>
              {showFilters ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <Select
                    aria-label="Estado de la deuda"
                    value={debtStatus}
                    className="h-10"
                    onChange={(event) => {
                      setDebtStatus(event.target.value as '' | CustomerDebtStatus | 'ABIERTAS');
                      setDebtPage(1);
                    }}
                  >
                    <option value="ABIERTAS">Abiertas (pendientes y parciales)</option>
                    <option value="">Todos los estados</option>
                    <option value="PENDIENTE">Pendientes</option>
                    <option value="PARCIAL">Parciales</option>
                    <option value="PAGADA">Pagadas</option>
                    <option value="ANULADA">Anuladas</option>
                  </Select>
                  <Select
                    aria-label="Vencimiento de la deuda"
                    value={debtDue}
                    className="h-10"
                    onChange={(event) => {
                      setDebtDue(event.target.value as '' | 'por_vencer' | 'vencida');
                      setDebtPage(1);
                    }}
                  >
                    <option value="">Todo vencimiento</option>
                    <option value="por_vencer">Por vencer</option>
                    <option value="vencida">Vencidas</option>
                  </Select>
                </div>
              ) : null}
            </div>
          </Card>

          {debtsQuery.isLoading ? <LoadingBlock /> : null}
          {debtsQuery.isError ? (
            <ErrorState
              message={errorMessage(debtsQuery.error)}
              onRetry={() => void debtsQuery.refetch()}
            />
          ) : null}
          {debtsQuery.data && debtsQuery.data.items.length === 0 ? (
            <EmptyState
              title="Sin deudas registradas"
              description="Cuando fies una cuenta de mesa o una venta de mostrador, aparecera aqui."
            />
          ) : null}

          {(debtsQuery.data?.items ?? []).length > 0 ? (
            <Card className="overflow-hidden p-0 sm:p-0" data-tour="fiados-list">
              <div className="table-scroll scrollbar-thin min-w-0">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-line bg-canvas/50 text-[10px] uppercase tracking-wide text-muted">
                      <th className="px-2 py-2 font-semibold sm:px-3">Cliente</th>
                      <th className="hidden px-3 py-2 font-semibold lg:table-cell">
                        Origen / vencimiento
                      </th>
                      <th className="hidden px-3 py-2 text-right font-semibold xl:table-cell">
                        Total
                      </th>
                      <th className="hidden px-3 py-2 text-right font-semibold xl:table-cell">
                        Abonado
                      </th>
                      <th className="px-2 py-2 text-right font-semibold sm:px-3">Saldo</th>
                      <th className="hidden px-2 py-2 font-semibold sm:table-cell sm:px-3">Estado</th>
                      <th className="px-2 py-2 text-right font-semibold sm:px-3">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {(debtsQuery.data?.items ?? []).map((debt) => {
                      const dueSummary = debt.dueDate
                        ? `Vence ${debt.dueDate}${
                            debt.daysUntilDue === null
                              ? ''
                              : debt.daysUntilDue < 0
                                ? ` (hace ${Math.abs(debt.daysUntilDue)} d)`
                                : debt.daysUntilDue === 0
                                  ? ' (hoy)'
                                  : ` (en ${debt.daysUntilDue} d)`
                          }`
                        : 'Sin vencimiento';
                      const expanded = expandedDebtId === debt.id;
                      const hasDetails =
                        debt.payments.length > 0 ||
                        Boolean(debt.notes) ||
                        Number(debt.refundedAmount) > 0;
                      const canReturn =
                        debt.status !== 'ANULADA' &&
                        debt.items.some((item) => item.status !== 'ANULADO' && item.quantity > 0);
                      const canPay = debt.status !== 'PAGADA' && debt.status !== 'ANULADA';
                      return (
                        <Fragment key={debt.id}>
                          <tr
                            className={cn(
                              'align-top',
                              debt.urgency === 'VENCIDA' && 'bg-red-500/[0.04]',
                            )}
                          >
                            <td className="max-w-[130px] px-2 py-2.5 sm:max-w-[280px] sm:px-3">
                              <p className="truncate font-semibold text-ink">
                                {debt.customer.name}
                              </p>
                              <p className="truncate text-[11px] text-muted">
                                {debt.customer.documentType} {debt.customer.documentNumber}
                                {debt.customer.phone ? ` · ${debt.customer.phone}` : ''}
                              </p>
                              <p className="mt-0.5 text-[11px] text-muted lg:hidden">
                                {debt.tableNumber} · {formatDateTime(debt.createdAt)}
                              </p>
                              <p className="text-[11px] text-muted lg:hidden">{dueSummary}</p>
                              <p className="mt-0.5 text-[11px] text-muted xl:hidden">
                                Total S/ {debt.totalAmount} · Abonado S/ {debt.paidAmount}
                              </p>
                              <div className="mt-1 flex flex-wrap items-start gap-1 sm:hidden">
                                {debt.urgency === 'VENCIDA' ? (
                                  <Badge tone="danger">Vencida</Badge>
                                ) : debt.urgency === 'POR_VENCER' ? (
                                  <Badge tone="accent">Por vencer</Badge>
                                ) : null}
                                <Badge tone={debtTone(debt.status)}>
                                  {DEBT_STATUS_LABEL[debt.status]}
                                </Badge>
                              </div>
                            </td>
                            <td className="hidden px-3 py-2.5 lg:table-cell">
                              <p className="font-medium text-ink">
                                {debt.tableNumber} · {formatDateTime(debt.createdAt)}
                              </p>
                              <p className="text-[11px] text-muted">
                                {dueSummary} · {debt.createdByName}
                              </p>
                            </td>
                            <td className="hidden whitespace-nowrap px-3 py-2.5 text-right font-mono text-ink xl:table-cell">
                              S/ {debt.totalAmount}
                            </td>
                            <td className="hidden whitespace-nowrap px-3 py-2.5 text-right font-mono text-emerald-300 xl:table-cell">
                              S/ {debt.paidAmount}
                            </td>
                            <td className="whitespace-nowrap px-2 py-2.5 text-right font-mono font-semibold text-amber-300 sm:px-3">
                              S/ {debt.balance}
                            </td>
                            <td className="hidden px-2 py-2.5 sm:table-cell sm:px-3">
                              <div className="flex flex-col items-start gap-1">
                                {debt.urgency === 'VENCIDA' ? (
                                  <Badge tone="danger">Vencida</Badge>
                                ) : debt.urgency === 'POR_VENCER' ? (
                                  <Badge tone="accent">Por vencer</Badge>
                                ) : null}
                                <Badge tone={debtTone(debt.status)}>
                                  {DEBT_STATUS_LABEL[debt.status]}
                                </Badge>
                              </div>
                            </td>
                            <td className="px-2 py-2.5 sm:px-3">
                              {canPayDebts ? (
                                <div className="flex items-center justify-end gap-1.5">
                                  {canPay ? (
                                    <Button
                                      size="sm"
                                      className="px-2 sm:px-2.5"
                                      aria-label={`Registrar abono a ${debt.customer.name}`}
                                      title="Registrar abono"
                                      onClick={() => openPayDebt(debt)}
                                    >
                                      <Banknote className="h-3.5 w-3.5" aria-hidden="true" />
                                      <span className="hidden md:inline">Registrar abono</span>
                                    </Button>
                                  ) : null}
                                  {canReturn || hasDetails ? (
                                    <MoreMenu label="Más">
                                      {canReturn ? (
                                        <MenuItem onClick={() => openReturnDebt(debt)}>
                                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                                          Devolver productos
                                        </MenuItem>
                                      ) : null}
                                      {hasDetails ? (
                                        <MenuItem
                                          onClick={() =>
                                            setExpandedDebtId((current) =>
                                              current === debt.id ? null : debt.id,
                                            )
                                          }
                                        >
                                          {expanded ? 'Ocultar abonos y notas' : 'Ver abonos y notas'}
                                        </MenuItem>
                                      ) : null}
                                    </MoreMenu>
                                  ) : null}
                                </div>
                              ) : null}
                            </td>
                          </tr>
                          {expanded ? (
                            <tr className="bg-canvas/40">
                              <td colSpan={7} className="px-3 py-2.5 text-xs text-muted">
                                <div className="space-y-2">
                                  {debt.notes ? (
                                    <p>
                                      <span className="font-medium text-ink">Nota: </span>
                                      {debt.notes}
                                    </p>
                                  ) : null}
                                  {Number(debt.refundedAmount) > 0 ? (
                                    <p>
                                      Reembolsado en devoluciones: S/ {debt.refundedAmount} (abonos
                                      brutos S/ {debt.paidAmount})
                                    </p>
                                  ) : null}
                                  {debt.payments.length > 0 ? (
                                    <ul className="space-y-1">
                                      {debt.payments.map((payment) => (
                                        <li
                                          key={payment.id}
                                          className="flex flex-wrap justify-between gap-2"
                                        >
                                          <span>
                                            {formatDateTime(payment.createdAt)} ·{' '}
                                            {PAYMENT_LABEL[payment.method] ?? payment.method}
                                            {payment.reference ? ` · ${payment.reference}` : ''} ·{' '}
                                            {payment.createdByName}
                                          </span>
                                          <span className="font-mono text-ink">
                                            S/ {payment.amount}
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                  ) : null}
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

          {debtsQuery.data && debtTotal > 20 ? (
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted">
                Pagina {debtPage} de {debtTotalPages} · {debtTotal} deuda(s)
              </p>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={debtPage <= 1}
                  onClick={() => setDebtPage((page) => Math.max(1, page - 1))}
                >
                  Anterior
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={debtPage >= debtTotalPages}
                  onClick={() => setDebtPage((page) => Math.min(debtTotalPages, page + 1))}
                >
                  Siguiente
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === 'clientes' && canViewCustomers ? (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[14rem] flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                  aria-hidden="true"
                />
                <Input
                  aria-label="Buscar cliente"
                  placeholder="Buscar por nombre, documento, telefono o correo..."
                  value={customerSearch}
                  className="h-10 pl-9"
                  onChange={(event) => {
                    setCustomerSearch(event.target.value);
                    setCustomerPage(1);
                  }}
                />
              </div>
              {canManageCustomers ? (
                <Button onClick={openCreateCustomer}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Nuevo cliente
                </Button>
              ) : null}
            </div>
          </Card>

          {customersQuery.isLoading ? <LoadingBlock /> : null}
          {customersQuery.isError ? (
            <ErrorState
              message={errorMessage(customersQuery.error)}
              onRetry={() => void customersQuery.refetch()}
            />
          ) : null}
          {customersQuery.data && customersQuery.data.items.length === 0 ? (
            <EmptyState
              title="Sin clientes"
              description="Registra clientes con DNI/RUC para fiarles y llevar el control de sus deudas."
            />
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {(customersQuery.data?.items ?? []).map((customer) => (
              <Card key={customer.id} className="flex flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-ink">{customer.name}</p>
                    <p className="text-xs text-muted">
                      {customer.documentType} {customer.documentNumber}
                    </p>
                  </div>
                  <Badge tone={customer.isActive ? 'success' : 'neutral'}>
                    {customer.isActive ? 'Activo' : 'Inactivo'}
                  </Badge>
                </div>
                <div className="mt-3 space-y-1 text-xs text-muted">
                  {customer.phone ? <p>Telefono: {customer.phone}</p> : null}
                  {customer.email ? <p className="truncate">Correo: {customer.email}</p> : null}
                  {customer.address ? <p className="line-clamp-2">Direccion: {customer.address}</p> : null}
                  <p>
                    Credito:{' '}
                    {customer.creditLimit === null
                      ? 'Sin limite'
                      : `S/ ${customer.creditLimit}`}
                  </p>
                </div>
                <div className="mt-3 flex items-center justify-between rounded-lg bg-canvas px-3 py-2">
                  <span className="text-[11px] uppercase tracking-wide text-muted">Deuda</span>
                  <span className="font-mono text-sm font-semibold text-ink">
                    S/ {customer.totalDebt}
                    {customer.openDebts > 0 ? ` (${customer.openDebts})` : ''}
                  </span>
                </div>
                {canManageCustomers ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="mt-3"
                    onClick={() => openEditCustomer(customer)}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Editar
                  </Button>
                ) : null}
              </Card>
            ))}
          </div>

          {customersQuery.data && customerTotal > 20 ? (
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted">
                Pagina {customerPage} de {customerTotalPages} · {customerTotal} cliente(s)
              </p>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={customerPage <= 1}
                  onClick={() => setCustomerPage((page) => Math.max(1, page - 1))}
                >
                  Anterior
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={customerPage >= customerTotalPages}
                  onClick={() => setCustomerPage((page) => Math.min(customerTotalPages, page + 1))}
                >
                  Siguiente
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <Dialog
        open={customerOpen}
        onOpenChange={(open) => {
          if (!saveCustomerMutation.isPending) {
            setCustomerOpen(open);
            if (!open) setCustomerError(null);
          }
        }}
        title={editingCustomer ? `Editar cliente: ${editingCustomer.name}` : 'Nuevo cliente'}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={saveCustomerMutation.isPending}
              onClick={() => setCustomerOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              loading={saveCustomerMutation.isPending}
              onClick={() => saveCustomerMutation.mutate()}
            >
              Guardar cliente
            </Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Tipo de documento" htmlFor="customer-doc-type">
            <Select
              id="customer-doc-type"
              value={customerForm.documentType}
              onChange={(event) =>
                updateCustomer('documentType', event.target.value as DocumentType)
              }
            >
              {DOCUMENT_TYPES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Numero de documento" htmlFor="customer-doc-number">
            <Input
              id="customer-doc-number"
              value={customerForm.documentNumber}
              maxLength={20}
              placeholder="Ej. 45678901"
              onChange={(event) => updateCustomer('documentNumber', event.target.value)}
            />
            {customerForm.documentType === 'DNI' || customerForm.documentType === 'RUC' ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="mt-1.5"
                loading={lookupDocumentMutation.isPending}
                disabled={saveCustomerMutation.isPending}
                onClick={() => lookupDocumentMutation.mutate()}
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                Consultar {customerForm.documentType}
              </Button>
            ) : null}
          </Field>
          <Field label="Nombre o razon social" htmlFor="customer-name" className="sm:col-span-2">
            <Input
              id="customer-name"
              value={customerForm.name}
              maxLength={120}
              placeholder="Ej. Maria Perez"
              onChange={(event) => updateCustomer('name', event.target.value)}
            />
          </Field>
          <div className="sm:col-span-2">
            <CollapsibleSection
              key={editingCustomer ? editingCustomer.id : 'new-customer'}
              title="Más datos"
              description="Teléfono, correo, dirección y límite de crédito"
              defaultOpen={Boolean(editingCustomer)}
              className="bg-canvas/30"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Telefono" htmlFor="customer-phone">
                  <Input
                    id="customer-phone"
                    value={customerForm.phone}
                    maxLength={30}
                    placeholder="Ej. 999888777"
                    onChange={(event) => updateCustomer('phone', event.target.value)}
                  />
                </Field>
                <Field label="Correo" htmlFor="customer-email">
                  <Input
                    id="customer-email"
                    type="email"
                    value={customerForm.email}
                    maxLength={150}
                    placeholder="Opcional"
                    onChange={(event) => updateCustomer('email', event.target.value)}
                  />
                </Field>
                <Field label="Direccion" htmlFor="customer-address">
                  <Input
                    id="customer-address"
                    value={customerForm.address}
                    maxLength={250}
                    placeholder="Opcional"
                    onChange={(event) => updateCustomer('address', event.target.value)}
                  />
                </Field>
                <Field label="Limite de credito (S/)" htmlFor="customer-credit">
                  <Input
                    id="customer-credit"
                    type="number"
                    min="0"
                    step="0.01"
                    value={customerForm.creditLimit}
                    placeholder="Vacio = sin limite"
                    onChange={(event) => updateCustomer('creditLimit', event.target.value)}
                  />
                  <p className="text-[11px] text-muted">
                    Se bloquea un nuevo fiado si la deuda abierta supera este monto.
                  </p>
                </Field>
              </div>
            </CollapsibleSection>
          </div>
          {editingCustomer ? (
            <label className="flex items-center gap-2 text-sm text-ink sm:col-span-2">
              <input
                type="checkbox"
                className="accent-[var(--color-accent)]"
                checked={customerForm.isActive}
                onChange={(event) => updateCustomer('isActive', event.target.checked)}
              />
              Cliente activo (puede recibir nuevos fiados)
            </label>
          ) : null}
          {customerError ? (
            <p
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200 sm:col-span-2"
            >
              {customerError}
            </p>
          ) : null}
        </div>
      </Dialog>

      <Dialog
        open={payDebt !== null}
        onOpenChange={(open) => {
          if (!payDebtMutation.isPending) {
            if (!open) {
              setPayDebt(null);
              setPayError(null);
            }
          }
        }}
        title={payDebt ? `Abono - ${payDebt.customer.name}` : 'Abono'}
        description="El abono se registra como ingreso en la caja abierta."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={payDebtMutation.isPending}
              onClick={() => setPayDebt(null)}
            >
              Cancelar
            </Button>
            <Button
              loading={payDebtMutation.isPending}
              onClick={() => payDebtMutation.mutate()}
            >
              Registrar abono
            </Button>
          </>
        }
      >
        {payDebt ? (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 rounded-xl border border-line bg-canvas/50 p-3">
              <div>
                <p className="text-[11px] uppercase tracking-wide text-muted">Total</p>
                <p className="font-mono mt-0.5 text-sm font-semibold">S/ {payDebt.totalAmount}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wide text-muted">Abonado</p>
                <p className="font-mono mt-0.5 text-sm font-semibold text-emerald-300">
                  S/ {payDebt.paidAmount}
                </p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wide text-muted">Saldo</p>
                <p className="font-mono mt-0.5 text-sm font-semibold text-amber-300">
                  S/ {payDebt.balance}
                </p>
              </div>
            </div>
            <Field label="Monto del abono (S/)" htmlFor="debt-pay-amount">
              <Input
                id="debt-pay-amount"
                type="number"
                min="0.01"
                step="0.01"
                value={payAmount}
                onChange={(event) => setPayAmount(event.target.value)}
              />
            </Field>
            <div>
              <p className="mb-1.5 text-xs font-medium text-muted">Medio de pago</p>
              <div className="grid grid-cols-2 gap-2">
                {PAYMENT_METHODS.map((option) => {
                  const active = payMethod === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setPayMethod(option.value)}
                      className={`rounded-xl border px-3 py-2.5 text-sm font-medium transition-colors ${
                        active
                          ? 'border-accent bg-accent/[0.08] text-ink'
                          : 'border-line bg-canvas/40 text-muted hover:bg-panel/50 hover:text-ink'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>
            {payMethod === 'EFECTIVO' ? (
              <Field label="Efectivo recibido (opcional)" htmlFor="debt-pay-cash">
                <Input
                  id="debt-pay-cash"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder={`Exacto S/ ${payAmountNumber.toFixed(2)}`}
                  value={payCashReceived}
                  onChange={(event) => setPayCashReceived(event.target.value)}
                />
                {payChange !== null ? (
                  payChange >= 0 ? (
                    <p className="text-[11px] font-semibold text-emerald-300">
                      Vuelto: S/ {payChange.toFixed(2)}
                    </p>
                  ) : (
                    <p className="text-[11px] font-semibold text-amber-300">
                      Falta S/ {Math.abs(payChange).toFixed(2)} para cubrir el abono.
                    </p>
                  )
                ) : null}
              </Field>
            ) : null}
            <Field label="Referencia (opcional)" htmlFor="debt-pay-reference">
              <Input
                id="debt-pay-reference"
                value={payReference}
                maxLength={100}
                placeholder="Nro. voucher, operacion..."
                onChange={(event) => setPayReference(event.target.value)}
              />
            </Field>
            {payError ? (
              <p
                role="alert"
                className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
              >
                {payError}
              </p>
            ) : null}
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={returnDebt !== null}
        onOpenChange={(open) => {
          if (!returnDebtMutation.isPending && !open) {
            setReturnDebt(null);
            setReturnError(null);
          }
        }}
        title="Devolver productos fiados"
        description={
          returnDebt
            ? `${returnDebt.customer.name} · ${returnDebt.tableNumber} · Saldo fiado S/ ${returnDebt.totalAmount}. Devuelve stock y ajusta la deuda; si lo devuelto supera lo abonado, el excedente se reembolsa en caja por el mismo medio del abono.`
            : undefined
        }
        wide
        footer={
          <>
            <Button
              variant="secondary"
              disabled={returnDebtMutation.isPending}
              onClick={() => {
                setReturnDebt(null);
                setReturnError(null);
              }}
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={returnDebtMutation.isPending}
              onClick={() => returnDebtMutation.mutate()}
            >
              Confirmar devolucion
            </Button>
          </>
        }
      >
        {returnDebt ? (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 rounded-xl border border-line bg-canvas/50 p-3 text-xs">
              <div>
                <p className="uppercase tracking-wide text-muted">Total fiado</p>
                <p className="font-mono mt-0.5 text-sm font-semibold">S/ {returnDebt.totalAmount}</p>
              </div>
              <div>
                <p className="uppercase tracking-wide text-muted">Abonado</p>
                <p className="font-mono mt-0.5 text-sm font-semibold text-emerald-300">
                  S/ {returnDebt.paidAmount}
                </p>
              </div>
              <div>
                <p className="uppercase tracking-wide text-muted">Saldo</p>
                <p className="font-mono mt-0.5 text-sm font-semibold text-amber-300">
                  S/ {returnDebt.balance}
                </p>
              </div>
            </div>
            <ul className="space-y-2">
              {returnDebt.items
                .filter((item) => item.status !== 'ANULADO' && item.quantity > 0)
                .map((item) => {
                  const row = returnLines[item.id] ?? {
                    selected: false,
                    quantity: item.quantity,
                  };
                  return (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-canvas/50 px-3 py-2.5 text-sm"
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-amber-500"
                          checked={row.selected}
                          aria-label={`Seleccionar ${item.productName}`}
                          onChange={(event) =>
                            setReturnLines((current) => ({
                              ...current,
                              [item.id]: { ...row, selected: event.target.checked },
                            }))
                          }
                        />
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-ink">
                            {item.productName}
                            {item.presentationName ? ` (${item.presentationName})` : ''}
                          </span>
                          <span className="text-xs text-muted">
                            Fiadas: {formatQty(item.quantity)} · S/ {item.lineTotal}
                          </span>
                        </span>
                      </label>
                      {row.selected ? (
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-muted">Devolver</span>
                          <QuantityInput
                            aria-label={`Cantidad a devolver de ${item.productName}`}
                            value={row.quantity}
                            max={item.quantity}
                            onChange={(value) =>
                              setReturnLines((current) => ({
                                ...current,
                                [item.id]: { ...row, quantity: value },
                              }))
                            }
                            className="h-8 w-20 text-center text-xs"
                          />
                        </div>
                      ) : null}
                    </li>
                  );
                })}
            </ul>
            <Field label="Motivo de la devolucion" htmlFor="fiados-return-reason">
              <Input
                id="fiados-return-reason"
                value={returnReason}
                maxLength={300}
                placeholder="Ej. Producto en mal estado o cliente desistio"
                onChange={(event) => setReturnReason(event.target.value)}
              />
            </Field>
            {Number(returnDebt.paidAmount) > Number(returnDebt.refundedAmount) ? (
              <p className="rounded-lg border border-line bg-canvas/40 px-3 py-2 text-[11px] text-muted">
                Si lo devuelto supera lo abonado, el excedente se reembolsa en la caja abierta
                por el mismo medio de los abonos mas recientes.
              </p>
            ) : null}
            {returnError ? (
              <p
                role="alert"
                className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
              >
                {returnError}
              </p>
            ) : null}
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
