import { useQuery } from '@tanstack/react-query';
import { Clock3, StickyNote, User } from 'lucide-react';
import { useState } from 'react';
import { OrderActions } from '../components/OrderActions';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  LoadingBlock,
  PageHeader,
} from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { formatQty, formatTime } from '../lib/format';
import type { OrderItemResponse, OrderListResponse } from '../lib/types';

export const ORDER_STATUS_LABEL: Record<OrderItemResponse['status'], string> = {
  POR_CONFIRMAR: 'Por confirmar',
  PENDIENTE: 'Pendiente',
  ACEPTADO: 'Aceptado',
  EN_PREPARACION: 'En preparación',
  LISTO: 'Listo',
  ENTREGADO: 'Entregado',
  ANULADO: 'Anulado',
};

export const ORDER_STATUS_TONE: Record<
  OrderItemResponse['status'],
  'accent' | 'info' | 'success' | 'danger' | 'neutral'
> = {
  POR_CONFIRMAR: 'accent',
  PENDIENTE: 'accent',
  ACEPTADO: 'info',
  EN_PREPARACION: 'info',
  LISTO: 'success',
  ENTREGADO: 'neutral',
  ANULADO: 'danger',
};

type OrderStatus = OrderItemResponse['status'];
type OrderFilter = 'ACTIVOS' | 'TODOS' | OrderStatus;

const ACTIVE_STATUSES: OrderStatus[] = [
  'POR_CONFIRMAR',
  'PENDIENTE',
  'ACEPTADO',
  'EN_PREPARACION',
  'LISTO',
];

const FILTERS: Array<{ key: OrderFilter; label: string }> = [
  { key: 'ACTIVOS', label: 'Activos' },
  { key: 'POR_CONFIRMAR', label: 'Por confirmar' },
  { key: 'PENDIENTE', label: 'Pendiente' },
  { key: 'EN_PREPARACION', label: 'En preparación' },
  { key: 'LISTO', label: 'Listos' },
  { key: 'ENTREGADO', label: 'Entregados' },
  { key: 'TODOS', label: 'Todos' },
];

const STATUS_STRIPE: Record<OrderStatus, string> = {
  POR_CONFIRMAR: 'border-l-accent',
  PENDIENTE: 'border-l-accent',
  ACEPTADO: 'border-l-info',
  EN_PREPARACION: 'border-l-info',
  LISTO: 'border-l-success',
  ENTREGADO: 'border-l-line',
  ANULADO: 'border-l-danger',
};

export function OrdersPage(): React.JSX.Element {
  const [filter, setFilter] = useState<OrderFilter>('ACTIVOS');
  const query = useQuery({
    queryKey: ['orders'],
    queryFn: () => api<OrderListResponse>('/pedidos?page=1&pageSize=100'),
    refetchInterval: 7_000,
  });

  const all = query.data?.items ?? [];
  const active = all.filter((item) => ACTIVE_STATUSES.includes(item.status));
  const items = all.filter((item) => {
    if (filter === 'TODOS') return true;
    if (filter === 'ACTIVOS') return ACTIVE_STATUSES.includes(item.status);
    return item.status === filter;
  });
  const countFor = (key: OrderFilter): number => {
    if (key === 'TODOS') return all.length;
    if (key === 'ACTIVOS') return active.length;
    return all.filter((item) => item.status === key).length;
  };

  return (
    <div>
      <PageHeader
        title="Pedidos"
        subtitle="Bandeja de pedidos de las mesas. Se actualiza automáticamente cada pocos segundos."
      />

      <div
        className="scrollbar-none -mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1"
        data-tour="orders-filters"
      >
        {FILTERS.map((option) => {
          const activeFilter = filter === option.key;
          return (
            <button
              key={option.key}
              type="button"
              aria-pressed={activeFilter}
              onClick={() => setFilter(option.key)}
              className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                activeFilter
                  ? 'border-transparent bg-accent text-accent-ink'
                  : 'border-line bg-surface text-muted hover:text-ink'
              }`}
            >
              {option.label}
              <span
                className={`min-w-5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                  activeFilter ? 'bg-black/10 text-accent-ink' : 'bg-panel text-muted'
                }`}
              >
                {countFor(option.key)}
              </span>
            </button>
          );
        })}
      </div>

      {query.isLoading ? <LoadingBlock /> : null}
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data && items.length === 0 ? (
        <EmptyState
          title="Sin pedidos en este filtro"
          description="Cuando se registre un pedido desde una mesa, aparecerá aquí."
        />
      ) : null}
      {items.length > 0 ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-tour="orders-list">
          {items.map((item) => (
            <Card
              key={item.id}
              className={`border-l-4 p-4 ${STATUS_STRIPE[item.status]}`}
            >
              <article>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span
                      className="font-promo flex h-10 min-w-12 shrink-0 items-center justify-center rounded-xl bg-panel px-2 text-base leading-none text-ink"
                      aria-label={`Mesa ${item.table.number}`}
                    >
                      M{item.table.number}
                    </span>
                    <div className="min-w-0">
                      <h2 className="font-display text-[15px] font-semibold leading-tight text-ink">
                        {item.product.name}{item.presentationName ? ` (${item.presentationName})` : ''}
                      </h2>
                      <p className="mt-0.5 text-xs text-muted">
                        {item.product.area.name} · {formatQty(item.quantity)} × S/ {item.unitPrice}
                      </p>
                    </div>
                  </div>
                  {item.saleChannel === 'PARA_LLEVAR' ? <Badge tone="info">Para llevar</Badge> : null}
                  <Badge tone={ORDER_STATUS_TONE[item.status]}>
                    {ORDER_STATUS_LABEL[item.status]}
                  </Badge>
                </div>

                {item.notes ? (
                  <p className="mt-3 flex items-start gap-1.5 rounded-lg bg-panel px-2.5 py-1.5 text-xs text-ink">
                    <StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                    <span className="min-w-0 break-words">{item.notes}</span>
                  </p>
                ) : null}

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                  <span className="inline-flex items-center gap-1">
                    <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
                    {formatTime(item.createdAt)}
                  </span>
                  <span className="font-mono text-sm font-semibold text-ink">
                    S/ {item.lineTotal}
                  </span>
                </div>

                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                  <span>Mesa {item.table.number}</span>
                  {item.createdByGuest ? (
                    <span className="inline-flex items-center gap-1">
                      <User className="h-3.5 w-3.5" aria-hidden="true" />
                      {item.createdByGuest.alias}
                    </span>
                  ) : item.createdByUser ? (
                    <span>Registró: {item.createdByUser.name}</span>
                  ) : null}
                  {item.acceptedBy ? <span>Atiende: {item.acceptedBy.name}</span> : null}
                  {item.deliveredBy ? <span>Entregó: {item.deliveredBy.name}</span> : null}
                </div>

                {item.cancelReason ? (
                  <p className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-300">
                    Motivo: {item.cancelReason}
                  </p>
                ) : null}

                <div className="mt-3">
                  <OrderActions items={[item]} />
                </div>
              </article>
            </Card>
          ))}
        </div>
      ) : null}
    </div>
  );
}
