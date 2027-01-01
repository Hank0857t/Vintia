import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import type { DocumentType } from '@vintia/shared';
import { Button, Dialog, Field, Input, Select } from './ui';
import { Combobox } from './Combobox';
import { DatePicker } from './DatePicker';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { cn } from '../lib/cn';
import { formatQty, formatQtyExact, parseQty, roundQty } from '../lib/format';
import type {
  CheckResponse,
  CustomerListResponse,
  OrderItemResponse,
  SessionResponse,
  SplitFiadoResponse,
} from '../lib/types';

interface SplitShare {
  key: string;
  guestId: number | null;
  guestLabel: string | null;
  customerId: string;
  newCustomer: boolean;
  docType: DocumentType;
  docNumber: string;
  name: string;
  phone: string;
  dueDate: string;
  notes: string;
  quantities: Record<number, string>;
}

function makeShare(
  key: string,
  guestId: number | null,
  guestLabel: string | null,
  quantities: Record<number, string> = {},
): SplitShare {
  return {
    key,
    guestId,
    guestLabel,
    customerId: '',
    newCustomer: false,
    docType: 'DNI',
    docNumber: '',
    name: '',
    phone: '',
    dueDate: '',
    notes: '',
    quantities,
  };
}

function buildShares(check: CheckResponse, items: OrderItemResponse[]): SplitShare[] {
  const active = items.filter(
    (item) => item.checkId === check.id && item.status !== 'ANULADO' && item.quantity > 0,
  );
  const guestMap = new Map<number, { id: number; alias: string }>();
  for (const item of active) {
    if (item.createdByGuest) guestMap.set(item.createdByGuest.id, item.createdByGuest);
  }
  const shares: SplitShare[] = [];
  for (const guest of guestMap.values()) {
    const quantities: Record<number, string> = {};
    let hasItems = false;
    for (const item of active) {
      if (item.createdByGuest?.id === guest.id) {
        quantities[item.id] = String(item.quantity);
        hasItems = true;
      }
    }
    if (hasItems) {
      shares.push(makeShare(`guest-${guest.id}`, guest.id, guest.alias, quantities));
    }
  }
  const unassigned: Record<number, string> = {};
  let hasUnassigned = false;
  for (const item of active) {
    if (item.createdByGuestId === null) {
      unassigned[item.id] = String(item.quantity);
      hasUnassigned = true;
    }
  }
  if (hasUnassigned || shares.length === 0) {
    shares.push(
      makeShare(
        `share-${shares.length + 1}`,
        null,
        null,
        shares.length === 0 ? (hasUnassigned ? unassigned : {}) : {},
      ),
    );
  }
  return shares;
}

interface SplitFiadoDialogProps {
  check: CheckResponse;
  items: OrderItemResponse[];
  guests: SessionResponse['guests'];
  onClose: () => void;
  onDone: () => void;
}

export function SplitFiadoDialog({
  check,
  items,
  guests,
  onClose,
  onDone,
}: SplitFiadoDialogProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const [shares, setShares] = useState<SplitShare[]>(() => buildShares(check, items));
  const [error, setError] = useState<string | null>(null);

  const activeItems = items.filter(
    (item) => item.checkId === check.id && item.status !== 'ANULADO' && item.quantity > 0,
  );

  const customersQuery = useQuery({
    queryKey: ['clientes', 'for-split-fiado'],
    queryFn: () => api<CustomerListResponse>('/clientes?page=1&pageSize=100&isActive=true'),
  });
  const customerOptions = (customersQuery.data?.items ?? []).map((customer) => ({
    value: String(customer.id),
    label: customer.name,
    description: `${customer.documentType} ${customer.documentNumber} · Deuda S/ ${customer.totalDebt}${customer.creditLimit ? ` · Límite S/ ${customer.creditLimit}` : ''}`,
    keywords: `${customer.documentNumber} ${customer.phone ?? ''}`,
  }));

  const updateShare = (key: string, patch: Partial<SplitShare>): void => {
    setShares((current) =>
      current.map((share) => (share.key === key ? { ...share, ...patch } : share)),
    );
  };

  const setQuantity = (shareKey: string, itemId: number, value: string): void => {
    setShares((current) =>
      current.map((share) =>
        share.key === shareKey
          ? { ...share, quantities: { ...share.quantities, [itemId]: value } }
          : share,
      ),
    );
  };

  const addShare = (): void => {
    setShares((current) => [
      ...current,
      makeShare(`share-${Date.now()}-${current.length + 1}`, null, null),
    ]);
  };

  const removeShare = (key: string): void => {
    setShares((current) =>
      current.length <= 1 ? current : current.filter((share) => share.key !== key),
    );
  };

  const quantityFor = (share: SplitShare, itemId: number): number => {
    const parsed = parseQty(share.quantities[itemId] ?? '');
    return parsed ?? 0;
  };

  const shareTotal = (share: SplitShare): number => {
    let total = 0;
    for (const item of activeItems) {
      const qty = quantityFor(share, item.id);
      if (qty <= 0) continue;
      total += (Number(item.lineTotal) * qty) / item.quantity;
    }
    return Math.round((total + Number.EPSILON) * 100) / 100;
  };

  const submitMutation = useMutation({
    mutationFn: async () => {
      setError(null);
      if (activeItems.length === 0) {
        throw new Error('La cuenta no tiene consumos activos para repartir.');
      }
      if (shares.length === 0) throw new Error('Agrega al menos un comensal.');
      const entries: Array<{
        customerId?: number;
        newCustomer?: {
          documentType: DocumentType;
          documentNumber: string;
          name: string;
          phone: string | null;
        };
        guestId?: number;
        dueDate: string | null;
        notes: string | null;
        items: Array<{ orderItemId: number; quantity: number }>;
      }> = [];
      for (let index = 0; index < shares.length; index += 1) {
        const share = shares[index];
        if (!share) continue;
        const label = `Comensal ${index + 1}`;
        const entryItems = activeItems
          .map((item) => ({ orderItemId: item.id, quantity: quantityFor(share, item.id) }))
          .filter((entry) => entry.quantity > 0)
          .map((entry) => ({ orderItemId: entry.orderItemId, quantity: roundQty(entry.quantity) }));
        if (entryItems.length === 0) {
          throw new Error(`${label} no tiene productos asignados.`);
        }
        let customerPayload: {
          customerId?: number;
          newCustomer?: {
            documentType: DocumentType;
            documentNumber: string;
            name: string;
            phone: string | null;
          };
        };
        if (share.newCustomer) {
          const documentNumber = share.docNumber.trim();
          const name = share.name.trim();
          if (documentNumber.length < 5) {
            throw new Error(`${label}: ingresa un numero de documento valido.`);
          }
          if (name.length < 2) {
            throw new Error(`${label}: ingresa el nombre del cliente.`);
          }
          customerPayload = {
            newCustomer: {
              documentType: share.docType,
              documentNumber,
              name,
              phone: share.phone.trim() || null,
            },
          };
        } else {
          const customerId = Number(share.customerId);
          if (!Number.isInteger(customerId) || customerId <= 0) {
            throw new Error(`${label}: selecciona un cliente o elige cliente nuevo.`);
          }
          customerPayload = { customerId };
        }
        entries.push({
          ...customerPayload,
          ...(share.guestId !== null ? { guestId: share.guestId } : {}),
          dueDate: share.dueDate.trim() || null,
          notes: share.notes.trim() || null,
          items: entryItems,
        });
      }
      for (const item of activeItems) {
        const assigned = roundQty(
          shares.reduce((sum, share) => sum + quantityFor(share, item.id), 0),
        );
        if (Math.abs(assigned - item.quantity) > 0.0005) {
          throw new Error(
            `Las cantidades de "${item.product.name}" deben sumar exactamente ${formatQtyExact(item.quantity)} (asignadas: ${formatQtyExact(assigned)}).`,
          );
        }
      }
      return api<SplitFiadoResponse>(`/cuentas/${check.id}/fiar-repartido`, {
        method: 'POST',
        idem: newIdempotencyKey(),
        body: { entries },
      });
    },
    onSuccess: (result) => {
      toast.success(`Cuenta repartida en ${result.checks.length} subcuenta(s) fiada(s)`);
      void queryClient.invalidateQueries({ queryKey: ['session'] });
      void queryClient.invalidateQueries({ queryKey: ['tables'] });
      void queryClient.invalidateQueries({ queryKey: ['fiados'] });
      void queryClient.invalidateQueries({ queryKey: ['clientes'] });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      onDone();
    },
    onError: (submitError) => setError(errorMessage(submitError)),
  });

  const guestAlias = (guestId: number | null): string | null => {
    if (guestId === null) return null;
    return guests.find((guest) => guest.id === guestId)?.alias ?? null;
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!submitMutation.isPending && !open) onClose();
      }}
      title={`Fiar por comensal - ${check.label ?? `Cuenta #${check.id}`}`}
      description="Reparte los consumos entre comensales o clientes; cada uno genera su propia deuda fiada. La mesa se libera al repartir toda la cuenta."
      wide
      footer={
        <>
          <Button variant="secondary" disabled={submitMutation.isPending} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={submitMutation.isPending}
            disabled={activeItems.length === 0}
            onClick={() => submitMutation.mutate()}
          >
            Confirmar reparto
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-canvas/50 px-3 py-2 text-xs text-muted">
          <span>
            Total de la cuenta: <strong className="text-ink">S/ {check.total}</strong> ·{' '}
            {activeItems.length} consumo(s) activo(s)
          </span>
          <Button variant="secondary" size="sm" type="button" onClick={addShare}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Agregar comensal
          </Button>
        </div>

        <div className="space-y-3">
          {activeItems.map((item) => {
            const assigned = roundQty(
              shares.reduce((sum, share) => sum + quantityFor(share, item.id), 0),
            );
            const pending = Math.abs(assigned - item.quantity) > 0.0005;
            return (
              <div
                key={item.id}
                className={cn(
                  'rounded-xl border px-3 py-2.5',
                  pending ? 'border-amber-500/40 bg-amber-500/5' : 'border-line bg-canvas/40',
                )}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span className="font-medium text-ink">
                    {item.product.name}
                    {item.presentationName ? ` (${item.presentationName})` : ''}
                  </span>
                  <span className="text-xs text-muted">
                    {formatQty(item.quantity)} · S/ {item.lineTotal}
                    {item.createdByGuest ? ` · ${item.createdByGuest.alias}` : ''}
                    {pending ? ` · asignado ${formatQty(assigned)}` : ''}
                  </span>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  {shares.map((share, index) => (
                    <label key={share.key} className="flex items-center gap-2 text-xs">
                      <span className="min-w-0 flex-1 truncate text-muted">
                        {share.guestLabel ?? `Comensal ${index + 1}`}
                      </span>
                      <Input
                        type="number"
                        min="0"
                        max={item.quantity}
                        step="0.001"
                        aria-label={`Cantidad de ${item.product.name} para ${share.guestLabel ?? `comensal ${index + 1}`}`}
                        value={share.quantities[item.id] ?? ''}
                        onChange={(event) =>
                          setQuantity(share.key, item.id, event.target.value)
                        }
                        className="h-8 w-20 text-center text-xs"
                      />
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        <div className="space-y-3">
          {shares.map((share, index) => {
            const name = share.guestLabel ?? `Comensal ${index + 1}`;
            return (
              <div key={share.key} className="rounded-xl border border-line bg-canvas/30 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink">{name}</p>
                    <p className="text-[11px] text-muted">
                      Total estimado S/ {shareTotal(share).toFixed(2)}
                      {share.guestLabel ? ' · comensal de la mesa' : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div className="flex rounded-lg border border-line p-0.5 text-[11px]">
                      <button
                        type="button"
                        aria-pressed={!share.newCustomer}
                        onClick={() => updateShare(share.key, { newCustomer: false })}
                        className={cn(
                          'rounded-md px-2 py-1 font-medium transition-colors',
                          !share.newCustomer
                            ? 'bg-accent text-accent-ink'
                            : 'text-muted hover:text-ink',
                        )}
                      >
                        Cliente
                      </button>
                      <button
                        type="button"
                        aria-pressed={share.newCustomer}
                        onClick={() => updateShare(share.key, { newCustomer: true })}
                        className={cn(
                          'rounded-md px-2 py-1 font-medium transition-colors',
                          share.newCustomer
                            ? 'bg-accent text-accent-ink'
                            : 'text-muted hover:text-ink',
                        )}
                      >
                        Nuevo
                      </button>
                    </div>
                    {shares.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Quitar ${name}`}
                        onClick={() => removeShare(share.key)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    ) : null}
                  </div>
                </div>

                {share.newCustomer ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Field label="Tipo de documento" htmlFor={`split-doc-type-${share.key}`}>
                      <Select
                        id={`split-doc-type-${share.key}`}
                        value={share.docType}
                        onChange={(event) =>
                          updateShare(share.key, {
                            docType: event.target.value as DocumentType,
                          })
                        }
                      >
                        <option value="DNI">DNI</option>
                        <option value="RUC">RUC</option>
                        <option value="CE">CE</option>
                        <option value="PASAPORTE">Pasaporte</option>
                      </Select>
                    </Field>
                    <Field label="Numero de documento" htmlFor={`split-doc-number-${share.key}`}>
                      <Input
                        id={`split-doc-number-${share.key}`}
                        value={share.docNumber}
                        maxLength={20}
                        placeholder="Ej. 45678901"
                        onChange={(event) =>
                          updateShare(share.key, { docNumber: event.target.value })
                        }
                      />
                    </Field>
                    <Field label="Nombre o razon social" htmlFor={`split-name-${share.key}`}>
                      <Input
                        id={`split-name-${share.key}`}
                        value={share.name}
                        maxLength={120}
                        placeholder="Ej. Maria Perez"
                        onChange={(event) => updateShare(share.key, { name: event.target.value })}
                      />
                    </Field>
                    <Field label="Telefono (opcional)" htmlFor={`split-phone-${share.key}`}>
                      <Input
                        id={`split-phone-${share.key}`}
                        value={share.phone}
                        maxLength={30}
                        placeholder="Ej. 999888777"
                        onChange={(event) =>
                          updateShare(share.key, { phone: event.target.value })
                        }
                      />
                    </Field>
                  </div>
                ) : (
                  <Field label="Cliente" htmlFor={`split-customer-${share.key}`}>
                    <Combobox
                      id={`split-customer-${share.key}`}
                      value={share.customerId}
                      onChange={(value) => updateShare(share.key, { customerId: value })}
                      options={customerOptions}
                      placeholder="Selecciona el cliente..."
                      searchPlaceholder="Buscar por nombre, documento o telefono..."
                      emptyMessage="Sin clientes"
                      loading={customersQuery.isLoading}
                      aria-label={`Cliente para ${name}`}
                    />
                  </Field>
                )}

                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <Field label="Vencimiento (opcional)" htmlFor={`split-due-${share.key}`}>
                    <DatePicker
                      id={`split-due-${share.key}`}
                      value={share.dueDate}
                      onChange={(event) =>
                        updateShare(share.key, { dueDate: event.target.value })
                      }
                      placeholder="Sin vencimiento"
                    />
                  </Field>
                  <Field label="Nota (opcional)" htmlFor={`split-notes-${share.key}`}>
                    <Input
                      id={`split-notes-${share.key}`}
                      value={share.notes}
                      maxLength={200}
                      placeholder="Ej. Paga el viernes"
                      onChange={(event) => updateShare(share.key, { notes: event.target.value })}
                    />
                  </Field>
                </div>
                {share.guestId !== null && guestAlias(share.guestId) === null ? (
                  <p className="mt-1 text-[11px] text-muted">
                    Este comensal ya no figura en la sesion; se asignara como cuenta sin invitado.
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>

        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
          >
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
