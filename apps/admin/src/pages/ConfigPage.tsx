import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Clock3,
  FileText,
  Gift,
  ImagePlus,
  Info,
  Palette,
  Plus,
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
import type { LocalSettingsResponse, ProductListResponse } from '../lib/types';

interface RoulettePrizeForm {
  productId: string;
  presentationId: string;
  probabilityPercent: string;
  isActive: boolean;
}

interface ConfigForm {
  businessName: string;
  tradeName: string;
  taxId: string;
  fiscalAddress: string;
  logoUrl: string | null;
  loginImageUrl: string | null;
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
  useTakeawayPriceForBilling: boolean;
  rouletteEnabled: boolean;
  roulettePrizes: RoulettePrizeForm[];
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
    loginImageUrl: settings.loginImageUrl,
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
    useTakeawayPriceForBilling: settings.useTakeawayPriceForBilling,
    rouletteEnabled: settings.rouletteEnabled,
    roulettePrizes: (settings.roulettePrizes ?? []).map((prize) => ({
      productId: String(prize.productId),
      presentationId: prize.presentationId === null ? '' : String(prize.presentationId),
      probabilityPercent: String(Number(prize.probabilityPercent)),
      isActive: prize.isActive,
    })),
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
  const [tab, setTab] = useState<'negocio' | 'pedidos' | 'ticket' | 'comprobantes' | 'fiados' | 'asistencia' | 'marca' | 'ruleta'>('negocio');
  const [formError, setFormError] = useState<string | null>(null);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [loginCropFile, setLoginCropFile] = useState<File | null>(null);
  const productsQuery = useQuery({
    queryKey: ['products', 'for-ruleta'],
    queryFn: () => api<ProductListResponse>('/productos?page=1&pageSize=100&isActive=true'),
  });
  const rouletteProducts = productsQuery.data?.items ?? [];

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

  const updateRoulettePrize = (
    index: number,
    patch: Partial<RoulettePrizeForm>,
  ): void => {
    setForm((current) => ({
      ...current,
      roulettePrizes: current.roulettePrizes.map((prize, i) =>
        i === index ? { ...prize, ...patch } : prize,
      ),
    }));
  };

  const addRoulettePrize = (): void => {
    const firstProduct = rouletteProducts.find((product) => product.isActive);
    setForm((current) => ({
      ...current,
      roulettePrizes: [
        ...current.roulettePrizes,
        {
          productId: firstProduct ? String(firstProduct.id) : '',
          presentationId: '',
          probabilityPercent: current.roulettePrizes.length === 0 ? '100' : '10',
          isActive: true,
        },
      ],
    }));
  };

  const uploadLoginImageMutation = useMutation({
    mutationFn: async (input: { dataUrl: string; crop: ImageCropRect | null }) => {
      setFormError(null);
      return api<LocalSettingsResponse>('/configuracion/local/login-image', {
        method: 'POST',
        idem: newIdempotencyKey(),
        body: { dataUrl: input.dataUrl, ...(input.crop ? { crop: input.crop } : {}) },
      });
    },
    onSuccess: (updated) => {
      update('loginImageUrl', updated.loginImageUrl);
      onSaved(updated);
      toast.success('Imagen del login actualizada');
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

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
      void refreshMe().catch(() => undefined);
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
      const roulettePrizes = form.roulettePrizes.map((prize, index) => {
        const productId = Number(prize.productId);
        const probabilityPercent = Number(prize.probabilityPercent);
        if (!Number.isInteger(productId) || productId <= 0) {
          throw new Error(`Elige un producto para el premio #${index + 1}.`);
        }
        if (
          !Number.isFinite(probabilityPercent) ||
          probabilityPercent < 0.01 ||
          probabilityPercent > 100
        ) {
          throw new Error(`La probabilidad del premio #${index + 1} debe estar entre 0.01 y 100.`);
        }
        return {
          productId,
          presentationId: prize.presentationId ? Number(prize.presentationId) : null,
          probabilityPercent,
          isActive: prize.isActive,
        };
      });
      const activeProbability = roulettePrizes
        .filter((prize) => prize.isActive)
        .reduce((sum, prize) => sum + prize.probabilityPercent, 0);
      if (activeProbability > 100.0001) {
        throw new Error('La suma de probabilidades activas no puede superar 100 %.');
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
          loginImageUrl: form.loginImageUrl,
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
          useTakeawayPriceForBilling: form.useTakeawayPriceForBilling,
          rouletteEnabled: form.rouletteEnabled,
          roulettePrizes,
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
  const activeRouletteProbability = form.roulettePrizes
    .filter((prize) => prize.isActive)
    .reduce((sum, prize) => sum + (Number(prize.probabilityPercent) || 0), 0);
  const remainingPrizeProbability = Math.max(0, 100 - activeRouletteProbability);

  return (
    <form
      className="space-y-4"
      data-tour="config-form"
      onSubmit={(event) => {
        event.preventDefault();
        saveMutation.mutate();
      }}
    >
      <div
        className="scrollbar-none -mx-1 flex gap-2 overflow-x-auto px-1 pb-1 sm:mx-0 sm:flex-wrap sm:px-0 sm:pb-0"
        role="tablist"
        aria-label="Secciones de configuración"
      >
        {([
          ['negocio', 'Negocio'],
          ['pedidos', 'Pedidos QR'],
          ['ticket', 'Ticket interno'],
          ['comprobantes', 'Comprobantes'],
          ['fiados', 'Fiados'],
          ['asistencia', 'Asistencia'],
          ['marca', 'Marca'],
          ['ruleta', 'Ruleta'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              'shrink-0 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-semibold transition-colors',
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

<div className={cn(tab !== 'comprobantes' && 'hidden')}>
          <Card>
            <SectionHeading
              icon={FileText}
              title="Comprobantes electrónicos"
              description="Precio aplicado a los ítems solo al emitir desde la bandeja de Comprobantes, antes de enviarlos a SUNAT."
            />
            <div className="space-y-3">
              <SettingRow
                title="Aplicar precio para llevar en comprobantes"
                description="Al emitir un comprobante desde Comprobantes, los ítems usan el precio para llevar aunque el pedido haya sido para consumo en local. No cambia la cuenta, caja, ticket interno ni el comprobante generado al cobrar; los comprobantes ya emitidos no se modifican."
                checked={form.useTakeawayPriceForBilling}
                onChange={(next) => update('useTakeawayPriceForBilling', next)}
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
          <div className={cn(tab !== 'ruleta' && 'hidden')}>
            <Card>
              <SectionHeading
                icon={Gift}
                title="Ruleta promocional"
                description="Se muestra una vez por mesa/sesión al entrar el primer cliente. Solo notifica al personal si hay premio."
              />
              <SettingRow
                title="Activar ruleta"
                description="Muestra la ruleta en la carta del cliente y permite girar una vez por mesa."
                checked={form.rouletteEnabled}
                onChange={(next) => update('rouletteEnabled', next)}
              />
              <div className="mt-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-ink">Premios disponibles</p>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={addRoulettePrize}
                    disabled={rouletteProducts.length === 0}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Agregar premio
                  </Button>
                </div>
                {productsQuery.isError ? (
                  <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                    No se pudieron cargar los productos para asignar premios.
                  </p>
                ) : null}
                {form.roulettePrizes.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-xs text-muted">
                    Sin premios configurados. Agrega al menos uno para que la ruleta aparezca en la
                    carta.
                  </p>
                ) : null}
                {form.roulettePrizes.map((prize, index) => {
                  const selectedProduct = rouletteProducts.find(
                    (product) => String(product.id) === prize.productId,
                  );
                  const presentations = (selectedProduct?.presentations ?? []).filter(
                    (presentation) => presentation.isActive,
                  );
                  return (
                    <div
                      key={index}
                      className="grid gap-2.5 rounded-xl border border-line bg-canvas/40 p-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_7rem_auto_auto] sm:items-end"
                    >
                      <Field label="Producto" htmlFor={`cfg-prize-product-${index}`}>
                        <Select
                          id={`cfg-prize-product-${index}`}
                          value={prize.productId}
                          onChange={(event) =>
                            updateRoulettePrize(index, {
                              productId: event.target.value,
                              presentationId: '',
                            })
                          }
                        >
                          <option value="">Selecciona un producto</option>
                          {rouletteProducts.map((product) => (
                            <option key={product.id} value={String(product.id)}>
                              {product.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Presentación" htmlFor={`cfg-prize-presentation-${index}`}>
                        <Select
                          id={`cfg-prize-presentation-${index}`}
                          value={prize.presentationId}
                          disabled={!selectedProduct}
                          onChange={(event) =>
                            updateRoulettePrize(index, { presentationId: event.target.value })
                          }
                        >
                          <option value="">Unidad base</option>
                          {presentations.map((presentation) => (
                            <option key={presentation.id} value={String(presentation.id)}>
                              {presentation.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Probabilidad (%)" htmlFor={`cfg-prize-prob-${index}`}>
                        <Input
                          id={`cfg-prize-prob-${index}`}
                          type="number"
                          min="0.01"
                          max="100"
                          step="0.01"
                          value={prize.probabilityPercent}
                          onChange={(event) =>
                            updateRoulettePrize(index, {
                              probabilityPercent: event.target.value,
                            })
                          }
                        />
                      </Field>
                      <label className="flex items-center gap-2 pb-2 text-xs text-muted">
                        <input
                          type="checkbox"
                          className="accent-[var(--color-accent)]"
                          checked={prize.isActive}
                          onChange={(event) =>
                            updateRoulettePrize(index, { isActive: event.target.checked })
                          }
                        />
                        Activo
                      </label>
                      <button
                        type="button"
                        aria-label={`Quitar premio ${index + 1}`}
                        onClick={() =>
                          setForm((current) => ({
                            ...current,
                            roulettePrizes: current.roulettePrizes.filter((_, i) => i !== index),
                          }))
                        }
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-rose-500/10 hover:text-rose-300"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
                <p
                  className={cn(
                    'text-xs',
                    activeRouletteProbability > 100.0001 ? 'text-amber-300' : 'text-muted',
                  )}
                >
                  Probabilidad activa: {activeRouletteProbability.toFixed(2)} % · Sin premio:{' '}
                  {remainingPrizeProbability.toFixed(2)} %
                </p>
              </div>
            </Card>
          </div>
          <div className={cn(tab !== 'marca' && 'hidden')}>
            <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
<Card>
              <SectionHeading
                icon={Palette}
                title="Marca del local"
                description="Visible en la carta del cliente por QR, en las tarjetas de mesa, en el panel y en el login."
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
              <SectionHeading
                icon={ImagePlus}
                title="Imagen del login"
                description="Cubre el panel izquierdo de la pantalla de inicio de sesión. Si no subes una, se usa el diseño por defecto."
              />
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <div className="aspect-square w-full max-w-[9rem] shrink-0 overflow-hidden rounded-xl border border-line bg-canvas/60">
                  {form.loginImageUrl ? (
                    <img
                      src={form.loginImageUrl}
                      alt="Vista previa de la imagen del login"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-2 text-center text-[11px] text-muted">
                      <ImagePlus className="h-5 w-5" aria-hidden="true" />
                      Diseño por defecto
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap gap-2">
                    <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:bg-line/70">
                      <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                      {uploadLoginImageMutation.isPending
                        ? 'Subiendo…'
                        : form.loginImageUrl
                          ? 'Cambiar imagen'
                          : 'Subir imagen'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        className="sr-only"
                        disabled={uploadLoginImageMutation.isPending}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = '';
                          if (!file) return;
                          if (
                            !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(
                              file.type,
                            )
                          ) {
                            setFormError('Usa una imagen PNG, JPG, WebP o GIF.');
                            return;
                          }
                          if (file.size > 5 * 1024 * 1024) {
                            setFormError('La imagen del login no puede superar 5 MB.');
                            return;
                          }
                          setFormError(null);
                          setLoginCropFile(file);
                        }}
                      />
                    </label>
                    {form.loginImageUrl ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => update('loginImageUrl', null)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Quitar
                      </Button>
                    ) : null}
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-muted">
                    PNG, JPG, WebP o GIF, máximo 5 MB. Al subirla podrás encuadrarla y ajustar el
                    zoom; se recorta en cuadrado para cubrir el panel.
                  </p>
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
        className="mt-4 flex flex-col gap-2 rounded-2xl border border-line bg-surface p-3 sm:sticky sm:bottom-2 sm:z-10 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:py-3 sm:pl-4 sm:pr-36"
        data-tour="config-save"
      >
        <p className={cn('text-xs', dirty ? 'text-accent' : 'text-muted')}>
          {dirty ? 'Tienes cambios sin guardar.' : 'Sin cambios pendientes.'}
        </p>
        <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
          <Button
            type="button"
            variant="secondary"
            className="w-full sm:w-auto"
            disabled={!dirty || saveMutation.isPending}
            onClick={() => {
              setForm(toForm(initial));
              setFormError(null);
            }}
          >
            <Undo2 className="h-4 w-4" aria-hidden="true" />
            Descartar cambios
          </Button>
          <Button
            type="submit"
            className="w-full sm:w-auto"
            loading={saveMutation.isPending}
            disabled={!dirty}
          >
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

      <ImageCropDialog
        open={loginCropFile !== null}
        file={loginCropFile}
        title="Ajustar imagen del login"
        description="Arrastra y ajusta el zoom para elegir lo que se verá en el panel izquierdo del login."
        aspect={1}
        outputWidth={1600}
        outputHeight={1600}
        sendOriginal
        onCancel={() => setLoginCropFile(null)}
        onError={(message) => setFormError(message)}
        onConfirm={(dataUrl, crop) => {
          setLoginCropFile(null);
          uploadLoginImageMutation.mutate({ dataUrl, crop });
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
