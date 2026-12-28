import { useEffect, useState } from 'react';
import { Button, Dialog } from './ui';
import type { ProductOptionGroupResponse, SelectedOptionResponse } from '../lib/types';

export interface AdminOptionSelection {
  optionIds: number[];
  options: SelectedOptionResponse[];
  unitPrice: string;
}

function toCents(value: string): number {
  return Math.round(Number(value) * 100);
}

export function ProductOptionsDialog({
  open,
  productName,
  optionGroups,
  basePrice,
  onClose,
  onConfirm,
}: {
  open: boolean;
  productName: string;
  optionGroups: ProductOptionGroupResponse[];
  basePrice: string;
  onClose: () => void;
  onConfirm: (selection: AdminOptionSelection) => void;
}): React.JSX.Element {
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  useEffect(() => {
    if (open) setSelectedIds([]);
  }, [open, productName]);

  const groups = optionGroups;
  const selectedSet = new Set(selectedIds);
  const chosen = groups.flatMap((group) =>
    group.options
      .filter((option) => selectedSet.has(option.id))
      .map((option) => ({ group, option })),
  );
  const totalCents =
    toCents(basePrice || '0') +
    chosen.reduce((sum, entry) => sum + toCents(entry.option.priceDelta), 0);
  const missingRequired = groups.some(
    (group) => group.required && !group.options.some((option) => selectedSet.has(option.id)),
  );

  const toggle = (groupId: number, optionId: number, multiple: boolean, required: boolean): void => {
    const group = groups.find((item) => item.id === groupId);
    if (!group) return;
    setSelectedIds((current) => {
      const groupIds = new Set(group.options.map((option) => option.id));
      const inGroup = current.filter((id) => groupIds.has(id));
      if (inGroup.includes(optionId)) {
        if (!multiple && required) return current;
        return current.filter((id) => id !== optionId);
      }
      if (!multiple) {
        return [...current.filter((id) => !groupIds.has(id)), optionId];
      }
      return [...current, optionId];
    });
  };

  const confirm = (): void => {
    if (missingRequired) return;
    const orderedIds = groups.flatMap((group) =>
      group.options.filter((option) => selectedSet.has(option.id)).map((option) => option.id),
    );
    const options: SelectedOptionResponse[] = chosen.map(({ group, option }) => ({
      optionId: option.id,
      groupName: group.name,
      optionName: option.name,
      priceDelta: option.priceDelta,
    }));
    onConfirm({
      optionIds: orderedIds,
      options,
      unitPrice: (totalCents / 100).toFixed(2),
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={`Opciones de ${productName}`}
      description="Elige las opciones y adicionales de este producto."
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="button" disabled={missingRequired} onClick={confirm}>
            Agregar · S/ {(totalCents / 100).toFixed(2)}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {groups.map((group) => {
          const selectedInGroup = group.options.filter((option) => selectedSet.has(option.id));
          const missing = group.required && selectedInGroup.length === 0;
          return (
            <fieldset key={group.id} className="space-y-2">
              <legend className="flex w-full items-center justify-between gap-2">
                <span className="text-sm font-semibold text-ink">{group.name}</span>
                <span
                  className={`text-[10px] font-semibold uppercase tracking-wide ${
                    missing ? 'text-rose-300' : 'text-muted'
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
                      onClick={() => toggle(group.id, option.id, group.multiple, group.required)}
                      className={`flex min-h-11 items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left text-sm transition-colors ${
                        active
                          ? 'border-accent bg-accent/10 text-ink'
                          : 'border-line bg-canvas/40 text-ink hover:border-accent/50'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className={`flex h-4 w-4 items-center justify-center border ${
                            group.multiple ? 'rounded' : 'rounded-full'
                          } ${active ? 'border-accent bg-accent' : 'border-line bg-surface'}`}
                          aria-hidden="true"
                        />
                        {option.name}
                      </span>
                      <span className="font-mono text-xs text-muted">
                        {Number(option.priceDelta) > 0 ? `+ S/ ${option.priceDelta}` : 'Incluido'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          );
        })}
        {missingRequired ? (
          <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            Completa los grupos obligatorios para agregar el producto.
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
