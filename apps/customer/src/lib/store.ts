import { createRandomId } from '@vintia/shared';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { roundQty } from './quantity';

export interface GuestSession {
  token: string;
  qrToken: string;
  alias: string;
  tableNumber: string;
  branchName: string;
  sessionId: number;
}

export interface CartOption {
  name: string;
  groupName: string;
  priceDelta: string;
}

export interface CartItem {
  productId: number;
  presentationId: number | null;
  presentationName: string | null;
  saleChannel: 'LOCAL' | 'PARA_LLEVAR';
  name: string;
  salePrice: string;
  quantity: number;
  notes: string;
  optionIds?: number[];
  options?: CartOption[];
  volumeMinQuantity?: number | null;
  volumePercent?: number | null;
}

export function cartItemKey(item: {
  productId: number;
  presentationId?: number | null;
  saleChannel?: 'LOCAL' | 'PARA_LLEVAR';
  optionIds?: number[] | null;
}): string {
  const optionKey = [...(item.optionIds ?? [])].sort((a, b) => a - b).join(',');
  return `${item.productId}:${item.presentationId ?? 0}:${item.saleChannel ?? 'LOCAL'}:${optionKey}`;
}

interface GuestState {
  session: GuestSession | null;
  cart: CartItem[];
  setSession: (session: GuestSession) => void;
  clearSession: () => void;
  addItem: (product: {
    id: number;
    name: string;
    salePrice: string;
    presentationId?: number | null;
    presentationName?: string | null;
    saleChannel?: 'LOCAL' | 'PARA_LLEVAR';
    optionIds?: number[];
    options?: CartOption[];
    volumeMinQuantity?: number | null;
    volumePercent?: number | null;
  }) => void;
  setQuantity: (
    productId: number,
    presentationId: number | null,
    saleChannel: 'LOCAL' | 'PARA_LLEVAR',
    quantity: number,
    optionIds?: number[],
  ) => void;
  setNotes: (
    productId: number,
    presentationId: number | null,
    saleChannel: 'LOCAL' | 'PARA_LLEVAR',
    notes: string,
    optionIds?: number[],
  ) => void;
  removeItem: (
    productId: number,
    presentationId: number | null,
    saleChannel: 'LOCAL' | 'PARA_LLEVAR',
    optionIds?: number[],
  ) => void;
  clearCart: () => void;
}

export const useGuestStore = create<GuestState>()(
  persist(
    (set) => ({
      session: null,
      cart: [],
      setSession: (session) => set({ session }),
      clearSession: () => set({ session: null }),
      addItem: (product) =>
        set((state) => {
          const optionIds = product.optionIds ?? [];
          const key = cartItemKey({
            productId: product.id,
            presentationId: product.presentationId ?? null,
            saleChannel: product.saleChannel ?? 'LOCAL',
            optionIds,
          });
          const existing = state.cart.find((item) => cartItemKey(item) === key);
          if (existing) {
            return {
              cart: state.cart.map((item) =>
                cartItemKey(item) === key
                  ? { ...item, quantity: Math.min(999, roundQty(item.quantity + 1)) }
                  : item,
              ),
            };
          }
          return {
            cart: [
              ...state.cart,
              {
                productId: product.id,
                presentationId: product.presentationId ?? null,
                presentationName: product.presentationName ?? null,
                saleChannel: product.saleChannel ?? 'LOCAL',
                name: product.name,
                salePrice: product.salePrice,
                quantity: 1,
                notes: '',
                optionIds,
                options: product.options ?? [],
                volumeMinQuantity: product.volumeMinQuantity ?? null,
                volumePercent: product.volumePercent ?? null,
              },
            ],
          };
        }),
      setQuantity: (productId, presentationId, saleChannel, quantity, optionIds) =>
        set((state) => {
          const key = cartItemKey({ productId, presentationId, saleChannel, optionIds });
          return {
            cart:
              !Number.isFinite(quantity) || quantity <= 0
                ? state.cart.filter((item) => cartItemKey(item) !== key)
                : state.cart.map((item) =>
                    cartItemKey(item) === key
                      ? { ...item, quantity: Math.min(999, Math.max(0.001, roundQty(quantity))) }
                      : item,
                  ),
          };
        }),
      setNotes: (productId, presentationId, saleChannel, notes, optionIds) =>
        set((state) => {
          const key = cartItemKey({ productId, presentationId, saleChannel, optionIds });
          return {
            cart: state.cart.map((item) =>
              cartItemKey(item) === key ? { ...item, notes: notes.slice(0, 300) } : item,
            ),
          };
        }),
      removeItem: (productId, presentationId, saleChannel, optionIds) =>
        set((state) => {
          const key = cartItemKey({ productId, presentationId, saleChannel, optionIds });
          return {
            cart: state.cart.filter((item) => cartItemKey(item) !== key),
          };
        }),
      clearCart: () => set({ cart: [] }),
    }),
    {
      name: 'vintia.customer.v1',
      partialize: (state) => ({ session: state.session, cart: state.cart }),
    },
  ),
);

const DEVICE_KEY = 'vintia.customer.deviceId';

export function getDeviceId(): string {
  const existing = window.localStorage.getItem(DEVICE_KEY);
  if (existing && existing.length >= 8) return existing;
  const created = createRandomId();
  window.localStorage.setItem(DEVICE_KEY, created);
  return created;
}

export function newIdempotencyKey(): string {
  return createRandomId();
}
