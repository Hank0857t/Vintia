import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, X } from './icons';
import { Button, centsToMoney, toCents } from './ui';
import type { CartaProduct } from '../lib/types';
import type { CartOption } from '../lib/store';

export interface ProductOptionsSelection {
  optionIds: number[];
  options: CartOption[];
  salePrice: string;
}

export function ProductOptionsSheet({
  open,
  product,
  baseSalePrice,
  stock,
  onClose,
  onConfirm,
}: {
  open: boolean;
  product: CartaProduct;
  baseSalePrice: string;
  stock: number;
  onClose: () => void;
  onConfirm: (selection: ProductOptionsSelection) => void;
}): React.JSX.Element {
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  const groups = product.optionGroups ?? [];
  const selectedSet = new Set(selectedIds);
  const selectedOptions = groups.flatMap((group) =>
    group.options
      .filter((option) => selectedSet.has(option.id))
      .map((option) => ({
        option,
        groupName: group.name,
      })),
  );
  const deltaCents = selectedOptions.reduce(
    (sum, entry) => sum + toCents(entry.option.priceDelta),
    0,
  );
  const totalCents = toCents(baseSalePrice) + deltaCents;
  const missingRequired = groups.some(
    (group) => group.required && !group.options.some((option) => selectedSet.has(option.id)),
  );
  const canConfirm = stock > 0 && !missingRequired;

  const toggleOption = (groupId: number, optionId: number, multiple: boolean): void => {
    setSelectedIds((current) => {
      const group = groups.find((item) => item.id === groupId);
      if (!group) return current;
      const groupOptionIds = new Set(group.options.map((item) => item.id));
      const inGroup = current.filter((id) => groupOptionIds.has(id));
      if (inGroup.includes(optionId)) {
        if (!multiple && group.required) return current;
        return current.filter((id) => id !== optionId);
      }
      if (!multiple) {
        return [...current.filter((id) => !groupOptionIds.has(id)), optionId];
      }
      return [...current, optionId];
    });
  };

  const confirm = (): void => {
    if (!canConfirm) return;
    const orderedIds = groups.flatMap((group) =>
      group.options
        .filter((option) => selectedSet.has(option.id))
        .map((option) => option.id),
    );
    const options: CartOption[] = selectedOptions.map(({ option, groupName }) => ({
      name: option.name,
      groupName,
      priceDelta: option.priceDelta,
    }));
    onConfirm({
      optionIds: orderedIds,
      options,
      salePrice: centsToMoney(totalCents),
    });
    setSelectedIds([]);
  };

  // Se monta en document.body: las tarjetas de producto usan animate-rise con transform,
  // lo que convertiría la tarjeta en el bloque contenedor de un elemento fixed.
  return createPortal(
    <div
      className={`fixed inset-0 z-[58] flex items-end justify-center ${
        open ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
      aria-hidden={!open}
      inert={!open}
    >
      <button
        type="button"
        aria-label="Cerrar opciones"
        tabIndex={open ? 0 : -1}
        onClick={onClose}
        className={`absolute inset-0 bg-stone-900/45 backdrop-blur-[2px] transition-opacity duration-200 ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`Opciones de ${product.name}`}
        className={`relative flex max-h-[88dvh] w-full max-w-md flex-col rounded-t-[2rem] border border-line bg-surface transition-transform duration-300 ${
          open ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 pb-3 pt-4">
          <div className="min-w-0">
            <p className="font-promo text-base font-normal uppercase tracking-[0.08em] text-muted">
              Personaliza tu pedido
            </p>
            <h2 className="font-display text-[1.45rem] leading-tight text-ink">{product.name}</h2>
          </div>
          <button
            type="button"
            aria-label="Cerrar"
            className="press -mr-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-panel hover:text-ink"
            onClick={() => {
              setSelectedIds([]);
              onClose();
            }}
          >
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {groups.map((group) => {
            const selectedInGroup = group.options.filter((option) => selectedSet.has(option.id));
            const missing = group.required && selectedInGroup.length === 0;
            return (
              <fieldset key={group.id} className="space-y-2">
                <legend className="flex w-full items-center justify-between gap-2 text-left">
                  <span className="font-display text-base font-semibold text-ink">{group.name}</span>
                  <span
                    className={`text-[10px] font-semibold uppercase tracking-wide ${
                      missing ? 'text-[var(--color-danger)]' : 'text-muted'
                    }`}
                  >
                    {group.required ? 'Obligatorio' : 'Opcional'} ·{' '}
                    {group.multiple ? 'varias' : 'una'}
                  </span>
                </legend>
                <div className="grid gap-2">
                  {group.options.map((option) => {
                    const active = selectedSet.has(option.id);
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleOption(group.id, option.id, group.multiple)}
                        className={`press flex min-h-12 items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-colors ${
                          active
                            ? 'border-[var(--brand)] bg-[var(--brand)]/10 text-ink'
                            : 'border-line bg-canvas text-ink hover:border-[var(--brand)]/50'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`flex h-5 w-5 shrink-0 items-center justify-center border ${
                              group.multiple ? 'rounded-md' : 'rounded-full'
                            } ${
                              active
                                ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]'
                                : 'border-line bg-surface'
                            }`}
                            aria-hidden="true"
                          >
                            {active ? <Check className="h-3.5 w-3.5" /> : null}
                          </span>
                          <span className="truncate text-sm font-medium">{option.name}</span>
                        </span>
                        {toCents(option.priceDelta) > 0 ? (
                          <span className="font-mono shrink-0 text-xs font-semibold text-muted">
                            +{centsToMoney(toCents(option.priceDelta))}
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                            Incluido
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}
          {stock <= 0 ? <p className="notice notice-warning">Producto agotado.</p> : null}
          {missingRequired ? (
            <p role="alert" className="notice notice-warning">
              Completa los grupos obligatorios para continuar.
            </p>
          ) : null}
        </div>
        <footer className="border-t border-line px-5 pb-safe pt-3.5">
          <div className="mb-3 flex items-center justify-between">
            <span className="font-promo text-base font-normal uppercase tracking-[0.08em] text-muted">
              Precio unitario
            </span>
            <span className="font-mono text-xl font-semibold">{centsToMoney(totalCents)}</span>
          </div>
          <Button className="w-full" disabled={!canConfirm} onClick={confirm}>
            Agregar al pedido
          </Button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
