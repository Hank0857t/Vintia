import { Check, ShieldCheck, X } from './icons';
import { useEffect, useState } from 'react';
import { toast } from './toast';
import { api, errorMessage } from '../lib/api';
import { getDeviceId, type CartItem } from '../lib/store';
import type { GuestJoinResponse, TableOpenRequestResponse } from '../lib/types';
import { BrandMark, Button, Input } from './ui';

export function JoinSheet({
  open,
  qrToken,
  tableNumber,
  brandName,
  logoUrl,
  mode,
  items = [],
  submittingOrder,
  onClose,
  onJoined,
  onRequested,
}: {
  open: boolean;
  qrToken: string;
  tableNumber: string;
  brandName: string;
  logoUrl: string | null;
  mode: 'order' | 'browse' | 'request';
  items?: CartItem[];
  submittingOrder: boolean;
  onClose: () => void;
  onJoined: (response: GuestJoinResponse) => void | Promise<void>;
  onRequested?: (response: TableOpenRequestResponse) => void | Promise<void>;
}): React.JSX.Element {
  const [alias, setAlias] = useState('');
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) setError(null);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const busy = submitting || submittingOrder;

  const submit = async (): Promise<void> => {
    if (busy) return;
    setError(null);
    const trimmedAlias = alias.trim();
    if (trimmedAlias.length < 2) {
      setError('Escribe tu nombre o alias (mínimo 2 letras).');
      return;
    }
    if (!ageConfirmed) {
      setError('Debes declarar que eres mayor de 18 años.');
      return;
    }
    setSubmitting(true);
    try {
      if (mode === 'request') {
        const response = await api<TableOpenRequestResponse>(
          `/publico/mesas/${qrToken}/solicitud-apertura`,
          {
            method: 'POST',
            auth: false,
            body: {
              alias: trimmedAlias,
              deviceId: getDeviceId(),
              ageConfirmed: true,
              items: items.map((item) => ({
                productId: item.productId,
                ...(item.presentationId !== null && item.presentationId !== undefined
                  ? { presentationId: item.presentationId }
                  : {}),
                saleChannel: item.saleChannel ?? 'LOCAL',
                quantity: item.quantity,
                ...(item.optionIds && item.optionIds.length > 0
                  ? { optionIds: item.optionIds }
                  : {}),
                notes: item.notes.trim() || null,
              })),
            },
          },
        );
        await onRequested?.(response);
      } else {
        const response = await api<GuestJoinResponse>(`/publico/mesas/${qrToken}/unirse`, {
          method: 'POST',
          auth: false,
          body: {
            alias: trimmedAlias,
            deviceId: getDeviceId(),
            ageConfirmed: true,
          },
        });
        await onJoined(response);
      }
    } catch (joinError: unknown) {
      const message = errorMessage(joinError);
      setError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  const isRequest = mode === 'request';

  return (
    <div
      className={`fixed inset-0 z-[55] flex items-end justify-center ${
        open ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
      aria-hidden={!open}
      inert={!open}
    >
      <button
        type="button"
        aria-label="Cerrar confirmación"
        tabIndex={open ? 0 : -1}
        onClick={onClose}
        className={`absolute inset-0 bg-stone-900/40 backdrop-blur-[2px] transition-opacity duration-200 ease-[var(--ease-out)] ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={isRequest ? 'Solicitar abrir la mesa' : 'Confirma tu mesa'}
        className={`relative flex max-h-[92dvh] w-full max-w-md flex-col rounded-t-[2rem] border border-line bg-surface transition-transform duration-[340ms] ease-[var(--ease-drawer)] ${
          open ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-line" />
        <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-3">
          <div className="flex min-w-0 items-center gap-3">
            <BrandMark name={brandName} logoUrl={logoUrl} size="md" />
            <div className="min-w-0">
              <p className="font-promo text-base font-normal uppercase tracking-[0.08em] text-muted">
                {brandName} · Mesa {tableNumber}
              </p>
              <h2 className="text-balance font-display text-[1.55rem] leading-tight tracking-tight text-ink">
                {isRequest
                  ? 'Solicitar abrir la mesa'
                  : mode === 'order'
                    ? 'Confirma tu pedido'
                    : 'Entra a tu mesa'}
              </h2>
            </div>
          </div>
          <button
            type="button"
            aria-label="Cerrar"
            className="press -mr-1.5 -mt-1 flex h-11 w-11 items-center justify-center rounded-full text-muted hover:bg-panel hover:text-ink"
            onClick={onClose}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form
          className="flex-1 space-y-4 overflow-y-auto px-5 pb-6 pt-2"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <p className="text-sm leading-relaxed text-muted">
            {isRequest
              ? 'El personal abrirá tu mesa en un momento. Confirma tu nombre y edad para enviar la solicitud.'
              : 'Solo necesitamos tu nombre o alias y que confirmes que eres mayor de 18 años.'}
          </p>

          <div className="space-y-1.5">
            <label
              htmlFor="guest-alias"
              className="font-promo block text-base font-normal uppercase tracking-[0.07em] text-muted"
            >
              Tu nombre o alias
            </label>
            <Input
              id="guest-alias"
              value={alias}
              maxLength={40}
              autoComplete="nickname"
              placeholder="Ej. Juan"
              onChange={(event) => setAlias(event.target.value)}
            />
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line bg-canvas p-3.5 transition-colors duration-200 has-[:checked]:border-[var(--brand)]/60 has-[:checked]:bg-[var(--brand)]/[0.06]">
            <input
              type="checkbox"
              className="peer sr-only"
              checked={ageConfirmed}
              onChange={(event) => setAgeConfirmed(event.target.checked)}
            />
            <span
              aria-hidden="true"
              className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-line bg-surface text-[var(--brand-ink)] transition-colors duration-150 peer-checked:border-[var(--brand)] peer-checked:bg-[var(--brand)]"
            >
              {ageConfirmed ? <Check className="h-3.5 w-3.5" /> : null}
            </span>
            <span>
              <span className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                <ShieldCheck className="h-4 w-4 text-[var(--color-success)]" aria-hidden="true" />
                Soy mayor de 18 años
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted">
                El personal verificará tu edad al entregar bebidas alcohólicas.
              </span>
            </span>
          </label>

          {error ? (
            <p role="alert" className="notice notice-danger animate-rise">
              {error}
            </p>
          ) : null}

          <Button type="submit" className="h-12 w-full text-[15px]" loading={busy}>
            {isRequest
              ? 'Enviar solicitud'
              : mode === 'order'
                ? 'Confirmar y enviar pedido'
                : 'Entrar a mi mesa'}
          </Button>
        </form>
      </section>
    </div>
  );
}
