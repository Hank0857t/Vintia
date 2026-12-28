import { Minus, Plus, Send, Trash2, X } from './icons';
import { cartItemKey, useGuestStore } from '../lib/store';
import { Button, QuantityInput, Textarea, centsToMoney, toCents } from './ui';
import { formatQty } from '../lib/quantity';
import {
  cartLineVolumePercent,
  formatPercent,
  volumeLineCents,
} from '../lib/volume';

export function CartSheet({
  open,
  onClose,
  onSubmit,
  submitting,
  error,
  orderingEnabled,
  orderingMessage,
  confirmationRequired,
  joined,
  requestMode,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: () => void;
  submitting: boolean;
  error: string | null;
  orderingEnabled: boolean;
  orderingMessage: string | null;
  confirmationRequired: boolean;
  joined: boolean;
  requestMode: boolean;
}): React.JSX.Element {
  const cart = useGuestStore((state) => state.cart);
  const setQuantity = useGuestStore((state) => state.setQuantity);
  const setNotes = useGuestStore((state) => state.setNotes);
  const removeItem = useGuestStore((state) => state.removeItem);
  const totalCents = cart.reduce(
    (sum, item) =>
      sum +
      volumeLineCents(
        item.salePrice,
        item.quantity,
        cartLineVolumePercent(item),
      ).total,
    0,
  );
  const count = cart.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <div
      className={`fixed inset-0 z-50 flex items-end justify-center ${
        open ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
      aria-hidden={!open}
      inert={!open}
    >
      <button
        type="button"
        aria-label="Cerrar carrito"
        tabIndex={open ? 0 : -1}
        className={`absolute inset-0 bg-stone-900/45 backdrop-blur-[2px] transition-opacity duration-200 ease-[var(--ease-out)] ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={onClose}
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Tu pedido"
        className={`relative flex max-h-[88dvh] w-full max-w-md flex-col rounded-t-[2rem] border border-line bg-surface transition-transform duration-[340ms] ease-[var(--ease-drawer)] ${
          open ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-line" />
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-3.5">
          <div>
            <h2 className="font-display text-[1.5rem] leading-none tracking-tight">Tu pedido</h2>
            <p className="mt-1 text-xs text-muted">
              {formatQty(count)} producto{Math.abs(count - 1) < 0.0001 ? '' : 's'}
            </p>
          </div>
          <button
            type="button"
            aria-label="Cerrar"
            className="press -mr-1.5 flex h-11 w-11 items-center justify-center rounded-full text-muted hover:bg-panel hover:text-ink"
            onClick={onClose}
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
          {cart.length === 0 ? (
            <div className="py-10 text-center">
              <p className="font-display text-lg text-ink">Tu carrito está vacío</p>
              <p className="mt-1 text-sm text-muted">Agrega algo de la carta para empezar.</p>
            </div>
          ) : (
            cart.map((item) => {
              const volumePercent = cartLineVolumePercent(item);
              const lineCents = volumeLineCents(item.salePrice, item.quantity, volumePercent);
              return (
              <div
                key={cartItemKey(item)}
                className="animate-rise space-y-3 rounded-2xl border border-line bg-canvas/70 p-3.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-display text-[1.05rem] font-medium leading-snug">
                      {item.name}
                    </p>
                    {item.presentationName ? (
                      <p className="mt-0.5 text-[11px] font-semibold text-[var(--brand)]">
                        {item.presentationName}
                      </p>
                    ) : null}
                    {item.options && item.options.length > 0 ? (
                      <p className="mt-1 text-[11px] leading-snug text-muted">
                        {item.options
                          .map((option) =>
                            Number(option.priceDelta) > 0
                              ? `${option.name} (+S/ ${option.priceDelta})`
                              : option.name,
                          )
                          .join(' · ')}
                      </p>
                    ) : null}
                    {item.saleChannel === 'PARA_LLEVAR' ? (
                      <span className="mt-1 inline-flex rounded-full border border-line bg-panel px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-muted">
                        Para llevar
                      </span>
                    ) : null}
                    <p className="font-mono mt-0.5 text-[11px] text-muted">
                      {centsToMoney(toCents(item.salePrice))} c/u
                    </p>
                    {volumePercent > 0 ? (
                      <p className="mt-0.5 text-[10.5px] font-semibold text-accent">
                        Descuento por volumen -{formatPercent(volumePercent)}
                      </p>
                    ) : item.volumeMinQuantity && item.volumePercent ? (
                      <p className="mt-0.5 text-[10.5px] text-muted">
                        Desde {formatQty(item.volumeMinQuantity)}: -
                        {formatPercent(item.volumePercent)}
                      </p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    aria-label={`Quitar ${item.name}`}
                    className="press flex h-11 w-11 items-center justify-center rounded-xl text-muted hover:bg-panel hover:text-[var(--color-danger)]"
                    onClick={() =>
                      removeItem(
                        item.productId,
                        item.presentationId ?? null,
                        item.saleChannel ?? 'LOCAL',
                        item.optionIds,
                      )
                    }
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div className="inline-flex items-center gap-1 rounded-2xl border border-line bg-surface p-0.5">
                    <button
                      type="button"
                      aria-label={`Quitar una unidad de ${item.name}`}
                      className="press flex h-11 w-10 items-center justify-center rounded-xl text-ink hover:bg-panel"
                      onClick={() =>
                        setQuantity(
                          item.productId,
                          item.presentationId ?? null,
                          item.saleChannel ?? 'LOCAL',
                          item.quantity - 1,
                          item.optionIds,
                        )
                      }
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <QuantityInput
                      aria-label={`Cantidad de ${item.name}`}
                      value={item.quantity}
                      className="font-mono h-10 w-14 min-w-0 rounded-xl border-0 bg-transparent px-0 py-0 text-center text-sm font-semibold"
                      onChange={(next) =>
                        setQuantity(
                          item.productId,
                          item.presentationId ?? null,
                          item.saleChannel ?? 'LOCAL',
                          next,
                          item.optionIds,
                        )
                      }
                    />
                    <button
                      type="button"
                      aria-label={`Agregar una unidad de ${item.name}`}
                      className="press flex h-11 w-10 items-center justify-center rounded-xl text-ink hover:bg-panel"
                      onClick={() =>
                        setQuantity(
                          item.productId,
                          item.presentationId ?? null,
                          item.saleChannel ?? 'LOCAL',
                          item.quantity + 1,
                          item.optionIds,
                        )
                      }
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                  <span className="text-right">
                    {lineCents.discount > 0 ? (
                      <span className="font-mono block text-[11px] text-muted line-through">
                        {centsToMoney(lineCents.gross)}
                      </span>
                    ) : null}
                    <span className="font-mono text-sm font-semibold">
                      {centsToMoney(lineCents.total)}
                    </span>
                  </span>
                </div>
                <Textarea
                  aria-label={`Notas para ${item.name}`}
                  placeholder="Notas (sin hielo, vaso aparte…)"
                  value={item.notes}
                  maxLength={300}
                  rows={2}
                  onChange={(event) =>
                    setNotes(
                      item.productId,
                      item.presentationId ?? null,
                      item.saleChannel ?? 'LOCAL',
                      event.target.value,
                      item.optionIds,
                    )
                  }
                />
              </div>
              );
            })
          )}

          {cart.length > 0 ? (
            <p className="px-1 text-xs leading-relaxed text-muted">
              {requestMode
                ? 'El personal abrirá la mesa y tu pedido se enviará automáticamente.'
                : joined
                  ? confirmationRequired
                    ? 'El personal confirmará tu pedido antes de prepararlo.'
                    : 'Tu pedido pasará directo al área de preparación.'
                  : 'Al continuar solo te pediremos tu nombre y edad.'}
            </p>
          ) : null}
          {!orderingEnabled ? (
            <p className="notice notice-warning">
              {orderingMessage ?? 'En este momento no se pueden hacer pedidos.'}
            </p>
          ) : null}
          {error && error !== orderingMessage ? (
            <p role="alert" className="notice notice-danger animate-rise">
              {error}
            </p>
          ) : null}
        </div>

        <footer className="border-t border-line px-5 pb-safe pt-3.5">
          <div className="mb-3 flex items-center justify-between">
            <span className="font-promo text-base font-normal uppercase tracking-[0.08em] text-muted">
              Total
            </span>
            <span className="font-mono text-xl font-semibold">
              {centsToMoney(totalCents)}
            </span>
          </div>
          <Button
            className="h-12 w-full text-[15px]"
            loading={submitting}
            disabled={cart.length === 0 || !orderingEnabled}
            onClick={onSubmit}
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            {requestMode
              ? 'Solicitar apertura'
              : joined
                ? 'Enviar pedido'
                : 'Confirmar y enviar'}
          </Button>
        </footer>
      </section>
    </div>
  );
}
