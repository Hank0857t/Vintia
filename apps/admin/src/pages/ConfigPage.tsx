import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ImagePlus, Save, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  type ClockMethod,
} from '@vintia/shared';
import {
  Button,
  Card,
  ErrorState,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  Textarea,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey, refreshMe } from '../lib/api';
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
  requireOrderConfirmation: boolean;
  customerCancelWindowMinutes: string;
  blockQrOrdersWithoutStaff: boolean;
  pendingEscalationMinutes: string;
  pendingOrderTtlMinutes: string;
  autoCloseToleranceMinutes: string;
  attendanceQrRotationSeconds: string;
  activeClockMethods: ClockMethod[];
  autoGuidesEnabled: boolean;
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
    requireOrderConfirmation: settings.requireOrderConfirmation,
    customerCancelWindowMinutes: String(settings.customerCancelWindowMinutes),
    blockQrOrdersWithoutStaff: settings.blockQrOrdersWithoutStaff,
    pendingEscalationMinutes: String(settings.pendingEscalationMinutes),
    pendingOrderTtlMinutes: String(settings.pendingOrderTtlMinutes),
    autoCloseToleranceMinutes: String(settings.autoCloseToleranceMinutes),
    attendanceQrRotationSeconds: String(settings.attendanceQrRotationSeconds),
    activeClockMethods: settings.activeClockMethods,
    autoGuidesEnabled: settings.autoGuidesEnabled,
  };
}

function ConfigForm({
  initial,
  onSaved,
}: {
  initial: LocalSettingsResponse;
  onSaved: (updated: LocalSettingsResponse) => void;
}): React.JSX.Element {
  const [form, setForm] = useState<ConfigForm>(() => toForm(initial));
  const [formError, setFormError] = useState<string | null>(null);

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
    mutationFn: async (file: File) => {
      setFormError(null);
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        throw new Error('Usa una imagen PNG, JPG o WebP.');
      }
      if (file.size > 2 * 1024 * 1024) {
        throw new Error('El logo no puede superar 2 MB.');
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('No se pudo leer el archivo.'));
        reader.readAsDataURL(file);
      });
      return api<LocalSettingsResponse>('/configuracion/local/logo', {
        method: 'POST',
        idem: newIdempotencyKey(),
        body: { dataUrl },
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
          requireOrderConfirmation: form.requireOrderConfirmation,
          customerCancelWindowMinutes: cancelWindow,
          blockQrOrdersWithoutStaff: form.blockQrOrdersWithoutStaff,
          pendingEscalationMinutes: escalation,
          pendingOrderTtlMinutes: orderTtl,
          autoCloseToleranceMinutes: tolerance,
          attendanceQrRotationSeconds: rotation,
          activeClockMethods: form.activeClockMethods,
          autoGuidesEnabled: form.autoGuidesEnabled,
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

  return (
    <form
      className="space-y-5"
      data-tour="config-form"
      onSubmit={(event) => {
        event.preventDefault();
        saveMutation.mutate();
      }}
    >
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <h2 className="mb-4 text-base font-semibold">Datos del negocio</h2>
          <div className="mb-4 rounded-xl border border-line bg-canvas/60 p-4">
            <p className="mb-3 text-xs font-medium text-muted">Marca visible para tus clientes</p>
            <div className="flex flex-wrap items-center gap-4">
              <div
                className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl text-xl font-bold"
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
                  (form.tradeName.trim() || form.businessName.trim() || 'L').slice(0, 1).toUpperCase()
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-semibold">
                  {form.tradeName.trim() || form.businessName.trim() || 'Nombre de tu local'}
                </p>
                <p className="text-xs text-muted">
                  Se muestra en la carta del cliente por QR y en la tarjeta imprimible de cada mesa.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs font-medium text-ink hover:bg-panel">
                    <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                    {uploadLogoMutation.isPending ? 'Subiendo…' : 'Subir logo'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      disabled={uploadLogoMutation.isPending}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (file) uploadLogoMutation.mutate(file);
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
                      Quitar logo
                    </Button>
                  ) : null}
                </div>
                <p className="mt-1.5 text-[11px] text-muted">PNG, JPG o WebP, máximo 2 MB.</p>
              </div>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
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
              <div className="flex items-end">
                <div
                  className="w-full rounded-lg px-3 py-2.5 text-center text-sm font-semibold"
                  style={{
                    backgroundColor: form.primaryColor,
                    color: '#111111',
                  }}
                >
                  Botón de ejemplo
                </div>
              </div>
            </div>
          </div>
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
            <Field label="IGV por defecto (%)" htmlFor="cfg-taxrate" className="sm:col-span-2">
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
                Se usa al crear productos nuevos cuyos formularios no indiquen otra tasa.
              </p>
            </Field>
            <Field label="Dirección fiscal (opcional)" htmlFor="cfg-address" className="sm:col-span-2">
              <Textarea
                id="cfg-address"
                value={form.fiscalAddress}
                maxLength={250}
                onChange={(event) => update('fiscalAddress', event.target.value)}
              />
            </Field>
          </div>
        </Card>

        <Card>
          <h2 className="mb-4 text-base font-semibold">Pedidos de clientes por QR</h2>
          <div className="space-y-3">
            <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-line px-3 py-2.5 text-sm">
              <span>
                <span className="font-medium">Exigir confirmación del personal</span>
                <span className="block text-xs text-muted">
                  El pedido QR nace «Por confirmar» y no notifica hasta que el personal lo confirma.
                </span>
              </span>
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-amber-500"
                checked={form.requireOrderConfirmation}
                onChange={(event) => update('requireOrderConfirmation', event.target.checked)}
              />
            </label>
            <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-line px-3 py-2.5 text-sm">
              <span>
                <span className="font-medium">Bloquear pedidos QR sin personal de turno</span>
                <span className="block text-xs text-muted">
                  El cliente ve «Pronto te atenderemos» si no hay personal disponible.
                </span>
              </span>
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-amber-500"
                checked={form.blockQrOrdersWithoutStaff}
                onChange={(event) => update('blockQrOrdersWithoutStaff', event.target.checked)}
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Ventana de cancelación (min)" htmlFor="cfg-cancel-window">
                <Input
                  id="cfg-cancel-window"
                  type="number"
                  min="0"
                  max="60"
                  step="1"
                  value={form.customerCancelWindowMinutes}
                  onChange={(event) => update('customerCancelWindowMinutes', event.target.value)}
                />
                <p className="text-xs text-muted">0 desactiva la cancelación del cliente.</p>
              </Field>
              <Field label="Escalamiento de pendientes (min)" htmlFor="cfg-escalation">
                <Input
                  id="cfg-escalation"
                  type="number"
                  min="0"
                  max="1440"
                  step="1"
                  value={form.pendingEscalationMinutes}
                  onChange={(event) => update('pendingEscalationMinutes', event.target.value)}
                />
                <p className="text-xs text-muted">0 desactiva el aviso de escalamiento.</p>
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
                <p className="text-xs text-muted">
                  0 desactiva la anulación automática de pedidos pendientes.
                </p>
              </Field>
            </div>
          </div>
        </Card>

        <Card>
          <h2 className="mb-4 text-base font-semibold">Asistencia y turnos</h2>
          <div className="space-y-3">
            <div>
              <p className="mb-1.5 text-xs font-medium text-muted">Métodos de marcación activos</p>
              <div className="grid gap-2 sm:grid-cols-3">
                {CLOCK_METHODS.map((method) => (
                  <label
                    key={method.value}
                    className="flex cursor-pointer items-start gap-2 rounded-lg border border-line px-3 py-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 accent-amber-500"
                      checked={form.activeClockMethods.includes(method.value)}
                      onChange={() => toggleMethod(method.value)}
                    />
                    <span>
                      <span className="block font-medium">{method.label}</span>
                      <span className="block text-[11px] text-muted">{method.hint}</span>
                    </span>
                  </label>
                ))}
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
            <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-line px-3 py-2.5 text-sm">
              <span>
                <span className="font-medium">Guías automáticas del local</span>
                <span className="block text-xs text-muted">
                  Permite ofrecer recorridos guiados al personal (cuando se habiliten las guías).
                </span>
              </span>
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-amber-500"
                checked={form.autoGuidesEnabled}
                onChange={(event) => update('autoGuidesEnabled', event.target.checked)}
              />
            </label>
          </div>
        </Card>

        <Card>
          <h2 className="mb-4 text-base font-semibold">Datos fijos del local</h2>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Moneda</dt>
              <dd>{initial.currency}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Zona horaria</dt>
              <dd>America/Lima</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Última actualización</dt>
              <dd>{formatDateTime(initial.updatedAt)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Local ID</dt>
              <dd>#{initial.branchId}</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-muted">
            Los cambios de configuración quedan registrados en el historial (`config.local.updated`).
          </p>
        </Card>
      </div>

      {formError ? (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">
          {formError}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2" data-tour="config-save">
        <Button type="submit" loading={saveMutation.isPending}>
          <Save className="h-4 w-4" aria-hidden="true" />
          Guardar configuración
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setForm(toForm(initial));
            setFormError(null);
          }}
        >
          Descartar cambios
        </Button>
      </div>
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
        subtitle="Pedidos QR, ventana de cancelación, escalamiento, asistencia, IGV por defecto y guías."
      />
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
