import { useState } from 'react';
import { Minus, Plus } from './icons';
import type { CartItem, CartOption } from '../lib/store';
import type { CartaProduct } from '../lib/types';
import { ProductOptionsSheet } from './ProductOptionsSheet';
import { QuantityInput, centsToMoney, toCents } from './ui';
import { formatQty, roundQty } from '../lib/quantity';
import {
  formatPercent,
  volumePercentForQuantity,
  volumeRuleFor,
  volumeThresholdForSelection,
} from '../lib/volume';

export interface ProductSelection {
  presentationId: number | null;
  presentationName: string | null;
  salePrice: string;
  saleChannel: 'LOCAL' | 'PARA_LLEVAR';
  optionIds: number[];
  options: CartOption[];
  volumeMinQuantity: number | null;
  volumePercent: number | null;
}

export function ProductCard({
  product,
  cart,
  canAdd,
  index,
  highlighted = false,
  featured = false,
  domId,
  onAdd,
  onQuantity,
}: {
  product: CartaProduct;
  cart: CartItem[];
  canAdd: boolean;
  index: number;
  highlighted?: boolean;
  /** Tarjeta de carrusel: acción en fila propia y sin `nowrap` en pantallas anchas. */
  featured?: boolean;
  /** `null` evita ids duplicados cuando la tarjeta también aparece en Destacados. */
  domId?: string | null;
  onAdd: (selection: ProductSelection) => void;
  onQuantity: (
    presentationId: number | null,
    saleChannel: 'LOCAL' | 'PARA_LLEVAR',
    quantity: number,
    optionIds?: number[],
  ) => void;
}): React.JSX.Element {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selectedChannel, setSelectedChannel] = useState<'LOCAL' | 'PARA_LLEVAR'>('LOCAL');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const baseStock = Number(product.availableStock);
  const presentations = product.presentations ?? [];
  const hasOptionGroups = (product.optionGroups?.length ?? 0) > 0;
  const selected = presentations.find((item) => item.id === selectedId) ?? null;
  const factor = selected ? Number(selected.factor) : 1;
  const stock = selected ? roundQty(baseStock / factor) : roundQty(baseStock);
  const localPrice = selected ? selected.salePrice : product.salePrice;
  const takeawayPrice = selected ? selected.takeawayPrice : product.takeawayPrice;
  const salePrice = selectedChannel === 'PARA_LLEVAR' ? takeawayPrice : localPrice;
  const hasPriceDifference =
    product.takeawayPrice !== product.salePrice ||
    presentations.some((item) => item.takeawayPrice !== item.salePrice);
  const soldOut = stock <= 0;
  const lowStock = !soldOut && stock <= 3;
  const presentationId = selected ? selected.id : null;
  const inCart = hasOptionGroups
    ? undefined
    : cart.find(
        (item) =>
          item.productId === product.id &&
          (item.presentationId ?? null) === presentationId &&
          (item.saleChannel ?? 'LOCAL') === selectedChannel &&
          (item.optionIds?.length ?? 0) === 0,
      );
  const quantity = inCart?.quantity ?? 0;
  const canAddOne = canAdd && !soldOut && quantity < stock;
  const volumeRule = volumeRuleFor(product, selected);
  const volumeThreshold = volumeThresholdForSelection(volumeRule, factor);
  const activeVolumePercent = volumePercentForQuantity(
    volumeThreshold,
    volumeRule?.percent,
    quantity,
  );

  return (
    <article
      id={domId === null ? undefined : (domId ?? `menu-product-${product.id}`)}
      data-guide="menu-product"
      className={`animate-rise hover-lift flex flex-wrap items-stretch gap-3 rounded-[1.45rem] border bg-surface p-3.5 transition-[border-color,box-shadow] duration-300 ${featured ? '' : 'sm:flex-nowrap'} ${
        highlighted
          ? 'border-[var(--brand)] ring-2 ring-[var(--brand)]/35'
          : 'border-line'
      }`}
      style={{ animationDelay: `${Math.min(index, 8) * 45}ms` }}
    >
      <div className="brand-tile relative flex h-[4.4rem] w-[4.4rem] shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-line">
        <span className="font-display text-[1.75rem] leading-none text-ink/65">
          {(product.name.trim().slice(0, 1) || '-').toUpperCase()}
        </span>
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
      </div>

      <div className="flex min-w-0 shrink grow basis-[7.5rem] flex-col justify-between py-0.5 max-[359px]:basis-[6rem] sm:basis-0">
        <div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="font-display text-[1.06rem] font-medium leading-snug text-ink">
              {product.name}
            </h3>
            {lowStock ? (
              <span className="tag-warning font-mono rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide">
                Quedan {formatQty(stock)}
              </span>
            ) : null}
            {soldOut ? (
              <span className="font-mono rounded-full border border-line bg-panel/60 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-muted">
                Agotado
              </span>
            ) : null}
          </div>
          {product.brandName ? (
            <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--brand)]">
              {product.brandName}
            </p>
          ) : null}
          {product.description ? (
            <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-muted">
              {product.description}
            </p>
          ) : null}
          {presentations.length > 0 ? (
            <div
              role="group"
              aria-label={`Presentaciones de ${product.name}`}
              className="mt-1.5 flex flex-wrap gap-1.5"
            >
              <button
                type="button"
                aria-pressed={selectedId === null}
                onClick={() => setSelectedId(null)}
                className={`press rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                  selectedId === null
                    ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                    : 'border-line bg-canvas text-muted hover:text-ink'
                }`}
              >
                {product.unit}
              </button>
              {presentations.map((presentation) => (
                <button
                  key={presentation.id}
                  type="button"
                  aria-pressed={selectedId === presentation.id}
                  onClick={() => setSelectedId(presentation.id)}
                  className={`press rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                    selectedId === presentation.id
                      ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                      : 'border-line bg-canvas text-muted hover:text-ink'
                  }`}
                >
                  {presentation.name}
                </button>
              ))}
            </div>
          ) : null}
          {hasPriceDifference ? (
            <div
              role="group"
              aria-label={`${product.name}: consumo en local o para llevar`}
              className={`mt-1.5 inline-flex rounded-full border border-line bg-canvas p-0.5 ${
                featured ? 'whitespace-nowrap' : ''
              }`}
            >
              <button
                type="button"
                aria-pressed={selectedChannel === 'LOCAL'}
                onClick={() => setSelectedChannel('LOCAL')}
                className={`press rounded-full px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                  selectedChannel === 'LOCAL'
                    ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                    : 'text-muted hover:text-ink'
                }`}
              >
                Precio local
              </button>
              <button
                type="button"
                aria-pressed={selectedChannel === 'PARA_LLEVAR'}
                onClick={() => setSelectedChannel('PARA_LLEVAR')}
                className={`press rounded-full px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                  selectedChannel === 'PARA_LLEVAR'
                    ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                    : 'text-muted hover:text-ink'
                }`}
              >
                Precio para llevar
              </button>
            </div>
          ) : null}
        </div>
        <div className="mt-2">
          <p className="font-mono flex flex-wrap items-baseline gap-1.5 text-[14px] font-semibold tracking-tight text-ink">
            {activeVolumePercent > 0 ? (
              <>
                <span className="text-accent">
                  {centsToMoney(
                    Math.round((toCents(salePrice) * (100 - activeVolumePercent)) / 100),
                  )}
                </span>
                <span className="text-[11px] font-normal text-muted line-through">
                  {centsToMoney(toCents(salePrice))}
                </span>
              </>
            ) : (
              <span>{centsToMoney(toCents(salePrice))}</span>
            )}
          </p>
          {volumeRule && volumeThreshold !== null ? (
            <p className="mt-0.5 text-[10.5px] leading-snug text-muted">
              {activeVolumePercent > 0
                ? `Descuento por volumen -${formatPercent(activeVolumePercent)} aplicado`
                : `Desde ${formatQty(volumeThreshold)} ${selected ? selected.name : product.unit}: -${formatPercent(volumeRule.percent)}`}
            </p>
          ) : null}
        </div>
      </div>

      <div
        className={
          featured
            ? 'flex w-full shrink-0 items-center justify-end'
            : 'ml-auto flex shrink-0 items-center'
        }
      >
        {!hasOptionGroups && quantity > 0 ? (
          <div className="animate-pop inline-flex items-center rounded-2xl border border-line bg-canvas p-0.5">
            <button
              type="button"
              aria-label={`Quitar una unidad de ${product.name}`}
              className="press flex h-11 w-9 items-center justify-center rounded-xl text-ink hover:bg-panel"
              onClick={() => onQuantity(presentationId, selectedChannel, quantity - 1)}
            >
              <Minus className="h-4 w-4" />
            </button>
            <QuantityInput
              aria-label={`Cantidad de ${product.name}`}
              value={quantity}
              max={stock}
              className="font-mono h-10 w-12 min-w-0 rounded-xl border-0 bg-transparent px-0 py-0 text-center text-sm font-semibold"
              onChange={(next) => onQuantity(presentationId, selectedChannel, next)}
            />
            <button
              type="button"
              aria-label={`Agregar una unidad de ${product.name}`}
              className="press flex h-11 w-9 items-center justify-center rounded-xl text-ink hover:bg-panel disabled:opacity-35"
              disabled={!canAddOne}
              onClick={() => onQuantity(presentationId, selectedChannel, quantity + 1)}
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            aria-label={`Agregar ${product.name} al pedido`}
            disabled={!canAddOne}
            onClick={() => {
              if (hasOptionGroups) {
                setOptionsOpen(true);
                return;
              }
              onAdd({
                presentationId,
                presentationName: selected ? selected.name : null,
                salePrice,
                saleChannel: selectedChannel,
                optionIds: [],
                options: [],
                volumeMinQuantity: volumeThreshold,
                volumePercent: volumeRule?.percent ?? null,
              });
            }}
            className="press flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--brand)] text-[var(--brand-ink)] transition-colors duration-200 hover:bg-[var(--brand-hover)] disabled:cursor-not-allowed disabled:bg-panel disabled:text-muted"
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>
      {optionsOpen ? (
        <ProductOptionsSheet
          open={optionsOpen}
          product={product}
          baseSalePrice={salePrice}
          stock={stock}
          onClose={() => setOptionsOpen(false)}
          onConfirm={(selection) => {
            onAdd({
              presentationId,
              presentationName: selected ? selected.name : null,
              salePrice: selection.salePrice,
              saleChannel: selectedChannel,
              optionIds: selection.optionIds,
              options: selection.options,
              volumeMinQuantity: volumeThreshold,
              volumePercent: volumeRule?.percent ?? null,
            });
            setOptionsOpen(false);
          }}
        />
      ) : null}
    </article>
  );
}
