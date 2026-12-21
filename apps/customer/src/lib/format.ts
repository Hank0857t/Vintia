import type { GuestOrderStatus } from './types';

export function money(value: string): string {
  return `S/ ${value}`;
}

export function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export const ORDER_STATUS_LABEL: Record<GuestOrderStatus, string> = {
  POR_CONFIRMAR: 'Por confirmar',
  PENDIENTE: 'Pendiente',
  ACEPTADO: 'Aceptado',
  EN_PREPARACION: 'En preparación',
  LISTO: 'Listo',
  ENTREGADO: 'Entregado',
  ANULADO: 'Anulado',
};

export const ORDER_STATUS_HINT: Record<GuestOrderStatus, string> = {
  POR_CONFIRMAR: 'El personal está revisando tu pedido.',
  PENDIENTE: 'Tu pedido espera ser tomado por el personal.',
  ACEPTADO: 'El personal ya tomó tu pedido.',
  EN_PREPARACION: 'Estamos preparando tu pedido.',
  LISTO: 'Tu pedido está listo, pronto lo llevamos a tu mesa.',
  ENTREGADO: '¡Buen provecho!',
  ANULADO: 'Este pedido fue anulado.',
};

export function orderStatusTone(
  status: GuestOrderStatus,
): 'neutral' | 'accent' | 'success' | 'danger' | 'info' {
  if (status === 'POR_CONFIRMAR') return 'accent';
  if (status === 'PENDIENTE') return 'accent';
  if (status === 'ACEPTADO' || status === 'EN_PREPARACION') return 'info';
  if (status === 'LISTO' || status === 'ENTREGADO') return 'success';
  if (status === 'ANULADO') return 'danger';
  return 'neutral';
}
