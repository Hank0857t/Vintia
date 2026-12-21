import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface GuestSession {
  token: string;
  qrToken: string;
  alias: string;
  tableNumber: string;
  branchName: string;
  sessionId: number;
}

export interface CartItem {
  productId: number;
  name: string;
  salePrice: string;
  quantity: number;
  notes: string;
}

interface GuestState {
  session: GuestSession | null;
  cart: CartItem[];
  setSession: (session: GuestSession) => void;
  clearSession: () => void;
  addItem: (product: { id: number; name: string; salePrice: string }) => void;
  setQuantity: (productId: number, quantity: number) => void;
  setNotes: (productId: number, notes: string) => void;
  removeItem: (productId: number) => void;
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
          const existing = state.cart.find((item) => item.productId === product.id);
          if (existing) {
            return {
              cart: state.cart.map((item) =>
                item.productId === product.id
                  ? { ...item, quantity: Math.min(999, item.quantity + 1) }
                  : item,
              ),
            };
          }
          return {
            cart: [
              ...state.cart,
              {
                productId: product.id,
                name: product.name,
                salePrice: product.salePrice,
                quantity: 1,
                notes: '',
              },
            ],
          };
        }),
      setQuantity: (productId, quantity) =>
        set((state) => ({
          cart:
            quantity <= 0
              ? state.cart.filter((item) => item.productId !== productId)
              : state.cart.map((item) =>
                  item.productId === productId
                    ? { ...item, quantity: Math.min(999, Math.max(1, quantity)) }
                    : item,
                ),
        })),
      setNotes: (productId, notes) =>
        set((state) => ({
          cart: state.cart.map((item) =>
            item.productId === productId ? { ...item, notes: notes.slice(0, 300) } : item,
          ),
        })),
      removeItem: (productId) =>
        set((state) => ({
          cart: state.cart.filter((item) => item.productId !== productId),
        })),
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
  const created = crypto.randomUUID();
  window.localStorage.setItem(DEVICE_KEY, created);
  return created;
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
