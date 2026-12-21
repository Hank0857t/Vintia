import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ClipboardList,
  Clock3,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  Sparkles,
  UtensilsCrossed,
} from './icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { toast } from './toast';
import { api, errorMessage } from '../lib/api';
import { formatTime } from '../lib/format';
import {
  getDeviceId,
  newIdempotencyKey,
  useGuestStore,
  type CartItem,
  type GuestSession,
} from '../lib/store';
import type {
  CartaProduct,
  CreateGuestOrderResponse,
  GuestJoinResponse,
  GuestOrderListResponse,
  PublicCartaResponse,
  TableOpenRequestResponse,
} from '../lib/types';
import { CartSheet } from './CartSheet';
import { JoinSheet } from './JoinSheet';
import { OrdersTab } from './OrdersTab';
import { HelpSheet } from './HelpSheet';
import { HelpCircle } from './icons';
import { ThemeToggle } from './ThemeToggle';
import {
  BrandMark,
  Button,
  Card,
  ErrorState,
  Input,
  centsToMoney,
  toCents,
} from './ui';

const GUEST_ORDER_EVENTS = [
  'order.item.confirmation_requested',
  'order.item.confirmed',
  'order.item.created',
  'order.item.accepted',
  'order.item.released',
  'order.item.reassigned',
  'order.item.preparing',
  'order.item.ready',
  'order.item.delivered',
  'order.item.delivery_reverted',
  'order.item.cancelled',
];

function MenuSkeleton(): React.JSX.Element {
  return (
    <div className="space-y-5" role="status" aria-busy="true" aria-label="Cargando la carta">
      <div className="space-y-2">
        <div className="skeleton h-3 w-24 rounded-full" />
        <div className="skeleton h-10 w-56 rounded-2xl" />
        <div className="skeleton h-4 w-64 max-w-full rounded-full" />
      </div>
      <div className="skeleton h-12 w-full rounded-2xl" />
      <div className="space-y-3">
        {[0, 1, 2, 3].map((index) => (
          <div
            key={index}
            className="flex gap-3 rounded-[1.45rem] border border-line bg-surface/70 p-3.5"
          >
            <div className="skeleton h-[4.4rem] w-[4.4rem] shrink-0 rounded-2xl" />
            <div className="flex-1 space-y-2 py-1">
              <div className="skeleton h-4 w-2/3 rounded-full" />
              <div className="skeleton h-3 w-full rounded-full" />
              <div className="skeleton h-4 w-16 rounded-full" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ProductCard({
  product,
  quantity,
  canAdd,
  index,
  onAdd,
  onQuantity,
}: {
  product: CartaProduct;
  quantity: number;
  canAdd: boolean;
  index: number;
  onAdd: () => void;
  onQuantity: (quantity: number) => void;
}): React.JSX.Element {
  const stock = Number(product.availableStock);
  const soldOut = stock <= 0;
  const lowStock = !soldOut && stock <= 3;
  return (
    <article
      className="animate-rise hover-lift flex items-stretch gap-3 rounded-[1.45rem] border border-line bg-surface p-3.5"
      style={{ animationDelay: `${Math.min(index, 8) * 45}ms` }}
    >
      <div className="brand-tile relative flex h-[4.4rem] w-[4.4rem] shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-line">
        <span className="font-display text-[1.75rem] leading-none text-ink/65">
          {(product.name.trim().slice(0, 1) || '·').toUpperCase()}
        </span>
      </div>

      <div className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
        <div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="font-display text-[1.06rem] font-medium leading-snug text-ink">
              {product.name}
            </h3>
            {lowStock ? (
              <span className="tag-warning font-mono rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide">
                Últimas {stock}
              </span>
            ) : null}
            {soldOut ? (
              <span className="font-mono rounded-full border border-line bg-panel/60 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-muted">
                Agotado
              </span>
            ) : null}
          </div>
          {product.description ? (
            <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-muted">
              {product.description}
            </p>
          ) : null}
        </div>
        <p className="font-mono mt-2 text-[14px] font-semibold tracking-tight text-ink">
          {centsToMoney(toCents(product.salePrice))}
        </p>
      </div>

      <div className="flex shrink-0 items-center">
        {quantity > 0 ? (
          <div className="animate-pop inline-flex items-center rounded-2xl border border-line bg-canvas p-0.5">
            <button
              type="button"
              aria-label={`Quitar una unidad de ${product.name}`}
              className="press flex h-11 w-9 items-center justify-center rounded-xl text-ink hover:bg-panel"
              onClick={() => onQuantity(quantity - 1)}
            >
              <Minus className="h-4 w-4" />
            </button>
            <span
              key={quantity}
              className="font-mono animate-pop min-w-5 text-center text-sm font-semibold"
            >
              {quantity}
            </span>
            <button
              type="button"
              aria-label={`Agregar una unidad de ${product.name}`}
              className="press flex h-11 w-9 items-center justify-center rounded-xl text-ink hover:bg-panel disabled:opacity-35"
              disabled={!canAdd}
              onClick={onAdd}
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            aria-label={`Agregar ${product.name} al pedido`}
            disabled={!canAdd}
            onClick={onAdd}
            className="press flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--brand)] text-[var(--brand-ink)] transition-colors duration-200 hover:bg-[var(--brand-hover)] disabled:cursor-not-allowed disabled:bg-panel disabled:text-muted"
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>
    </article>
  );
}

export function MenuScreen({ qrToken }: { qrToken: string }): React.JSX.Element {
  const queryClient = useQueryClient();
  const storedSession = useGuestStore((state) => state.session);
  const guestSession: GuestSession | null =
    storedSession && storedSession.qrToken === qrToken ? storedSession : null;
  const cart = useGuestStore((state) => state.cart);
  const addItem = useGuestStore((state) => state.addItem);
  const setQuantity = useGuestStore((state) => state.setQuantity);
  const setSession = useGuestStore((state) => state.setSession);
  const clearSession = useGuestStore((state) => state.clearSession);
  const clearCart = useGuestStore((state) => state.clearCart);

  const [tab, setTab] = useState<'carta' | 'pedidos'>('carta');
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinMode, setJoinMode] = useState<'order' | 'browse' | 'request'>('browse');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const idemRef = useRef<{ signature: string; key: string } | null>(null);
  const autoJoinRef = useRef(false);
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});

  const cartaQuery = useQuery({
    queryKey: ['public-carta', qrToken],
    queryFn: () =>
      api<PublicCartaResponse>(
        `/publico/mesas/${qrToken}/carta?deviceId=${encodeURIComponent(getDeviceId())}`,
        { auth: false },
      ),
    refetchInterval: (query) => {
      const current = query.state.data;
      if (
        !guestSession &&
        current &&
        !current.sessionOpen &&
        current.openRequest?.status === 'PENDIENTE'
      ) {
        return 2500;
      }
      return 12_000;
    },
  });
  const ordersQuery = useQuery({
    queryKey: ['guest-orders', guestSession?.sessionId],
    queryFn: () => api<GuestOrderListResponse>('/publico/pedidos'),
    enabled: guestSession !== null,
    refetchInterval: 10_000,
  });

  useEffect(() => {
    const token = guestSession?.token;
    if (!token) return undefined;
    const socket = io({
      auth: { token },
      transports: ['websocket', 'polling'],
    });
    const refresh = (): void => {
      void queryClient.invalidateQueries({ queryKey: ['guest-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['public-carta', qrToken] });
    };
    for (const eventName of GUEST_ORDER_EVENTS) {
      socket.on(eventName, refresh);
    }
    socket.on('table.session.closed', () => {
      toast.message('La mesa fue cerrada. ¡Gracias por tu visita!');
      clearCart();
      clearSession();
      void queryClient.invalidateQueries({ queryKey: ['public-carta', qrToken] });
    });
    return () => {
      socket.disconnect();
    };
  }, [guestSession?.token, queryClient, clearCart, clearSession, qrToken]);

  const data = cartaQuery.data;
  const brand = data?.branch;
  const brandName = brand?.name ?? 'Vintia';
  const table = data?.table;
  const items = data?.items ?? [];
  const sessionOpen = data?.sessionOpen ?? false;
  const requestPending = !guestSession && Boolean(data?.openRequest?.status === 'PENDIENTE');
  const requestRejected =
    !guestSession && !sessionOpen && data?.openRequest?.status === 'RECHAZADA';
  const requestMode = !guestSession && Boolean(data) && !sessionOpen;
  const canRequestOpen = !sessionOpen && (data?.requestOpenEnabled ?? false);
  const canAdd = Boolean(data) && (data?.orderingEnabled || canRequestOpen) && !requestPending;
  const canSubmit = guestSession
    ? Boolean(data?.orderingEnabled)
    : sessionOpen
      ? Boolean(data?.orderingEnabled)
      : canRequestOpen;

  useEffect(() => {
    document.title = data && table ? `${brandName} · Mesa ${table.number}` : 'Carta digital';
  }, [data, brandName, table]);

  const products = items;
  const filtered = useMemo(() => {
    const normalize = (value: string): string =>
      value
        .toLocaleLowerCase('es')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
    const term = normalize(search.trim());
    if (term.length === 0) return products;
    return products.filter((product) =>
      normalize(`${product.name} ${product.categoryName} ${product.description ?? ''}`).includes(
        term,
      ),
    );
  }, [products, search]);

  const grouped = useMemo(() => {
    const map = new Map<string, CartaProduct[]>();
    for (const product of filtered) {
      const list = map.get(product.categoryName) ?? [];
      list.push(product);
      map.set(product.categoryName, list);
    }
    return Array.from(map.entries());
  }, [filtered]);

  const categories = grouped.map(([category]) => category);
  const currentCategory =
    activeCategory && categories.includes(activeCategory)
      ? activeCategory
      : (categories[0] ?? null);

  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const cartTotalCents = cart.reduce(
    (sum, item) => sum + toCents(item.salePrice) * item.quantity,
    0,
  );
  const ordersCount =
    ordersQuery.data?.items.filter(
      (item) => item.status !== 'ENTREGADO' && item.status !== 'ANULADO',
    ).length ?? 0;

  const scrollToCategory = (category: string): void => {
    setActiveCategory(category);
    sectionRefs.current[category]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const openJoin = (mode: 'order' | 'browse' | 'request'): void => {
    setJoinMode(mode);
    setSubmitError(null);
    setJoinOpen(true);
  };

  const postOrder = async (orderItems: CartItem[]): Promise<boolean> => {
    if (orderItems.length === 0) return false;
    setSubmitError(null);
    const signature = JSON.stringify(
      orderItems.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        notes: item.notes.trim(),
      })),
    );
    if (!idemRef.current || idemRef.current.signature !== signature) {
      idemRef.current = { signature, key: newIdempotencyKey() };
    }
    setSubmitting(true);
    try {
      const response = await api<CreateGuestOrderResponse>('/publico/pedidos', {
        method: 'POST',
        idem: idemRef.current.key,
        body: {
          items: orderItems.map((item) => ({
            productId: item.productId,
            quantity: item.quantity,
            notes: item.notes.trim() || null,
          })),
        },
      });
      clearCart();
      idemRef.current = null;
      setCartOpen(false);
      setTab('pedidos');
      toast.success(
        response.confirmationRequired
          ? 'Pedido enviado. El personal lo confirmará en breve.'
          : 'Pedido enviado. Ya lo estamos preparando.',
      );
      void queryClient.invalidateQueries({ queryKey: ['guest-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['public-carta', qrToken] });
      return true;
    } catch (error: unknown) {
      setSubmitError(errorMessage(error));
      setCartOpen(true);
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  const handleCartSubmit = (): void => {
    const current = useGuestStore.getState().session;
    const activeSession = current && current.qrToken === qrToken ? current : null;
    if (activeSession) {
      void postOrder(useGuestStore.getState().cart);
      return;
    }
    if (!data) return;
    if (data.sessionOpen) {
      setCartOpen(false);
      openJoin('order');
      return;
    }
    if (data.requestOpenEnabled) {
      setCartOpen(false);
      openJoin('request');
      return;
    }
    setSubmitError(data.requestOpenMessage ?? 'Pide al personal que abra la mesa.');
    setCartOpen(true);
  };

  const handleJoined = async (response: GuestJoinResponse): Promise<void> => {
    setSession({
      token: response.token,
      qrToken,
      alias: response.guest.alias,
      tableNumber: response.session.tableNumber,
      branchName: response.branch.name,
      sessionId: response.session.id,
    });
    setJoinOpen(false);
    toast.success(`¡Hola, ${response.guest.alias}!`);
    if (joinMode === 'order') {
      setTab('carta');
      await postOrder(useGuestStore.getState().cart);
    } else {
      setTab('pedidos');
      void queryClient.invalidateQueries({ queryKey: ['guest-orders'] });
    }
  };

  const handleRequested = async (response: TableOpenRequestResponse): Promise<void> => {
    setJoinOpen(false);
    toast.success(`Solicitud enviada para la mesa ${response.tableNumber}`);
    await queryClient.invalidateQueries({ queryKey: ['public-carta', qrToken] });
  };

  useEffect(() => {
    if (guestSession) return;
    const request = data?.openRequest;
    if (!data?.sessionOpen || !request) return;
    if (request.status !== 'ACEPTADA' && request.status !== 'CANCELADA') return;
    if (autoJoinRef.current) return;
    autoJoinRef.current = true;
    const alias = request.alias;
    void (async () => {
      try {
        const joinResponse = await api<GuestJoinResponse>(`/publico/mesas/${qrToken}/unirse`, {
          method: 'POST',
          auth: false,
          body: { alias, deviceId: getDeviceId(), ageConfirmed: true },
        });
        setSession({
          token: joinResponse.token,
          qrToken,
          alias: joinResponse.guest.alias,
          tableNumber: joinResponse.session.tableNumber,
          branchName: joinResponse.branch.name,
          sessionId: joinResponse.session.id,
        });
        toast.success(`¡Hola, ${joinResponse.guest.alias}!`);
        const pendingCart = useGuestStore.getState().cart;
        if (pendingCart.length > 0 && data.orderingEnabled) {
          await postOrder(pendingCart);
        } else {
          setTab(pendingCart.length > 0 ? 'carta' : 'pedidos');
          if (pendingCart.length > 0) {
            toast.message('Mesa abierta. Tu pedido está listo para enviar.');
          } else {
            void queryClient.invalidateQueries({ queryKey: ['guest-orders'] });
          }
        }
        void queryClient.invalidateQueries({ queryKey: ['public-carta', qrToken] });
      } catch (error: unknown) {
        autoJoinRef.current = false;
        toast.error(errorMessage(error));
        void queryClient.invalidateQueries({ queryKey: ['public-carta', qrToken] });
      }
    })();
  }, [data?.sessionOpen, data?.openRequest, guestSession, qrToken, queryClient]);

  const showCartBar = cartCount > 0 && tab === 'carta' && !requestPending;

  return (
    <div className="min-h-dvh w-full">
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col pb-48">
        <header className="brand-glass sticky top-0 z-30 border-b border-line px-4 pb-2.5 pt-safe">
          <div className="flex items-center justify-between gap-3 pt-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <BrandMark name={brandName} logoUrl={brand?.logoUrl ?? null} size="md" />
              <div className="min-w-0">
                <p className="font-promo truncate text-[1.65rem] font-normal leading-none text-[var(--brand)]">
                  {brandName}
                </p>
                <p className="mt-0.5 truncate font-display text-base leading-tight text-ink">
                  Mesa {table?.number ?? '…'}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                aria-label="Ayuda para pedir"
                title="Ayuda"
                onClick={() => setHelpOpen(true)}
                className="press flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-muted hover:text-ink"
              >
                <HelpCircle className="h-[18px] w-[18px]" />
              </button>
              <ThemeToggle />
              {guestSession ? (
                <button
                  type="button"
                  onClick={() => setTab('pedidos')}
                  className="press flex h-11 items-center gap-1.5 rounded-full border border-line bg-surface pl-1.5 pr-2.5 text-xs font-semibold text-ink"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--brand)] font-display text-sm font-semibold text-[var(--brand-ink)]">
                    {guestSession.alias.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="hidden max-w-[5.5rem] truncate text-xs font-semibold min-[380px]:block">
                    {guestSession.alias}
                  </span>
                  <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                    <span className="animate-live absolute inline-flex h-full w-full rounded-full bg-emerald-500" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                  </span>
                </button>
              ) : sessionOpen ? (
                <button
                  type="button"
                  onClick={() => openJoin('browse')}
                  className="press flex h-11 items-center rounded-full border border-line bg-surface px-3.5 text-xs font-semibold text-ink hover:bg-panel"
                >
                  Ingresar
                </button>
              ) : null}
            </div>
          </div>

          {categories.length > 1 ? (
            <div
              role="tablist"
              aria-label="Categorías de la carta"
              className="scrollbar-none -mx-1 mt-3 flex gap-2 overflow-x-auto px-1 pb-1"
            >
              {categories.map((category) => {
                const active = category === currentCategory;
                return (
                  <button
                    key={category}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => scrollToCategory(category)}
                    className={`press flex h-10 shrink-0 items-center rounded-full border px-4 text-xs font-semibold transition-colors duration-200 ${
                      active
                        ? 'brand-chip-active border-transparent'
                        : 'border-line bg-surface text-muted hover:text-ink'
                    }`}
                  >
                    {category}
                  </button>
                );
              })}
            </div>
          ) : null}
        </header>

        <main className="flex-1 px-4 pt-5">
          {cartaQuery.isLoading ? <MenuSkeleton /> : null}
          {cartaQuery.isError ? (
            <ErrorState
              message={errorMessage(cartaQuery.error)}
              onRetry={() => void cartaQuery.refetch()}
            />
          ) : null}

          {data && table ? (
            <>
              <section className="animate-rise pb-4" aria-label="Bienvenida">
                <p className="font-promo flex items-center gap-1.5 text-[15px] font-normal uppercase leading-none tracking-[0.08em] text-[var(--brand)]">
                  <Sparkles className="h-3.5 w-3.5 text-[var(--color-secondary)]" aria-hidden="true" />
                  Mesa {table.number}
                  {table.zone ? ` · ${table.zone}` : ''}
                </p>
                <h1 className="font-display mt-1.5 text-balance text-[2.2rem] font-medium leading-[1.03] tracking-[-0.02em] text-ink">
                  {guestSession ? `Hola, ${guestSession.alias}` : 'Elige tu pedido'}
                </h1>
                <p className="mt-2 max-w-[32ch] text-[13.5px] leading-relaxed text-muted">
                  {guestSession
                    ? 'Suma lo que quieras y envíalo cuando estés listo.'
                    : sessionOpen
                      ? 'Toca un producto para agregarlo a tu pedido.'
                      : 'Mesa libre · pide y el personal la abrirá para enviar tu pedido.'}
                </p>
              </section>

              {requestPending ? (
                <Card className="brand-soft animate-rise mb-5 border py-7 text-center">
                  <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--brand)]/15 text-[var(--brand)]">
                    <Clock3 className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <h2 className="mt-3 font-display text-[1.45rem] text-ink">
                    Esperando que abran tu mesa
                  </h2>
                  <p className="mx-auto mt-1 max-w-[27ch] text-sm leading-relaxed text-muted">
                    Enviamos tu solicitud al personal. Cuando la acepten, tu pedido se enviará
                    automáticamente.
                  </p>
                  <div className="mt-4 flex justify-center gap-1.5" aria-hidden="true">
                    {[0, 1, 2].map((index) => (
                      <span
                        key={index}
                        className="h-2 w-2 rounded-full bg-[var(--brand)]"
                        style={{
                          animation: 'dot-bounce 1.2s ease-in-out infinite',
                          animationDelay: `${index * 0.15}s`,
                        }}
                      />
                    ))}
                  </div>
                </Card>
              ) : (
                <>
                  <div className={tab === 'carta' ? '' : 'hidden'}>
                    {requestRejected ? (
                      <Card className="notice notice-warning animate-rise mb-4 text-center">
                        <p className="text-sm font-semibold">
                          El personal no pudo abrir la mesa
                        </p>
                        <p className="mt-1 text-xs opacity-85">
                          Pide ayuda en caja o inténtalo de nuevo.
                        </p>
                        <Button
                          variant="secondary"
                          className="mt-3 h-10"
                          onClick={() => {
                            if (cart.length > 0) handleCartSubmit();
                            else setTab('carta');
                          }}
                        >
                          Reintentar
                        </Button>
                      </Card>
                    ) : sessionOpen && !data.orderingEnabled ? (
                      <Card className="notice notice-warning animate-rise mb-4">
                        {data.orderingMessage ?? 'En este momento no se pueden hacer pedidos.'}
                      </Card>
                    ) : !sessionOpen && !canRequestOpen ? (
                      <Card className="notice notice-warning animate-rise mb-4">
                        {data.requestOpenMessage ??
                          'Pide al personal que abra la mesa para poder pedir.'}
                      </Card>
                    ) : null}

                    <div className="relative mb-4">
                      <Search
                        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                        aria-hidden="true"
                      />
                      <Input
                        aria-label="Buscar en la carta"
                        placeholder="Buscar en la carta…"
                        value={search}
                        className="h-12 pl-10"
                        onChange={(event) => setSearch(event.target.value)}
                      />
                    </div>

                    {grouped.length === 0 ? (
                      <Card className="py-10 text-center">
                        <p className="font-display text-lg">
                          {products.length === 0
                            ? 'La carta está vacía por ahora'
                            : 'No encontramos ese producto'}
                        </p>
                        <p className="mt-1 text-sm text-muted">
                          {products.length === 0
                            ? 'Consulta con el personal.'
                            : 'Prueba con otro nombre.'}
                        </p>
                      </Card>
                    ) : (
                      <div className="space-y-7">
                        {grouped.map(([category, categoryItems]) => (
                          <section
                            key={category}
                            ref={(node) => {
                              sectionRefs.current[category] = node;
                            }}
                            className="scroll-mt-[7.5rem]"
                          >
                            <h2 className="font-promo mb-2.5 text-[1.7rem] font-normal leading-none tracking-[0.04em] text-ink">
                              {category}
                            </h2>
                            <div className="space-y-2.5">
                              {categoryItems.map((product, index) => {
                                const inCart = cart.find((item) => item.productId === product.id);
                                const quantity = inCart?.quantity ?? 0;
                                const stock = Number(product.availableStock);
                                const canAddOne = canAdd && stock > 0 && quantity < stock;
                                return (
                                  <ProductCard
                                    key={product.id}
                                    product={product}
                                    quantity={quantity}
                                    canAdd={canAddOne}
                                    index={index}
                                    onAdd={() => {
                                      addItem(product);
                                      setActiveCategory(category);
                                    }}
                                    onQuantity={(next) => setQuantity(product.id, next)}
                                  />
                                );
                              })}
                            </div>
                          </section>
                        ))}
                      </div>
                    )}
                  </div>

                  {tab === 'pedidos' ? (
                    <div className="animate-fade pb-6">
                      {guestSession ? (
                        <OrdersTab sessionId={guestSession.sessionId} />
                      ) : !sessionOpen ? (
                        <Card className="py-9 text-center">
                          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--brand)]/15 text-[var(--brand)]">
                            <UtensilsCrossed className="h-6 w-6" aria-hidden="true" />
                          </span>
                          <p className="mt-3 font-display text-xl text-ink">
                            Arma tu pedido en la carta
                          </p>
                          <p className="mx-auto mt-1.5 max-w-xs text-sm leading-relaxed text-muted">
                            La mesa está libre. Cuando envíes tu pedido, el personal la abrirá.
                          </p>
                          <Button className="mt-4 w-full" onClick={() => setTab('carta')}>
                            Ir a la carta
                          </Button>
                        </Card>
                      ) : (
                        <Card className="py-9 text-center">
                          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--brand)]/15 text-[var(--brand)]">
                            <ClipboardList className="h-6 w-6" aria-hidden="true" />
                          </span>
                          <p className="mt-3 font-display text-xl text-ink">
                            Ingresa para ver tus pedidos
                          </p>
                          <p className="mx-auto mt-1.5 max-w-xs text-sm leading-relaxed text-muted">
                            Escribe tu nombre y confirma que eres mayor de 18 años.
                          </p>
                          <Button className="mt-4 w-full" onClick={() => openJoin('browse')}>
                            Ingresar a mi mesa
                          </Button>
                        </Card>
                      )}
                    </div>
                  ) : null}

                  {ordersQuery.data && ordersQuery.data.items.length > 0 && tab === 'carta' ? (
                    <p className="sr-only">
                      Último pedido actualizado{' '}
                      {formatTime(ordersQuery.data.items[0]?.createdAt ?? '')}.
                    </p>
                  ) : null}
                </>
              )}
            </>
          ) : null}
        </main>
      </div>

      <div
        className={`pointer-events-none fixed inset-x-0 bottom-[calc(6.1rem+env(safe-area-inset-bottom))] z-30 mx-auto w-full max-w-md px-4 transition-[transform,opacity] duration-300 ease-[var(--ease-out)] ${
          showCartBar ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-4 opacity-0'
        }`}
        aria-hidden={!showCartBar}
      >
        <button
          type="button"
          tabIndex={showCartBar ? 0 : -1}
          disabled={!showCartBar}
          onClick={() => {
            setSubmitError(null);
            setCartOpen(true);
          }}
          className="press pointer-events-auto flex h-14 w-full items-center justify-between rounded-[1.35rem] bg-[var(--brand)] px-4 text-[var(--brand-ink)] disabled:opacity-0"
        >
          <span className="font-promo flex items-center gap-2.5 text-lg font-normal uppercase tracking-[0.06em]">
            <span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-black/10">
              <ShoppingBag className="h-4 w-4" aria-hidden="true" />
              <span
                key={cartCount}
                className="font-mono animate-pop absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--brand-ink)] px-1 text-[10px] font-bold text-[var(--brand)]"
              >
                {cartCount}
              </span>
            </span>
            Ver pedido
          </span>
          <span className="font-mono text-[15px] font-semibold">
            {centsToMoney(cartTotalCents)}
          </span>
        </button>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-md">
        <nav
          aria-label="Navegación del cliente"
          className="brand-glass grid grid-cols-2 border-t border-line px-2 pb-safe pt-1.5"
        >
          <button
            type="button"
            aria-current={tab === 'carta' ? 'page' : undefined}
            className={`press font-promo flex flex-col items-center gap-1 rounded-2xl py-1.5 text-[13px] font-normal uppercase tracking-[0.06em] transition-colors duration-200 ${
              tab === 'carta' ? 'text-[var(--brand)]' : 'text-muted hover:text-ink'
            }`}
            onClick={() => setTab('carta')}
          >
            <span
              className={`flex h-9 w-14 items-center justify-center rounded-full transition-colors duration-200 ${
                tab === 'carta' ? 'bg-[var(--brand)]/15' : ''
              }`}
            >
              <UtensilsCrossed className="h-5 w-5" aria-hidden="true" />
            </span>
            Carta
          </button>
          <button
            type="button"
            aria-current={tab === 'pedidos' ? 'page' : undefined}
            className={`press font-promo relative flex flex-col items-center gap-1 rounded-2xl py-1.5 text-[13px] font-normal uppercase tracking-[0.06em] transition-colors duration-200 ${
              tab === 'pedidos' ? 'text-[var(--brand)]' : 'text-muted hover:text-ink'
            }`}
            onClick={() => setTab('pedidos')}
          >
            <span
              className={`relative flex h-9 w-14 items-center justify-center rounded-full transition-colors duration-200 ${
                tab === 'pedidos' ? 'bg-[var(--brand)]/15' : ''
              }`}
            >
              <ClipboardList className="h-5 w-5" aria-hidden="true" />
              {ordersCount > 0 ? (
                <span
                  key={ordersCount}
                  className="font-mono animate-pop absolute right-1 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--brand)] px-1 text-[10px] font-bold text-[var(--brand-ink)]"
                >
                  {ordersCount}
                </span>
              ) : null}
            </span>
            Mis pedidos
          </button>
        </nav>
      </div>

      <CartSheet
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        onSubmit={handleCartSubmit}
        submitting={submitting}
        error={submitError}
        orderingEnabled={canSubmit}
        orderingMessage={data?.orderingMessage ?? data?.requestOpenMessage ?? null}
        confirmationRequired={data?.confirmationRequired ?? true}
        joined={guestSession !== null}
        requestMode={requestMode}
      />

      <JoinSheet
        open={joinOpen}
        qrToken={qrToken}
        tableNumber={table?.number ?? guestSession?.tableNumber ?? ''}
        brandName={brandName}
        logoUrl={brand?.logoUrl ?? null}
        mode={joinMode}
        items={cart}
        submittingOrder={submitting}
        onClose={() => setJoinOpen(false)}
        onJoined={handleJoined}
        onRequested={handleRequested}
      />

      <HelpSheet
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        cancelWindowMinutes={data?.customerCancelWindowMinutes ?? 2}
      />
    </div>
  );
}
