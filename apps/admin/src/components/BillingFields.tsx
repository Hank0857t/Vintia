import { useQuery } from '@tanstack/react-query';
import type { BillingRequestInput, DocumentType } from '@vintia/shared';
import { Combobox } from './Combobox';
import { Field, Input, Select } from './ui';
import { api } from '../lib/api';
import { cn } from '../lib/cn';
import type { CustomerListResponse } from '../lib/types';

export type BillingChoice = 'TICKET' | 'BOLETA' | 'FACTURA';

export interface BillingSelection {
  choice: BillingChoice;
  mode: 'none' | 'existing' | 'new';
  customerId: string;
  docType: DocumentType;
  docNumber: string;
  name: string;
  address: string;
  email: string;
}

export const EMPTY_BILLING_SELECTION: BillingSelection = {
  choice: 'TICKET',
  mode: 'none',
  customerId: '',
  docType: 'DNI',
  docNumber: '',
  name: '',
  address: '',
  email: '',
};

export function defaultBillingSelection(
  choice: BillingChoice = 'TICKET',
): BillingSelection {
  return {
    ...EMPTY_BILLING_SELECTION,
    choice,
    mode: choice === 'FACTURA' ? 'existing' : 'none',
    docType: choice === 'FACTURA' ? 'RUC' : 'DNI',
  };
}

/** Convierte la seleccion del panel al payload de la API. Lanza Error si falta algo. */
export function billingSelectionPayload(
  selection: BillingSelection,
): BillingRequestInput | undefined {
  if (selection.choice === 'TICKET') return undefined;
  const documentType = selection.choice;
  if (selection.mode === 'none') {
    if (documentType === 'FACTURA') {
      throw new Error('La factura requiere un cliente con RUC.');
    }
    return { documentType };
  }
  if (selection.mode === 'existing') {
    const customerId = Number(selection.customerId);
    if (!Number.isInteger(customerId) || customerId <= 0) {
      throw new Error(
        documentType === 'FACTURA'
          ? 'Selecciona un cliente con RUC para la factura.'
          : 'Selecciona un cliente o elige consumidor final.',
      );
    }
    return { documentType, customerId };
  }
  const docType = documentType === 'FACTURA' ? 'RUC' : selection.docType;
  const docNumber = selection.docNumber.trim();
  const name = selection.name.trim();
  if (documentType === 'FACTURA' && (docType !== 'RUC' || !/^\d{11}$/.test(docNumber))) {
    throw new Error('La factura requiere un RUC de 11 digitos.');
  }
  if (docNumber.length < 5) {
    throw new Error('Ingresa un numero de documento valido.');
  }
  if (name.length < 2) {
    throw new Error('Ingresa el nombre o razon social del cliente.');
  }
  return {
    documentType,
    newCustomer: {
      documentType: docType,
      documentNumber: docNumber,
      name,
      address: selection.address.trim() || null,
      email: selection.email.trim() || null,
      phone: null,
    },
  };
}

interface BillingFieldsProps {
  value: BillingSelection;
  onChange: (next: BillingSelection) => void;
  disabled?: boolean;
  /** En Mostrador fiado no se permite comprobante. */
  allowComprobante?: boolean;
}

const CHOICES: Array<{ value: BillingChoice; label: string }> = [
  { value: 'TICKET', label: 'Ticket interno' },
  { value: 'BOLETA', label: 'Boleta' },
  { value: 'FACTURA', label: 'Factura' },
];

export function BillingFields({
  value,
  onChange,
  disabled = false,
  allowComprobante = true,
}: BillingFieldsProps): React.JSX.Element {
  const update = (patch: Partial<BillingSelection>): void =>
    onChange({ ...value, ...patch });
  const needsCustomer = value.choice !== 'TICKET' && value.mode !== 'none';
  const customersQuery = useQuery({
    queryKey: ['clientes', 'for-billing'],
    queryFn: () => api<CustomerListResponse>('/clientes?page=1&pageSize=100&isActive=true'),
    enabled: needsCustomer && value.mode === 'existing',
  });
  const customerOptions = (customersQuery.data?.items ?? []).map((customer) => ({
    value: String(customer.id),
    label: customer.name,
    description: `${customer.documentType} ${customer.documentNumber} · S/ ${customer.totalDebt}`,
    keywords: `${customer.documentNumber} ${customer.phone ?? ''}`,
  }));

  if (!allowComprobante) return <div />;

  return (
    <div className="space-y-3 rounded-xl border border-line bg-canvas/40 p-3">
      <div>
        <p className="mb-1.5 text-xs font-medium text-muted">Comprobante</p>
        <div className="grid grid-cols-3 gap-2">
          {CHOICES.map((option) => {
            const active = value.choice === option.value;
            return (
              <button
                key={option.value}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() =>
                  onChange({
                    ...value,
                    choice: option.value,
                    mode: option.value === 'FACTURA' ? 'existing' : 'none',
                    docType: option.value === 'FACTURA' ? 'RUC' : 'DNI',
                  })
                }
                className={cn(
                  'rounded-lg border px-2 py-2 text-xs font-semibold transition-colors',
                  active
                    ? 'border-accent bg-accent/[0.12] text-ink'
                    : 'border-line bg-canvas/40 text-muted hover:text-ink',
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        {value.choice === 'TICKET' ? (
          <p className="mt-1.5 text-[11px] text-muted">
            Sin comprobante electronico: se imprime el ticket interno segun la configuracion.
          </p>
        ) : (
          <p className="mt-1.5 text-[11px] text-muted">
            El comprobante incluye todos los items de esta venta. Para separar productos
            preparados, divide la cuenta antes de cobrar.
          </p>
        )}
      </div>

      {value.choice !== 'TICKET' ? (
        <>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {value.choice === 'BOLETA' ? (
              <button
                type="button"
                disabled={disabled}
                aria-pressed={value.mode === 'none'}
                onClick={() => update({ mode: 'none' })}
                className={cn(
                  'rounded-lg border px-2.5 py-1.5 font-medium',
                  value.mode === 'none'
                    ? 'border-accent bg-accent/[0.12] text-ink'
                    : 'border-line text-muted hover:text-ink',
                )}
              >
                Consumidor final
              </button>
            ) : null}
            <button
              type="button"
              disabled={disabled}
              aria-pressed={value.mode === 'existing'}
              onClick={() => update({ mode: 'existing' })}
              className={cn(
                'rounded-lg border px-2.5 py-1.5 font-medium',
                value.mode === 'existing'
                  ? 'border-accent bg-accent/[0.12] text-ink'
                  : 'border-line text-muted hover:text-ink',
              )}
            >
              Cliente registrado
            </button>
            <button
              type="button"
              disabled={disabled}
              aria-pressed={value.mode === 'new'}
              onClick={() => update({ mode: 'new' })}
              className={cn(
                'rounded-lg border px-2.5 py-1.5 font-medium',
                value.mode === 'new'
                  ? 'border-accent bg-accent/[0.12] text-ink'
                  : 'border-line text-muted hover:text-ink',
              )}
            >
              Cliente nuevo
            </button>
          </div>

          {value.mode === 'existing' ? (
            <Field label={value.choice === 'FACTURA' ? 'Cliente con RUC' : 'Cliente'} htmlFor="billing-customer">
              <Combobox
                id="billing-customer"
                value={value.customerId}
                onChange={(customerId) => update({ customerId })}
                options={
                  value.choice === 'FACTURA'
                    ? customerOptions.filter((option) => option.description.includes('RUC'))
                    : customerOptions
                }
                placeholder="Selecciona el cliente..."
                searchPlaceholder="Buscar por nombre o documento..."
                emptyMessage="Sin clientes"
                loading={customersQuery.isLoading}
                aria-label="Cliente del comprobante"
              />
            </Field>
          ) : null}

          {value.mode === 'new' ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label="Tipo de documento" htmlFor="billing-doc-type">
                <Select
                  id="billing-doc-type"
                  value={value.choice === 'FACTURA' ? 'RUC' : value.docType}
                  disabled={disabled || value.choice === 'FACTURA'}
                  onChange={(event) => update({ docType: event.target.value as DocumentType })}
                >
                  {value.choice === 'FACTURA' ? (
                    <option value="RUC">RUC</option>
                  ) : (
                    <>
                      <option value="DNI">DNI</option>
                      <option value="RUC">RUC</option>
                      <option value="CE">CE</option>
                      <option value="PASAPORTE">Pasaporte</option>
                    </>
                  )}
                </Select>
              </Field>
              <Field label="Numero de documento" htmlFor="billing-doc-number">
                <Input
                  id="billing-doc-number"
                  value={value.docNumber}
                  maxLength={20}
                  disabled={disabled}
                  placeholder={value.choice === 'FACTURA' ? 'RUC de 11 digitos' : 'Ej. 45678901'}
                  onChange={(event) => update({ docNumber: event.target.value })}
                />
              </Field>
              <Field label="Nombre o razon social" htmlFor="billing-name">
                <Input
                  id="billing-name"
                  value={value.name}
                  maxLength={120}
                  disabled={disabled}
                  placeholder="Ej. Maria Perez"
                  onChange={(event) => update({ name: event.target.value })}
                />
              </Field>
              <Field label="Direccion (opcional)" htmlFor="billing-address">
                <Input
                  id="billing-address"
                  value={value.address}
                  maxLength={250}
                  disabled={disabled}
                  placeholder="Opcional"
                  onChange={(event) => update({ address: event.target.value })}
                />
              </Field>
              <Field label="Correo (opcional)" htmlFor="billing-email" className="sm:col-span-2">
                <Input
                  id="billing-email"
                  type="email"
                  value={value.email}
                  maxLength={150}
                  disabled={disabled}
                  placeholder="Opcional"
                  onChange={(event) => update({ email: event.target.value })}
                />
              </Field>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
