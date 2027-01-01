import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  BellRing,
  Check,
  CheckCircle2,
  ChefHat,
  PackageCheck,
  RotateCcw,
  Undo2,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { PERMISSIONS } from '@vintia/shared';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { formatQty, formatQtyExact, roundQty } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import type { OrderItemResponse } from '../lib/types';
import { Button, Dialog, Field, Input, Textarea } from './ui';

type OrderAction =
  | 'confirmar'
  | 'aceptar'
  | 'preparar'
  | 'listo'
  | 'entregar'
  | 'liberar'
  | 'anular'
  | 'revertir';

const ACTION_OK: Record<OrderAction, string> = {
  confirmar: 'Pedido confirmado',
  aceptar: 'Pedido aceptado',
  preparar: 'Pedido en preparación',
  listo: 'Pedido listo',
  entregar: 'Pedido entregado',
  liberar: 'Pedido liberado',
  anular: 'Pedido anulado',
  revertir: 'Entrega revertida',
};

const REASON_TITLE: Record<'anular' | 'revertir', string> = {
  anular: 'Anular pedido',
  revertir: 'Revertir entrega',
};

const REASON_DESCRIPTION: Record<'anular' | 'revertir', string> = {
  anular: 'El pedido quedará anulado y, si ya había descontado stock, se repondrá.',
  revertir: 'La cantidad revertida volverá a estar pendiente de entrega y se registrará el motivo.',
};

const REASON_PLACEHOLDER: Record<'anular' | 'revertir', string> = {
  anular: 'Ej. El cliente canceló el pedido',
  revertir: 'Ej. Se entregó por error o faltó un producto',
};

export function OrderActions({ items }: { items: OrderItemResponse[] }): React.JSX.Element | null {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const [reasonAction, setReasonAction] = useState<'anular' | 'revertir' | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [revertQuantity, setRevertQuantity] = useState('');

  const mutation = useMutation({
    mutationFn: async ({
      action,
      reason: motive,
      quantity,
    }: {
      action: OrderAction;
      reason?: string;
      quantity?: number;
    }) => {
      if (action === 'revertir') {
        let remaining = quantity ?? 0;
        let last: unknown;
        for (const target of items) {
          if (remaining <= 0) break;
          const portion = roundQty(Math.min(target.quantity, remaining));
          last = await api(`/pedidos/${target.id}/revertir-entrega`, {
            method: 'POST',
            body: { reason: motive ?? '', quantity: portion },
            idem: newIdempotencyKey(),
          });
          remaining = roundQty(remaining - portion);
        }
        return last;
      }
      const path = action;
      const body = action === 'anular' ? { reason: motive ?? '' } : undefined;
      let last: unknown;
      for (const target of items) {
        last = await api(`/pedidos/${target.id}/${path}`, {
          method: 'POST',
          body,
          idem: newIdempotencyKey(),
        });
      }
      return last;
    },
    onSuccess: (_data, variables) => {
      toast.success(ACTION_OK[variables.action]);
      for (const key of ['orders', 'session', 'tables', 'products', 'stock', 'cash']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      if (variables.action === 'anular' || variables.action === 'revertir') {
        setReasonAction(null);
        setReason('');
        setRevertQuantity('');
        setReasonError(null);
      }
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const run = (action: OrderAction): void => {
    if (action === 'anular' || action === 'revertir') {
      setReason('');
      setRevertQuantity(
        action === 'revertir'
          ? formatQtyExact(roundQty(items.reduce((sum, target) => sum + target.quantity, 0)))
          : '',
      );
      setReasonError(null);
      setReasonAction(action);
      return;
    }
    mutation.mutate({ action });
  };

  const item = items[0];
  if (!item) return null;

  const totalQuantity = roundQty(items.reduce((sum, target) => sum + target.quantity, 0));
  const totalLineTotal = items
    .reduce((sum, target) => sum + Number(target.lineTotal), 0)
    .toFixed(2);

  const submitReason = (): void => {
    if (!reasonAction) return;
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setReasonError('El motivo debe tener al menos 3 caracteres.');
      return;
    }
    if (reasonAction === 'revertir') {
      const quantity = Number(revertQuantity);
      if (!Number.isFinite(quantity) || quantity <= 0 || quantity > totalQuantity) {
        setReasonError(
          `La cantidad a revertir debe ser mayor a 0 y no superar ${formatQtyExact(totalQuantity)}.`,
        );
        return;
      }
      setReasonError(null);
      mutation.mutate({ action: reasonAction, reason: trimmed, quantity });
      return;
    }
    setReasonError(null);
    mutation.mutate({ action: reasonAction, reason: trimmed });
  };

  const buttons: Array<{
    action: OrderAction;
    label: string;
    variant: 'primary' | 'secondary' | 'danger';
    icon: ReactNode;
  }> = [];
  if (item.status === 'POR_CONFIRMAR') {
    if (can(PERMISSIONS.mesas.pedidos.confirmar)) {
      buttons.push({
        action: 'confirmar',
        label: 'Confirmar',
        variant: 'primary',
        icon: <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />,
      });
    }
    if (can(PERMISSIONS.mesas.pedidos.anular)) {
      buttons.push({
        action: 'anular',
        label: 'Anular',
        variant: 'danger',
        icon: <Ban className="h-3.5 w-3.5" aria-hidden="true" />,
      });
    }
  } else if (item.status === 'PENDIENTE') {
    if (can(PERMISSIONS.mesas.pedidos.aceptar)) {
      buttons.push({
        action: 'aceptar',
        label: 'Aceptar',
        variant: 'primary',
        icon: <Check className="h-3.5 w-3.5" aria-hidden="true" />,
      });
    }
    if (can(PERMISSIONS.mesas.pedidos.anular)) {
      buttons.push({
        action: 'anular',
        label: 'Anular',
        variant: 'danger',
        icon: <Ban className="h-3.5 w-3.5" aria-hidden="true" />,
      });
    }
  } else if (item.status === 'ACEPTADO') {
    if (can(PERMISSIONS.mesas.pedidos.aceptar)) {
      buttons.push({
        action: 'preparar',
        label: 'En preparación',
        variant: 'primary',
        icon: <ChefHat className="h-3.5 w-3.5" aria-hidden="true" />,
      });
    }
    if (can(PERMISSIONS.mesas.pedidos.liberar)) {
      buttons.push({
        action: 'liberar',
        label: 'Liberar',
        variant: 'secondary',
        icon: <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />,
      });
    }
    if (can(PERMISSIONS.mesas.pedidos.entregar)) {
      buttons.push({
        action: 'entregar',
        label: 'Entregar',
        variant: 'secondary',
        icon: <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />,
      });
    }
    if (can(PERMISSIONS.mesas.pedidos.anular)) {
      buttons.push({
        action: 'anular',
        label: 'Anular',
        variant: 'danger',
        icon: <Ban className="h-3.5 w-3.5" aria-hidden="true" />,
      });
    }
  } else if (item.status === 'EN_PREPARACION') {
    if (can(PERMISSIONS.mesas.pedidos.aceptar)) {
      buttons.push({
        action: 'listo',
        label: 'Listo',
        variant: 'primary',
        icon: <BellRing className="h-3.5 w-3.5" aria-hidden="true" />,
      });
    }
    if (can(PERMISSIONS.mesas.pedidos.entregar)) {
      buttons.push({
        action: 'entregar',
        label: 'Entregar',
        variant: 'secondary',
        icon: <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />,
      });
    }
    if (can(PERMISSIONS.mesas.pedidos.anular)) {
      buttons.push({
        action: 'anular',
        label: 'Anular',
        variant: 'danger',
        icon: <Ban className="h-3.5 w-3.5" aria-hidden="true" />,
      });
    }
  } else if (item.status === 'LISTO') {
    if (can(PERMISSIONS.mesas.pedidos.entregar)) {
      buttons.push({
        action: 'entregar',
        label: 'Entregar',
        variant: 'primary',
        icon: <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />,
      });
    }
    if (can(PERMISSIONS.mesas.pedidos.anular)) {
      buttons.push({
        action: 'anular',
        label: 'Anular',
        variant: 'danger',
        icon: <Ban className="h-3.5 w-3.5" aria-hidden="true" />,
      });
    }
  } else if (item.status === 'ENTREGADO') {
    if (can(PERMISSIONS.mesas.pedidos.revertirEntrega)) {
      buttons.push({
        action: 'revertir',
        label: 'Revertir entrega',
        variant: 'secondary',
        icon: <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />,
      });
    }
  }

  return (
    <>
      {buttons.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {buttons.map((button) => (
            <Button
              key={button.action}
              variant={button.variant}
              size="sm"
              loading={mutation.isPending && mutation.variables?.action === button.action}
              disabled={mutation.isPending}
              onClick={() => run(button.action)}
            >
              {button.icon}
              {button.label}
            </Button>
          ))}
        </div>
      ) : null}

      <Dialog
        open={reasonAction !== null}
        onOpenChange={(open) => {
          if (!open && !mutation.isPending) {
            setReasonAction(null);
            setReasonError(null);
          }
        }}
        title={reasonAction ? REASON_TITLE[reasonAction] : 'Motivo'}
        description={reasonAction ? REASON_DESCRIPTION[reasonAction] : undefined}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={mutation.isPending}
              onClick={() => setReasonAction(null)}
            >
              Cancelar
            </Button>
            <Button
              variant={reasonAction === 'anular' ? 'danger' : 'primary'}
              loading={mutation.isPending}
              onClick={submitReason}
            >
              {reasonAction === 'anular' ? 'Anular pedido' : 'Revertir entrega'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-line bg-canvas/50 px-3.5 py-3 text-sm">
            <p className="font-medium text-ink">{item.product.name}{item.presentationName ? ` (${item.presentationName})` : ''}{item.saleChannel === 'PARA_LLEVAR' ? ' - Para llevar' : ''}</p>
            {item.selectedOptions.length > 0 ? (
              <p className="mt-0.5 text-xs text-muted">
                {item.selectedOptions
                  .map((option) =>
                    Number(option.priceDelta) > 0
                      ? `${option.optionName} (+S/ ${option.priceDelta})`
                      : option.optionName,
                  )
                  .join(' · ')}
              </p>
            ) : null}
            <p className="mt-0.5 text-xs text-muted">
              Mesa {item.table.number} · {formatQty(totalQuantity)} × S/ {item.unitPrice} · Total S/{' '}
              {totalLineTotal}
            </p>
          </div>
          {reasonAction === 'revertir' ? (
            <Field
              label="Cantidad a revertir"
              htmlFor="order-revert-quantity"
              hint={`De ${formatQty(totalQuantity)} entregadas. El resto sigue como entregado.`}
            >
              <Input
                id="order-revert-quantity"
                type="text"
                inputMode="decimal"
                value={revertQuantity}
                onChange={(event) => setRevertQuantity(event.target.value)}
              />
            </Field>
          ) : null}
          <Field label="Motivo" htmlFor="order-reason" error={reasonError ?? undefined}>
            <Textarea
              id="order-reason"
              value={reason}
              maxLength={300}
              rows={3}
              placeholder={reasonAction ? REASON_PLACEHOLDER[reasonAction] : ''}
              onChange={(event) => {
                setReason(event.target.value);
                if (reasonError) setReasonError(null);
              }}
            />
          </Field>
        </div>
      </Dialog>
    </>
  );
}
