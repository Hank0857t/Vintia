import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  ClipboardList,
  Clock3,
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
import { formatQty } from '../lib/quantity';
import { cartLineVolumePercent, volumeLineCents } from '../lib/volume';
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
import { ProductCard, type ProductSelection } from './ProductCard';
import { JoinSheet } from './JoinSheet';
import { RouletteModal } from './RouletteModal';
import { OrdersTab } from './OrdersTab';
import { HelpSheet } from './HelpSheet';
import { MenuGuide } from './MenuGuide';
import { Select } from './Select';
import { HelpCircle, X } from './icons';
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

function normalizeText(value: string): string {
  return value
    .toLocaleLowerCase('es')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

type MenuSort = 'ORDER' | 'PRICE_ASC' | 'PRICE_DESC' | 'NAME';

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

function setBrandTabIcon(logoUrl: string | null): void {
  let icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!icon) {
    icon = document.createElement('link');
    icon.rel = 'icon';
    document.head.appendChild(icon);
  }
  icon.removeAttribute('type');
  icon.href = logoUrl ?? '/icon.svg';

  let appleIcon = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (!appleIcon) {
    appleIcon = document.createElement('link');
    appleIcon.rel = 'apple-touch-icon';
    document.head.appendChild(appleIcon);
  }
  appleIcon.href = logoUrl ?? '/icon-192.png';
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
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchActiveIndex, setSearchActiveIndex] = useState(0);
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [brandFilter, setBrandFilter] = useState('');
  const [areaFilter, setAreaFilter] = useState('');
  const [sortBy, setSortBy] = useState<MenuSort>('ORDER');
  const [selectedProductId, setSelectedProductId] = useState<number | null>(null);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinMode, setJoinMode] = useState<'order' | 'browse' | 'request'>('browse');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const idemRef = useRef<{ signature: string; key: string } | null>(null);
  const autoJoinRef = useRef(false);
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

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
    socket.on('roulette.spun', () => {
      void queryClient.invalidateQueries({ queryKey: ['public-roulette'] });
      void queryClient.invalidateQueries({ queryKey: ['guest-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['public-carta', qrToken] });
    });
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
  const featured = data?.destacados ?? [];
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
    setBrandTabIcon(brand?.logoUrl ?? null);
  }, [data, brandName, brand?.logoUrl, table]);

  const products = items;
  const categoryOptions = useMemo(
    () => Array.from(new Set(products.map((product) => product.categoryName))),
    [products],
  );
  const brandOptions = useMemo(
    () =>
      Array.from(
        new Set(
          products
            .map((product) => product.brandName)
            .filter((name): name is string => Boolean(name)),
        ),
      ),
    [products],
  );
  const areaOptions = useMemo(
    () => Array.from(new Map(products.map((product) => [product.area.id, product.area])).values()),
    [products],
  );
  const showAreaFilter = areaOptions.length > 1;
  const baseProducts = useMemo(
    () =>
      products.filter((product) => {
        if (onlyAvailable && Number(product.availableStock) <= 0) return false;
        if (categoryFilter && product.categoryName !== categoryFilter) return false;
        if (brandFilter && product.brandName !== brandFilter) return false;
        if (areaFilter && String(product.area.id) !== areaFilter) return false;
        return true;
      }),
    [products, onlyAvailable, categoryFilter, brandFilter, areaFilter],
  );
  const matches = useMemo(() => {
    const term = normalizeText(search.trim());
    if (term.length === 0) return baseProducts;
    return baseProducts.filter((product) =>
      normalizeText(
        `${product.name} ${product.categoryName} ${product.brandName ?? ''} ${
          product.description ?? ''
        } ${(product.presentations ?? []).map((presentation) => presentation.name).join(' ')}`,
      ).includes(term),
    );
  }, [baseProducts, search]);
  const filtered = useMemo(() => {
    const list = [...matches];
    if (sortBy === 'PRICE_ASC') {
      list.sort((a, b) => Number(a.salePrice) - Number(b.salePrice));
    } else if (sortBy === 'PRICE_DESC') {
      list.sort((a, b) => Number(b.salePrice) - Number(a.salePrice));
    } else if (sortBy === 'NAME') {
      list.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    }
    return list;
  }, [matches, sortBy]);
  const suggestions = search.trim().length > 0 ? matches.slice(0, 8) : [];
  const showSuggestions = searchOpen && search.trim().length > 0;
  const safeSearchIndex = Math.min(
    searchActiveIndex,
    Math.max(0, suggestions.length - 1),
  );
  const hasActiveFilters =
    onlyAvailable ||
    Boolean(categoryFilter) ||
    Boolean(brandFilter) ||
    Boolean(areaFilter) ||
    sortBy !== 'ORDER';
  const activeCriteria = hasActiveFilters || search.trim().length > 0;
  const resetFilters = (): void => {
    setOnlyAvailable(false);
    setCategoryFilter('');
    setBrandFilter('');
    setAreaFilter('');
    setSortBy('ORDER');
  };

  useEffect(() => {
    if (!searchOpen) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && !searchBoxRef.current?.contains(event.target)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [searchOpen]);

  useEffect(
    () => () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    },
    [],
  );

  const selectProduct = (product: CartaProduct): void => {
    setSearch('');
    setSearchOpen(false);
    setSearchActiveIndex(0);
    setActiveCategory(product.categoryName);
    setSelectedProductId(product.id);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    window.setTimeout(() => {
      document
        .getElementById(`menu-product-${product.id}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
    highlightTimerRef.current = window.setTimeout(() => {
      setSelectedProductId(null);
      highlightTimerRef.current = null;
    }, 2800);
  };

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
    (sum, item) =>
      sum +
      volumeLineCents(
        item.salePrice,
        item.quantity,
        cartLineVolumePercent(item),
      ).total,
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

  const addProductToCart = (product: CartaProduct, selection: ProductSelection): void => {
    addItem({
      id: product.id,
      name: product.name,
      salePrice: selection.salePrice,
      presentationId: selection.presentationId,
      presentationName: selection.presentationName,
      saleChannel: selection.saleChannel,
      optionIds: selection.optionIds,
      options: selection.options,
      volumeMinQuantity: selection.volumeMinQuantity,
      volumePercent: selection.volumePercent,
    });
    setActiveCategory(product.categoryName);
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
        presentationId: item.presentationId ?? null,
        saleChannel: item.saleChannel ?? 'LOCAL',
        quantity: item.quantity,
        notes: item.notes.trim(),
        optionIds: [...(item.optionIds ?? [])].sort((a, b) => a - b),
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
    autoJoinRef.current = false;
    setJoinOpen(false);
    toast.success(`Solicitud enviada para la mesa ${response.tableNumber}`);
    await queryClient.invalidateQueries({ queryKey: ['public-carta', qrToken] });
  };

  useEffect(() => {
    if (!data) return;
    if (!data.sessionOpen || !data.openRequest) {
      autoJoinRef.current = false;
      return;
    }
    if (guestSession) return;
    const request = data.openRequest;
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
        if (pendingCart.length > 0) {
          const sent = await postOrder(pendingCart);
          if (!sent) setTab('carta');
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
  }, [data, guestSession, qrToken, queryClient]);

  const showCartBar = cartCount > 0 && tab === 'carta' && !requestPending;

  return (
    <div className="min-h-dvh w-full">
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col pb-48">
        <header
          data-guide="menu-header"
          className="brand-glass sticky top-0 z-30 border-b border-line px-4 pb-2.5 pt-safe"
        >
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
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                aria-label="Abrir guía rápida"
                title="Guía rápida"
                onClick={() => setGuideOpen(true)}
                className="press flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-[var(--brand)] hover:bg-panel min-[400px]:w-auto min-[400px]:gap-1.5 min-[400px]:px-2.5"
              >
                <Sparkles className="h-[17px] w-[17px]" />
                <span className="hidden min-[400px]:inline text-[11px] font-semibold">Guía</span>
              </button>
              <button
                type="button"
                aria-label="Ayuda para pedir"
                title="Ayuda"
                onClick={() => setHelpOpen(true)}
                className="press flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-muted hover:text-ink"
              >
                <HelpCircle className="h-[18px] w-[18px]" />
              </button>
              <ThemeToggle compact />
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

                    <div ref={searchBoxRef} className="relative mt-3" data-guide="menu-search">
                      <Search
                        className="pointer-events-none absolute left-3.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted"
                        aria-hidden="true"
                      />
                      <Input
                        role="combobox"
                        aria-label="Buscar o seleccionar un producto"
                        aria-expanded={showSuggestions}
                        aria-controls="menu-search-listbox"
                        aria-autocomplete="list"
                        aria-activedescendant={
                          showSuggestions && suggestions[safeSearchIndex]
                            ? `menu-suggestion-${suggestions[safeSearchIndex].id}`
                            : undefined
                        }
                        placeholder="Buscar o elegir un producto…"
                        value={search}
                        className="h-11 pl-10 pr-10"
                        onFocus={() => setSearchOpen(true)}
                        onChange={(event) => {
                          setSearch(event.target.value);
                          setSearchOpen(true);
                          setSearchActiveIndex(0);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'ArrowDown') {
                            event.preventDefault();
                            setSearchOpen(true);
                            setSearchActiveIndex((current) =>
                              Math.min(suggestions.length - 1, current + 1),
                            );
                          } else if (event.key === 'ArrowUp') {
                            event.preventDefault();
                            setSearchActiveIndex((current) => Math.max(0, current - 1));
                          } else if (event.key === 'Enter') {
                            if (showSuggestions && suggestions[safeSearchIndex]) {
                              event.preventDefault();
                              selectProduct(suggestions[safeSearchIndex]);
                            }
                          } else if (event.key === 'Escape') {
                            setSearchOpen(false);
                          }
                        }}
                      />
                      {search.length > 0 ? (
                        <button
                          type="button"
                          aria-label="Limpiar búsqueda"
                          onClick={() => {
                            setSearch('');
                            setSearchOpen(false);
                            setSearchActiveIndex(0);
                          }}
                          className="press absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:bg-panel hover:text-ink"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      ) : null}

                      {showSuggestions ? (
                        <div className="animate-fade absolute inset-x-0 top-[calc(100%+0.4rem)] z-40 overflow-hidden rounded-2xl border border-line bg-surface shadow-xl">
                          {suggestions.length === 0 ? (
                            <p className="px-3.5 py-4 text-center text-sm text-muted">
                              No encontramos un producto con ese nombre.
                            </p>
                          ) : (
                            <ul
                              id="menu-search-listbox"
                              role="listbox"
                              aria-label="Productos encontrados"
                              className="scrollbar-none max-h-72 overflow-y-auto p-1.5"
                            >
                              {suggestions.map((product, index) => {
                                const active = index === safeSearchIndex;
                                const stock = Number(product.availableStock);
                                return (
                                  <li
                                    key={product.id}
                                    id={`menu-suggestion-${product.id}`}
                                    role="option"
                                    aria-selected={active}
                                  >
                                    <button
                                      type="button"
                                      onMouseDown={(event) => event.preventDefault()}
                                      onMouseEnter={() => setSearchActiveIndex(index)}
                                      onClick={() => selectProduct(product)}
                                      className={`press flex min-h-[3.25rem] w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                                        active ? 'bg-[var(--brand)]/10' : 'hover:bg-panel'
                                      }`}
                                    >
                                      <span
                                        className="brand-tile relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line font-display text-base text-ink/65"
                                        aria-hidden="true"
                                      >
                                        {(product.name.trim().slice(0, 1) || '?').toUpperCase()}
                                        {product.imageUrl ? (
                                          <img
                                            src={product.imageUrl}
                                            alt=""
                                            loading="lazy"
                                            onError={(event) => {
                                              event.currentTarget.style.display = 'none';
                                            }}
                                            className="absolute inset-0 h-full w-full object-cover"
                                          />
                                        ) : null}
                                      </span>
                                      <span className="min-w-0 flex-1">
                                        <span className="block truncate text-sm font-medium text-ink">
                                          {product.name}
                                        </span>
                                        <span className="block truncate text-[11px] text-muted">
                                          {product.categoryName}
                                          {product.brandName ? ` · ${product.brandName}` : ''}
                                          {stock <= 0 ? ' · Agotado' : ''}
                                        </span>
                                      </span>
                                      <span className="shrink-0 font-mono text-sm font-semibold text-ink">
                                        {centsToMoney(toCents(product.salePrice))}
                                      </span>
                                    </button>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                          {search.trim().length > 0 && matches.length > suggestions.length ? (
                            <p className="border-t border-line px-3.5 py-2 text-[11px] text-muted">
                              Mostrando {suggestions.length} de {matches.length} · escribe para
                              afinar la búsqueda.
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

          {categories.length > 1 ? (
            <div
              role="tablist"
              aria-label="Categorías de la carta"
              data-guide="menu-categories"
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
                <h1
                  className={
                    guestSession
                      ? 'font-display mt-1.5 text-balance text-[2.2rem] font-medium leading-[1.03] tracking-[-0.02em] text-[var(--brand)]'
                      : 'font-promo mt-1.5 text-balance text-[2.5rem] font-normal uppercase leading-none tracking-[0.03em] text-[var(--brand)]'
                  }
                >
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

                    {!activeCriteria && featured.length > 0 ? (
                      <section aria-label="Productos destacados" className="mb-5">
                        <div className="mb-2.5">
                          <p className="font-promo text-[13px] font-normal uppercase tracking-[0.08em] text-[var(--brand)]">
                            Sugerencias
                          </p>
                          <h2 className="font-promo text-[1.7rem] font-normal leading-none tracking-[0.04em] text-ink">
                            Los más pedidos
                          </h2>
                        </div>
                        <div className="scrollbar-none -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1">
                          {featured.map((product, index) => (
                            <div
                              key={product.id}
                              className="w-[19rem] max-w-[calc(100vw-2rem)] shrink-0 snap-start"
                            >
                              <ProductCard
                                product={product}
                                cart={cart}
                                canAdd={canAdd}
                                index={index}
                                featured
                                domId={null}
                                onAdd={(selection) => addProductToCart(product, selection)}
                                onQuantity={(presentationId, saleChannel, next, optionIds) =>
                                  setQuantity(
                                    product.id,
                                    presentationId,
                                    saleChannel,
                                    next,
                                    optionIds,
                                  )
                                }
                              />
                            </div>
                          ))}
                        </div>
                      </section>
                    ) : null}

                    <div data-guide="menu-filters" className="mb-4 space-y-2">
                      <div className="relative -mx-1">
                        <div className="scrollbar-none flex snap-x items-center gap-2 overflow-x-auto px-1 pb-1 pr-8">
                        <button
                          type="button"
                          aria-pressed={onlyAvailable}
                          onClick={() => setOnlyAvailable((current) => !current)}
                          className={`press flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-colors duration-200 ${
                            onlyAvailable
                              ? 'brand-chip-active border-transparent'
                              : 'border-line bg-surface text-muted hover:text-ink'
                          }`}
                        >
                          {onlyAvailable ? <Check className="h-3.5 w-3.5" /> : null}
                          Solo disponibles
                        </button>

                        <Select
                          ariaLabel="Filtrar por categoría"
                          value={categoryFilter}
                          onChange={setCategoryFilter}
                          active={Boolean(categoryFilter)}
                          options={[
                            { value: '', label: 'Todas las categorías' },
                            ...categoryOptions.map((category) => ({
                              value: category,
                              label: category,
                            })),
                          ]}
                        />

                        {brandOptions.length > 0 ? (
                          <Select
                            ariaLabel="Filtrar por marca"
                            value={brandFilter}
                            onChange={setBrandFilter}
                            active={Boolean(brandFilter)}
                            options={[
                              { value: '', label: 'Todas las marcas' },
                              ...brandOptions.map((brand) => ({
                                value: brand,
                                label: brand,
                              })),
                            ]}
                          />
                        ) : null}

                        {showAreaFilter ? (
                          <>
                            <button
                              type="button"
                              aria-pressed={areaFilter === ''}
                              onClick={() => setAreaFilter('')}
                              className={`press h-10 shrink-0 rounded-full border px-3.5 text-xs font-semibold transition-colors duration-200 ${
                                areaFilter === ''
                                  ? 'brand-chip-active border-transparent'
                                  : 'border-line bg-surface text-muted hover:text-ink'
                              }`}
                            >
                              Todas las áreas
                            </button>
                            {areaOptions.map((area) => {
                              const value = String(area.id);
                              return (
                                <button
                                  key={area.id}
                                  type="button"
                                  aria-pressed={areaFilter === value}
                                  onClick={() => setAreaFilter(value)}
                                  className={`press h-10 shrink-0 rounded-full border px-3.5 text-xs font-semibold transition-colors duration-200 ${
                                    areaFilter === value
                                      ? 'brand-chip-active border-transparent'
                                      : 'border-line bg-surface text-muted hover:text-ink'
                                  }`}
                                >
                                  {area.name}
                                </button>
                              );
                            })}
                          </>
                        ) : null}

                        <Select
                          ariaLabel="Ordenar productos"
                          value={sortBy}
                          onChange={(next) => setSortBy(next as MenuSort)}
                          active={sortBy !== 'ORDER'}
                          options={[
                            { value: 'ORDER', label: 'Orden de carta' },
                            { value: 'PRICE_ASC', label: 'Precio: menor a mayor' },
                            { value: 'PRICE_DESC', label: 'Precio: mayor a menor' },
                            { value: 'NAME', label: 'Nombre (A-Z)' },
                          ]}
                        />

                        {hasActiveFilters ? (
                          <button
                            type="button"
                            onClick={resetFilters}
                            className="press h-10 shrink-0 rounded-full px-2.5 text-xs font-semibold text-[var(--brand)] underline-offset-2 hover:underline"
                          >
                            Limpiar filtros
                          </button>
                        ) : null}
                        </div>
                        <div
                          className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-[var(--color-canvas)] to-transparent"
                          aria-hidden="true"
                        />
                      </div>

                      {activeCriteria ? (
                        <p className="text-[11px] text-muted">
                          Mostrando {filtered.length} de {products.length} producto
                          {products.length === 1 ? '' : 's'}
                        </p>
                      ) : null}
                    </div>

                    {grouped.length === 0 ? (
                      <Card className="py-10 text-center">
                        <p className="font-display text-lg">
                          {products.length === 0
                            ? 'La carta está vacía por ahora'
                            : hasActiveFilters && search.trim().length === 0
                              ? 'No hay productos con esos filtros'
                              : 'No encontramos ese producto'}
                        </p>
                        <p className="mt-1 text-sm text-muted">
                          {products.length === 0
                            ? 'Consulta con el personal.'
                            : hasActiveFilters
                              ? 'Prueba quitando algún filtro o cambiando la búsqueda.'
                              : 'Prueba con otro nombre.'}
                        </p>
                        {products.length > 0 && activeCriteria ? (
                          <Button
                            variant="secondary"
                            className="mt-3 h-10"
                            onClick={() => {
                              setSearch('');
                              setSearchOpen(false);
                              resetFilters();
                            }}
                          >
                            Limpiar filtros
                          </Button>
                        ) : null}
                      </Card>
                    ) : (
                      <div className="space-y-7">
                        {grouped.map(([category, categoryItems]) => (
                          <section
                            key={category}
                            ref={(node) => {
                              sectionRefs.current[category] = node;
                            }}
                            className="scroll-mt-[11.5rem]"
                          >
                            <h2 className="font-promo mb-2.5 text-[1.7rem] font-normal leading-none tracking-[0.04em] text-ink">
                              {category}
                            </h2>
                            <div className="space-y-2.5">
                              {categoryItems.map((product, index) => (
                                <ProductCard
                                  key={product.id}
                                  product={product}
                                  cart={cart}
                                  canAdd={canAdd}
                                  index={index}
                                  highlighted={selectedProductId === product.id}
                                  onAdd={(selection) => addProductToCart(product, selection)}
                                  onQuantity={(presentationId, saleChannel, next, optionIds) =>
                                    setQuantity(
                                      product.id,
                                      presentationId,
                                      saleChannel,
                                      next,
                                      optionIds,
                                    )
                                  }
                                />
                              ))}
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
          data-guide="menu-cart"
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
                key={formatQty(cartCount)}
                className="font-mono animate-pop absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--brand-ink)] px-1 text-[10px] font-bold text-[var(--brand)]"
              >
                {formatQty(cartCount)}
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
            data-guide="menu-orders-tab"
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

      {guestSession ? <RouletteModal token={guestSession.token} /> : null}

      <HelpSheet
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        cancelWindowMinutes={data?.customerCancelWindowMinutes ?? 2}
      />

      <MenuGuide open={guideOpen} onClose={() => setGuideOpen(false)} />
    </div>
  );
}
