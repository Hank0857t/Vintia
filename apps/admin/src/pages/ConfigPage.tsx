import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Clock3,
  ImagePlus,
  Info,
  Palette,
  Printer,
  QrCode,
  Save,
  Store,
  Trash2,
  Undo2,
  Wallet,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { type ClockMethod, type TaxAffectation } from '@vintia/shared';
import { ImageCropDialog, type ImageCropRect } from '../components/ImageCropDialog';
import { SectionTabs } from '../components/SectionTabs';
import {
  Button,
  Card,
  ErrorState,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
  Textarea,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey, refreshMe } from '../lib/api';
import { cn } from '../lib/cn';
import { formatDateTime } from '../lib/format';
import type { LocalSettingsResponse } from '../lib/types';

interface ConfigForm {
  businessName: string;
  tradeName: string;
  taxId: string;
  fiscalAddress: string;
  logoUrl: string | null;
  primaryColor: string;
  taxRate: string;
  defaultTaxAffectation: TaxAffectation;
  requireOrderConfirmation: boolean;
  customerCancelWindowMinutes: string;
  blockQrOrdersWithoutStaff: boolean;
  pendingEscalationMinutes: string;
  pendingOrderTtlMinutes: string;
  autoCloseToleranceMinutes: string;
  attendanceQrRotationSeconds: string;
  activeClockMethods: ClockMethod[];
  autoGuidesEnabled: boolean;
  debtReminderDaysBefore: string;
  debtOverdueGraceDays: string;
  blockNewDebtsWhenOverdue: boolean;
  ticketPaperWidth: '58' | '80';
  autoPrintTicket: boolean;
}

const CLOCK_METHODS: Array<{ value: 'APP' | 'QR' | 'MANUAL'; label: string; hint: string }> = [
  { value: 'APP', label: 'App', hint: 'Botón en Mi asistencia' },
  { value: 'QR', label: 'QR del local', hint: 'Código rotativo de 6 dígitos' },
  { value: 'MANUAL', label: 'Manual', hint: 'Solo supervisor con corrección' },
];

function toForm(settings: LocalSettingsResponse): ConfigForm {
  return {
    businessName: settings.businessName ?? '',
    tradeName: settings.tradeName ?? '',
    taxId: settings.taxId ?? '',
    fiscalAddress: settings.fiscalAddress ?? '',
    logoUrl: settings.logoUrl,
    primaryColor: settings.primaryColor,
    taxRate: String(Number(settings.taxRate)),
    defaultTaxAffectation: settings.defaultTaxAffectation,
    requireOrderConfirmation: settings.requireOrderConfirmation,
    customerCancelWindowMinutes: String(settings.customerCancelWindowMinutes),
    blockQrOrdersWithoutStaff: settings.blockQrOrdersWithoutStaff,
    pendingEscalationMinutes: String(settings.pendingEscalationMinutes),
    pendingOrderTtlMinutes: String(settings.pendingOrderTtlMinutes),
    autoCloseToleranceMinutes: String(settings.autoCloseToleranceMinutes),
    attendanceQrRotationSeconds: String(settings.attendanceQrRotationSeconds),
    activeClockMethods: settings.activeClockMethods,
    autoGuidesEnabled: settings.autoGuidesEnabled,
    debtReminderDaysBefore: String(settings.debtReminderDaysBefore),
    debtOverdueGraceDays: String(settings.debtOverdueGraceDays),
    blockNewDebtsWhenOverdue: settings.blockNewDebtsWhenOverdue,
    ticketPaperWidth: settings.ticketPaperWidth === 58 ? '58' : '80',
    autoPrintTicket: settings.autoPrintTicket,
  };
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-7 w-12 shrink-0 rounded-full border transition-colors duration-200',
        checked ? 'border-transparent bg-accent' : 'border-line bg-panel',
      )}
    >
      <span
        className={cn(
          'absolute top-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-line bg-surface transition-transform duration-200',
          checked ? 'translate-x-[1.55rem]' : 'translate-x-0.5',
        )}
        aria-hidden="true"
      />
    </button>
  );
}

function SettingRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}): React.JSX.Element {
  return (
    <div className="flex items-start justify-between gap-3 rounded-xl border border-line bg-canvas/40 px-3.5 py-3">
      <div>
        <p className="text-sm font-medium text-ink">{title}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">{description}</p>
      </div>
      <Toggle checked={checked} onChange={onChange} label={title} />
    </div>
  );
}

function SectionHeading({
  icon: Icon,
  title,
  description,
}: {
  icon: typeof Store;
  title: string;
  description?: string;
}): React.JSX.Element {
  return (
    <div className="mb-4 flex items-start gap-2.5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-panel text-accent">
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <div>
        <h2 className="font-display text-base font-semibold text-ink">{title}</h2>
        {description ? <p className="mt-0.5 text-xs text-muted">{description}</p> : null}
      </div>
    </div>
  );
}

function ConfigForm({
  initial,
  onSaved,
}: {
  initial: LocalSettingsResponse;
  onSaved: (updated: LocalSettingsResponse) => void;
}): React.JSX.Element {
  const [form, setForm] = useState<ConfigForm>(() => toForm(initial));
  const [tab, setTab] = useState<'negocio' | 'pedidos' | 'ticket' | 'fiados' | 'asistencia' | 'marca'>('negocio');
  const [formError, setFormError] = useState<string | null>(null);
  const [cropFile, setCropFile] = useState<File | null>(null);

  const update = <K extends keyof ConfigForm>(key: K, value: ConfigForm[K]): void =>
    setForm((current) => ({ ...current, [key]: value }));

  const toggleMethod = (method: ClockMethod): void => {
    setForm((current) => {
      const exists = current.activeClockMethods.includes(method);
      const next = exists
        ? current.activeClockMethods.filter((item) => item !== method)
        : [...current.activeClockMethods, method];
      return { ...current, activeClockMethods: next };
    });
  };

  const uploadLogoMutation = useMutation({
    mutationFn: async (input: { dataUrl: string; crop: ImageCropRect | null }) => {
      setFormError(null);
      return api<LocalSettingsResponse>('/configuracion/local/logo', {
        method: 'POST',
        idem: newIdempotencyKey(),
        body: { dataUrl: input.dataUrl, ...(input.crop ? { crop: input.crop } : {}) },
      });
    },
    onSuccess: (updated) => {
      update('logoUrl', updated.logoUrl);
      onSaved(updated);
      toast.success('Logo actualizado');
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      if (!/^#[0-9a-fA-F]{6}$/.test(form.primaryColor)) {
        throw new Error('Elige un color de marca hexadecimal válido (#RRGGBB).');
      }
      const taxRate = Number(form.taxRate);
      const cancelWindow = Number(form.customerCancelWindowMinutes);
      const escalation = Number(form.pendingEscalationMinutes);
      const orderTtl = Number(form.pendingOrderTtlMinutes);
      const tolerance = Number(form.autoCloseToleranceMinutes);
      const rotation = Number(form.attendanceQrRotationSeconds);
      const debtReminderDays = Number(form.debtReminderDaysBefore);
      const debtGraceDays = Number(form.debtOverdueGraceDays);
      if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
        throw new Error('Ingresa una tasa de IGV válida (0 a 100).');
      }
      if (!Number.isInteger(cancelWindow) || cancelWindow < 0 || cancelWindow > 60) {
        throw new Error('La ventana de cancelación debe ser un entero entre 0 y 60 minutos.');
      }
      if (!Number.isInteger(escalation) || escalation < 0 || escalation > 1440) {
        throw new Error('El escalamiento debe ser un entero entre 0 y 1440 minutos.');
      }
      if (!Number.isInteger(orderTtl) || orderTtl < 0 || orderTtl > 1440) {
        throw new Error('El vencimiento de pedidos debe ser un entero entre 0 y 1440 minutos.');
      }
      if (!Number.isInteger(tolerance) || tolerance < 0 || tolerance > 240) {
        throw new Error('La tolerancia de cierre debe ser un entero entre 0 y 240 minutos.');
      }
      if (!Number.isInteger(rotation) || rotation < 5 || rotation > 300) {
        throw new Error('La rotación del QR debe ser un entero entre 5 y 300 segundos.');
      }
      if (!Number.isInteger(debtReminderDays) || debtReminderDays < 0 || debtReminderDays > 30) {
        throw new Error('Los días de aviso de deudas deben ser un entero entre 0 y 30.');
      }
      if (!Number.isInteger(debtGraceDays) || debtGraceDays < 0 || debtGraceDays > 30) {
        throw new Error('Los días de gracia de deudas deben ser un entero entre 0 y 30.');
      }
      if (form.activeClockMethods.length === 0) {
        throw new Error('Selecciona al menos un método de marcación de asistencia.');
      }
      return api<LocalSettingsResponse>('/configuracion/local', {
        method: 'PATCH',
        idem: newIdempotencyKey(),
        body: {
          businessName: form.businessName.trim() || null,
          tradeName: form.tradeName.trim() || null,
          taxId: form.taxId.trim() || null,
          fiscalAddress: form.fiscalAddress.trim() || null,
          logoUrl: form.logoUrl,
          primaryColor: form.primaryColor,
          taxRate,
          defaultTaxAffectation: form.defaultTaxAffectation,
          requireOrderConfirmation: form.requireOrderConfirmation,
          customerCancelWindowMinutes: cancelWindow,
          blockQrOrdersWithoutStaff: form.blockQrOrdersWithoutStaff,
          pendingEscalationMinutes: escalation,
          pendingOrderTtlMinutes: orderTtl,
          autoCloseToleranceMinutes: tolerance,
          attendanceQrRotationSeconds: rotation,
          activeClockMethods: form.activeClockMethods,
          autoGuidesEnabled: form.autoGuidesEnabled,
          debtReminderDaysBefore: debtReminderDays,
          debtOverdueGraceDays: debtGraceDays,
          blockNewDebtsWhenOverdue: form.blockNewDebtsWhenOverdue,
          ticketPaperWidth: form.ticketPaperWidth === '58' ? 58 : 80,
          autoPrintTicket: form.autoPrintTicket,
        },
      });
    },
    onSuccess: (updated) => {
      toast.success('Configuración guardada');
      onSaved(updated);
      void refreshMe().catch(() => undefined);
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const displayName =
    form.tradeName.trim() || form.businessName.trim() || 'Nombre de tu local';
  const initialForDiscard = toForm(initial);
  const dirty = JSON.stringify(form) !== JSON.stringify(initialForDiscard);

  return (
    <form
      className="space-y-4"
      data-tour="config-form"
      onSubmit={(event) => {
        event.preventDefault();
        saveMutation.mutate();
      }}
    >
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Secciones de configuración">
        {([
          ['negocio', 'Negocio'],
          ['pedidos', 'Pedidos QR'],
          ['ticket', 'Ticket interno'],
          ['fiados', 'Fiados'],
          ['asistencia', 'Asistencia'],
          ['marca', 'Marca'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              'rounded-xl border px-3 py-2 text-xs font-semibold transition-colors',
              tab === key
                ? 'border-accent bg-accent text-accent-ink'
                : 'border-line bg-panel/60 text-muted hover:text-ink',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div>
        <div className="space-y-4">
<div className={cn(tab !== 'negocio' && 'hidden')}>
          <Card>
            <SectionHeading
              icon={Store}
              title="Datos del negocio"
              description="Datos fiscales y nombre que aparecen en el panel y comprobantes."
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nombre del local" htmlFor="cfg-business" className="sm:col-span-2">
                <Input
                  id="cfg-business"
                  value={form.businessName}
                  maxLength={120}
                  onChange={(event) => update('businessName', event.target.value)}
                />
              </Field>
              <Field label="Nombre comercial" htmlFor="cfg-trade">
                <Input
                  id="cfg-trade"
                  value={form.tradeName}
                  maxLength={120}
                  onChange={(event) => update('tradeName', event.target.value)}
                />
              </Field>
              <Field label="RUC (opcional)" htmlFor="cfg-taxid">
                <Input
                  id="cfg-taxid"
                  value={form.taxId}
                  maxLength={20}
                  onChange={(event) => update('taxId', event.target.value)}
                />
              </Field>
              <Field label="Afectación del IGV por defecto" htmlFor="cfg-tax-affectation" className="sm:col-span-2">
                <Select
                  id="cfg-tax-affectation"
                  value={form.defaultTaxAffectation}
                  onChange={(event) =>
                    update('defaultTaxAffectation', event.target.value as TaxAffectation)
                  }
                >
                  <option value="GRAVADO">Gravado (IGV)</option>
                  <option value="EXONERADO">Exonerado</option>
                  <option value="INAFECTO">Inafecto al IGV</option>
                  <option value="EXPORTACION">Exportación</option>
                  <option value="GRATUITO">Gratuito (cortesía)</option>
                </Select>
                <p className="text-xs text-muted">
                  Se aplica a los productos nuevos. Los productos existentes conservan su
                  afectación.
                </p>
              </Field>
              {form.defaultTaxAffectation === 'GRAVADO' ? (
                <Field label="Tasa total de impuestos por defecto (%)" htmlFor="cfg-taxrate">
                  <Input
                    id="cfg-taxrate"
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    value={form.taxRate}
                    onChange={(event) => update('taxRate', event.target.value)}
                  />
                  <p className="text-xs text-muted">
                    Incluye IGV e IPM: 18 para el régimen general o 10.5 para restaurantes MYPE en 2026.
                  </p>
                </Field>
              ) : null}
              <Field
                label="Dirección fiscal (opcional)"
                htmlFor="cfg-address"
                className="sm:col-span-2"
              >
                <Textarea
                  id="cfg-address"
                  value={form.fiscalAddress}
                  maxLength={250}
                  onChange={(event) => update('fiscalAddress', event.target.value)}
                />
              </Field>
            </div>
          </Card>
          </div>

<div className={cn(tab !== 'pedidos' && 'hidden')}>
          <Card>
            <SectionHeading
              icon={QrCode}
              title="Pedidos de clientes por QR"
              description="Controla cómo se reciben, confirman y vencen los pedidos de las mesas."
            />
            <div className="space-y-3">
              <SettingRow
                title="Exigir confirmación del personal"
                description="El pedido QR nace «Por confirmar» y no notifica hasta que el personal lo confirma."
                checked={form.requireOrderConfirmation}
                onChange={(next) => update('requireOrderConfirmation', next)}
              />
              <SettingRow
                title="Bloquear pedidos QR sin personal de turno"
                description="El cliente ve «Pronto te atenderemos» si no hay personal disponible."
                checked={form.blockQrOrdersWithoutStaff}
                onChange={(next) => update('blockQrOrdersWithoutStaff', next)}
              />
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Cancelación del cliente (min)" htmlFor="cfg-cancel-window">
                  <Input
                    id="cfg-cancel-window"
                    type="number"
                    min="0"
                    max="60"
                    step="1"
                    value={form.customerCancelWindowMinutes}
                    onChange={(event) =>
                      update('customerCancelWindowMinutes', event.target.value)
                    }
                  />
                  <p className="text-[11px] text-muted">0 desactiva la cancelación.</p>
                </Field>
                <Field label="Escalamiento (min)" htmlFor="cfg-escalation">
                  <Input
                    id="cfg-escalation"
                    type="number"
                    min="0"
                    max="1440"
                    step="1"
                    value={form.pendingEscalationMinutes}
                    onChange={(event) => update('pendingEscalationMinutes', event.target.value)}
                  />
                  <p className="text-[11px] text-muted">0 desactiva el aviso.</p>
                </Field>
                <Field label="Vencimiento de pedidos (min)" htmlFor="cfg-order-ttl">
                  <Input
                    id="cfg-order-ttl"
                    type="number"
                    min="0"
                    max="1440"
                    step="1"
                    value={form.pendingOrderTtlMinutes}
                    onChange={(event) => update('pendingOrderTtlMinutes', event.target.value)}
                  />
                  <p className="text-[11px] text-muted">0 desactiva la anulación automática.</p>
                </Field>
              </div>
            </div>
          </Card>
          </div>

<div className={cn(tab !== 'ticket' && 'hidden')}>
          <Card>
            <SectionHeading
              icon={Printer}
              title="Ticket interno"
              description="Ancho de la ticketera térmica y autoimpresión al cobrar sin comprobante."
            />
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Ancho del papel" htmlFor="cfg-ticket-width">
                  <Select
                    id="cfg-ticket-width"
                    value={form.ticketPaperWidth}
                    onChange={(event) =>
                      update('ticketPaperWidth', event.target.value as '58' | '80')
                    }
                  >
                    <option value="58">58 / 57 mm (angosto)</option>
                    <option value="80">80 mm (estándar)</option>
                  </Select>
                  <p className="text-[11px] text-muted">
                    Debe coincidir con la impresora instalada en la caja.
                  </p>
                </Field>
              </div>
              <SettingRow
                title="Imprimir ticket automáticamente"
                description="Al cobrar una cuenta o venta sin boleta/factura, se abre la impresión del ticket interno en este navegador."
                checked={form.autoPrintTicket}
                onChange={(next) => update('autoPrintTicket', next)}
              />
            </div>
          </Card>
          </div>

<div className={cn(tab !== 'fiados' && 'hidden')}>
          <Card>
            <SectionHeading
              icon={Wallet}
              title="Fiados y vencimientos"
              description="Avisos de deudas por vencer o vencidas y bloqueo de nuevos fiados."
            />
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Avisar días antes del vencimiento" htmlFor="cfg-debt-reminder">
                  <Input
                    id="cfg-debt-reminder"
                    type="number"
                    min="0"
                    max="30"
                    step="1"
                    value={form.debtReminderDaysBefore}
                    onChange={(event) => update('debtReminderDaysBefore', event.target.value)}
                  />
                  <p className="text-[11px] text-muted">
                    Aviso único al entrar en esta ventana (0 = solo el día de vencimiento).
                  </p>
                </Field>
                <Field label="Días de gracia tras el vencimiento" htmlFor="cfg-debt-grace">
                  <Input
                    id="cfg-debt-grace"
                    type="number"
                    min="0"
                    max="30"
                    step="1"
                    value={form.debtOverdueGraceDays}
                    onChange={(event) => update('debtOverdueGraceDays', event.target.value)}
                  />
                  <p className="text-[11px] text-muted">
                    Retrasa el aviso de deuda vencida; el bloqueo por mora no usa gracia.
                  </p>
                </Field>
              </div>
              <SettingRow
                title="Bloquear nuevos fiados con deuda vencida"
                description="Si el cliente tiene una deuda vencida con saldo, no se permite fiarle otra cuenta desde mesa, mostrador ni reparto."
                checked={form.blockNewDebtsWhenOverdue}
                onChange={(next) => update('blockNewDebtsWhenOverdue', next)}
              />
            </div>
          </Card>
          </div>

<div className={cn(tab !== 'asistencia' && 'hidden')}>
          <Card>
            <SectionHeading
              icon={Clock3}
              title="Asistencia y guías"
              description="Métodos de marcación, cierre automático y guías del personal."
            />
            <div className="space-y-3">
              <div>
                <p className="mb-2 text-xs font-medium text-muted">
                  Métodos de marcación activos
                </p>
                <div className="grid gap-2 sm:grid-cols-3">
                  {CLOCK_METHODS.map((method) => {
                    const active = form.activeClockMethods.includes(method.value);
                    return (
                      <label
                        key={method.value}
                        className={cn(
                          'flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 text-sm transition-colors',
                          active
                            ? 'border-accent/50 bg-accent/10'
                            : 'border-line bg-canvas/40 hover:border-line',
                        )}
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
                          checked={active}
                          onChange={() => toggleMethod(method.value)}
                        />
                        <span>
                          <span className="block font-medium text-ink">{method.label}</span>
                          <span className="block text-[11px] text-muted">{method.hint}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Tolerancia de cierre automático (min)" htmlFor="cfg-tolerance">
                  <Input
                    id="cfg-tolerance"
                    type="number"
                    min="0"
                    max="240"
                    step="1"
                    value={form.autoCloseToleranceMinutes}
                    onChange={(event) => update('autoCloseToleranceMinutes', event.target.value)}
                  />
                </Field>
                <Field label="Rotación del QR (segundos)" htmlFor="cfg-rotation">
                  <Input
                    id="cfg-rotation"
                    type="number"
                    min="5"
                    max="300"
                    step="1"
                    value={form.attendanceQrRotationSeconds}
                    onChange={(event) => update('attendanceQrRotationSeconds', event.target.value)}
                  />
                </Field>
              </div>
              <SettingRow
                title="Guías automáticas del local"
                description="Ofrece recorridos guiados al personal al visitar una pantalla por primera vez."
                checked={form.autoGuidesEnabled}
                onChange={(next) => update('autoGuidesEnabled', next)}
              />
            </div>
          </Card>
          </div>
          <div className={cn(tab !== 'marca' && 'hidden')}>
            <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
<Card>
              <SectionHeading
                icon={Palette}
                title="Marca del local"
                description="Visible en la carta del cliente por QR y en las tarjetas de mesa."
              />
              <div className="rounded-xl border border-line bg-canvas/60 p-4">
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl text-lg font-bold"
                    style={{
                      backgroundColor: form.primaryColor,
                      color: '#111111',
                    }}
                  >
                    {form.logoUrl ? (
                      <img
                        src={form.logoUrl}
                        alt="Logo del local"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      displayName.slice(0, 1).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink">{displayName}</p>
                    <p className="text-[11px] text-muted">Vista previa de marca</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:bg-line/70">
                    <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                    {uploadLogoMutation.isPending ? 'Subiendo…' : 'Subir logo'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="sr-only"
                      disabled={uploadLogoMutation.isPending}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (!file) return;
                        if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
                          setFormError('Usa una imagen PNG, JPG, WebP o GIF.');
                          return;
                        }
                        if (file.size > 5 * 1024 * 1024) {
                          setFormError('El logo no puede superar 5 MB.');
                          return;
                        }
                        setFormError(null);
                        setCropFile(file);
                      }}
                    />
                  </label>
                  {form.logoUrl ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => update('logoUrl', null)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Quitar
                    </Button>
                  ) : null}
                </div>
                <p className="mt-2 text-[11px] text-muted">PNG, JPG, WebP o GIF, máximo 5 MB.</p>
              </div>

              <div className="mt-4">
                <Field label="Color de marca" htmlFor="cfg-color">
                  <div className="flex items-center gap-2">
                    <input
                      id="cfg-color"
                      type="color"
                      value={form.primaryColor}
                      className="h-10 w-12 cursor-pointer rounded-lg border border-line bg-canvas p-1"
                      onChange={(event) => update('primaryColor', event.target.value)}
                    />
                    <Input
                      aria-label="Color de marca hexadecimal"
                      value={form.primaryColor}
                      maxLength={7}
                      onChange={(event) => update('primaryColor', event.target.value.trim())}
                    />
                  </div>
                </Field>
                <div
                  className="mt-3 w-full rounded-lg px-3 py-2.5 text-center text-sm font-semibold"
                  style={{
                    backgroundColor: form.primaryColor,
                    color: '#111111',
                  }}
                >
                  Botón de ejemplo
                </div>
              </div>
            </Card>

            <Card>
              <SectionHeading icon={Info} title="Datos fijos del local" />
              <dl className="space-y-2.5 text-sm">
                <div className="flex justify-between gap-3 border-b border-line pb-2.5">
                  <dt className="text-muted">Moneda</dt>
                  <dd className="font-mono text-xs text-ink">{initial.currency}</dd>
                </div>
                <div className="flex justify-between gap-3 border-b border-line pb-2.5">
                  <dt className="text-muted">Zona horaria</dt>
                  <dd className="font-mono text-xs text-ink">America/Lima</dd>
                </div>
                <div className="flex justify-between gap-3 border-b border-line pb-2.5">
                  <dt className="text-muted">Local ID</dt>
                  <dd className="font-mono text-xs text-ink">N.° {initial.branchId}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Última actualización</dt>
                  <dd className="text-right text-xs text-ink">
                    {formatDateTime(initial.updatedAt)}
                  </dd>
                </div>
              </dl>
              <p className="mt-3 text-[11px] leading-relaxed text-muted">
                Cada cambio queda registrado en el historial como «config.local.updated».
              </p>
            </Card>
            </div>
          </div>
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

      <div
        className="sticky bottom-2 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface py-3 pl-4 pr-24 sm:pr-36"
        data-tour="config-save"
      >
        <p className={cn('text-xs', dirty ? 'text-accent' : 'text-muted')}>
          {dirty ? 'Tienes cambios sin guardar.' : 'Sin cambios pendientes.'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={!dirty || saveMutation.isPending}
            onClick={() => {
              setForm(toForm(initial));
              setFormError(null);
            }}
          >
            <Undo2 className="h-4 w-4" aria-hidden="true" />
            Descartar cambios
          </Button>
          <Button type="submit" loading={saveMutation.isPending} disabled={!dirty}>
            <Save className="h-4 w-4" aria-hidden="true" />
            Guardar configuración
          </Button>
        </div>
      </div>

      <ImageCropDialog
        open={cropFile !== null}
        file={cropFile}
        title="Ajustar logo del local"
        description="Recorta en cuadrado y centra el logo. Se guardará en 512 × 512 px."
        aspect={1}
        outputWidth={512}
        outputHeight={512}
        onCancel={() => setCropFile(null)}
        onError={(message) => setFormError(message)}
        onConfirm={(dataUrl, crop) => {
          setCropFile(null);
          uploadLogoMutation.mutate({ dataUrl, crop });
        }}
      />
    </form>
  );
}

export function ConfigPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['config', 'local'],
    queryFn: () => api<LocalSettingsResponse>('/configuracion/local'),
  });

  return (
    <div>
      <PageHeader
        title="Configuración del local"
        subtitle="Marca, pedidos QR, asistencia y guías del local."
      />
      <SectionTabs section="/sistema" />
      {query.isLoading ? <LoadingBlock /> : null}
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data ? (
        <ConfigForm
          initial={query.data}
          onSaved={(updated) => {
            queryClient.setQueryData(['config', 'local'], updated);
            void queryClient.invalidateQueries({ queryKey: ['config', 'local'] });
          }}
        />
      ) : null}
    </div>
  );
}
