import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Clock3, XCircle } from './icons';
import { useRef } from 'react';
import { toast } from './toast';
import { api, errorMessage } from '../lib/api';
import {
  ORDER_STATUS_HINT,
  ORDER_STATUS_LABEL,
  formatTime,
  orderStatusTone,
} from '../lib/format';
import { newIdempotencyKey } from '../lib/store';
import { formatQty } from '../lib/quantity';
import type { GuestOrderItem, GuestOrderListResponse, GuestOrderStatus } from '../lib/types';
import { Badge, Button, Card, ErrorState, LoadingBlock, centsToMoney, toCents } from './ui';

const STEPS = ['Pedido', 'Aceptado', 'Preparación', 'Listo', 'Entregado'] as const;

const STEP_INDEX: Record<GuestOrderStatus, number> = {
  POR_CONFIRMAR: 0,
  PENDIENTE: 0,
  ACEPTADO: 1,
  EN_PREPARACION: 2,
  LISTO: 3,
  ENTREGADO: 4,
  ANULADO: -1,
};

function OrderTimeline({ status }: { status: GuestOrderStatus }): React.JSX.Element {
  const index = STEP_INDEX[status];
  if (index < 0) {
    return (
      <p className="notice notice-danger flex items-center gap-2 text-xs">
        <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Este pedido fue anulado.
      </p>
    );
  }
  const progress = index / (STEPS.length - 1);
  return (
    <div aria-label={`Estado del pedido: ${ORDER_STATUS_LABEL[status]}`} className="pt-1">
      <div className="relative mx-2 h-1 rounded-full bg-line">
        <div
          className="absolute inset-y-0 left-0 w-full origin-left rounded-full bg-[var(--brand)] transition-transform duration-500 ease-[var(--ease-out)]"
          style={{ transform: `scaleX(${progress})` }}
        />
        <div className="absolute inset-0 flex items-center justify-between">
          {STEPS.map((step, stepIndex) => {
            const reached = stepIndex <= index;
            return (
              <span
                key={step}
                className={`flex h-4 w-4 items-center justify-center rounded-full border transition-colors duration-300 ${
                  reached
                    ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                    : 'border-line bg-surface text-transparent'
                }`}
              >
                {stepIndex < index || step === 'Entregado' ? (
                  <Check className="h-2.5 w-2.5" aria-hidden="true" />
                ) : null}
              </span>
            );
          })}
        </div>
      </div>
      <div className="font-promo mt-2 flex justify-between px-0.5 text-[11px] font-normal uppercase tracking-[0.04em] text-muted">
        {STEPS.map((step, stepIndex) => (
          <span key={step} className={stepIndex === index ? 'text-ink' : ''}>
            {step}
          </span>
        ))}
      </div>
    </div>
  );
}

function OrderCard({
  item,
  cancelling,
  onCancel,
}: {
  item: GuestOrderItem;
  cancelling: boolean;
  onCancel: () => void;
}): React.JSX.Element {
  return (
    <Card className="animate-rise space-y-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="font-mono flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-panel text-sm font-semibold text-[var(--brand)]">
            {formatQty(item.quantity)}×
          </span>
          <div className="min-w-0">
            <p className="font-display text-[1.08rem] font-medium leading-snug">
              {item.productName}
              {item.presentationName ? ` (${item.presentationName})` : ''}
              {item.saleChannel === 'PARA_LLEVAR' ? ' · Para llevar' : ''}
            </p>
            {item.selectedOptions.length > 0 ? (
              <p className="mt-0.5 text-[11px] leading-snug text-muted">
                {item.selectedOptions
                  .map((option) =>
                    Number(option.priceDelta) > 0
                      ? `${option.optionName} (+S/ ${option.priceDelta})`
                      : option.optionName,
                  )
                  .join(' · ')}
              </p>
            ) : null}
            <p className="font-mono mt-0.5 text-[11px] text-muted">
              {formatTime(item.createdAt)} · {centsToMoney(toCents(item.lineTotal))}
            </p>
            {item.notes ? (
              <p className="mt-1.5 rounded-lg bg-canvas px-2 py-1 text-xs text-muted">
                {item.notes}
              </p>
            ) : null}
          </div>
        </div>
        <Badge tone={orderStatusTone(item.status)}>{ORDER_STATUS_LABEL[item.status]}</Badge>
      </div>

      <p className="text-sm leading-relaxed text-ink/80">{ORDER_STATUS_HINT[item.status]}</p>

      <OrderTimeline status={item.status} />

      {item.cancelReason ? (
        <p className="text-xs text-[var(--color-danger)]">Motivo: {item.cancelReason}</p>
      ) : null}

      {item.canCancel ? (
        <Button
          variant="danger"
          className="h-11 w-full text-xs"
          loading={cancelling}
          onClick={() => {
            if (window.confirm(`¿Cancelar "${item.productName}"?`)) onCancel();
          }}
        >
          <XCircle className="h-4 w-4" aria-hidden="true" />
          Cancelar pedido
        </Button>
      ) : null}
    </Card>
  );
}

export function OrdersTab({ sessionId }: { sessionId: number }): React.JSX.Element {
  const queryClient = useQueryClient();
  const idemKeys = useRef(new Map<number, string>());
  const query = useQuery({
    queryKey: ['guest-orders', sessionId],
    queryFn: () => api<GuestOrderListResponse>('/publico/pedidos'),
    refetchInterval: 10_000,
  });

  const cancelMutation = useMutation({
    mutationFn: (orderItemId: number) => {
      let key = idemKeys.current.get(orderItemId);
      if (!key) {
        key = newIdempotencyKey();
        idemKeys.current.set(orderItemId, key);
      }
      return api<GuestOrderItem>(`/publico/pedidos/${orderItemId}/cancelar`, {
        method: 'POST',
        idem: key,
      });
    },
    onSuccess: (_data, orderItemId) => {
      idemKeys.current.delete(orderItemId);
      toast.success('Pedido cancelado');
      void queryClient.invalidateQueries({ queryKey: ['guest-orders'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  if (query.isLoading) return <LoadingBlock label="Cargando tus pedidos…" />;
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  const items = query.data?.items ?? [];
  const cancelWindowMinutes = query.data?.cancelWindowMinutes ?? 2;

  if (items.length === 0) {
    return (
      <Card className="py-10 text-center">
        <p className="font-display text-xl text-ink">Aún no tienes pedidos</p>
        <p className="mx-auto mt-1.5 max-w-xs text-sm leading-relaxed text-muted">
          Elige productos en <strong className="font-semibold text-ink">Carta</strong> y envía tu
          primer pedido. Aquí verás cómo avanza.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      <p className="flex items-center gap-1.5 px-1 text-xs text-muted">
        <Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        
        Puedes cancelar dentro de los primeros {cancelWindowMinutes} minuto(s) mientras siga
        pendiente.
      </p>
      {items.map((item) => (
        <OrderCard
          key={item.id}
          item={item}
          cancelling={cancelMutation.isPending && cancelMutation.variables === item.id}
          onCancel={() => cancelMutation.mutate(item.id)}
        />
      ))}
    </div>
  );
}
