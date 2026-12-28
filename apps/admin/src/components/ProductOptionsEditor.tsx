import { Plus, Trash2 } from 'lucide-react';
import { Button, Input } from './ui';

export interface OptionDraft {
  name: string;
  priceDelta: string;
}

export interface OptionGroupDraft {
  name: string;
  required: boolean;
  multiple: boolean;
  options: OptionDraft[];
}

export function ProductOptionsEditor({
  value,
  onChange,
}: {
  value: OptionGroupDraft[];
  onChange: (next: OptionGroupDraft[]) => void;
}): React.JSX.Element {
  const updateGroup = (index: number, patch: Partial<OptionGroupDraft>): void => {
    onChange(value.map((group, i) => (i === index ? { ...group, ...patch } : group)));
  };

  const updateOption = (
    groupIndex: number,
    optionIndex: number,
    patch: Partial<OptionDraft>,
  ): void => {
    onChange(
      value.map((group, i) =>
        i === groupIndex
          ? {
              ...group,
              options: group.options.map((option, j) =>
                j === optionIndex ? { ...option, ...patch } : option,
              ),
            }
          : group,
      ),
    );
  };

  return (
    <div className="space-y-2.5 rounded-xl border border-line bg-canvas/40 p-3 sm:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-ink">Opciones y adicionales</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
            Agrupa variantes como salsas o extras. El precio adicional se suma al precio del
            producto si el cliente elige la opcion.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() =>
            onChange([
              ...value,
              {
                name: '',
                required: false,
                multiple: true,
                options: [{ name: '', priceDelta: '0' }],
              },
            ])
          }
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Agregar grupo
        </Button>
      </div>

      {value.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-3 py-3 text-xs text-muted">
          Sin opciones. El producto se agrega directo con su precio base.
        </p>
      ) : null}

      {value.map((group, groupIndex) => (
        <div key={groupIndex} className="space-y-2 rounded-xl border border-line bg-surface p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label={`Nombre del grupo ${groupIndex + 1}`}
              placeholder="Ej. Salsas"
              value={group.name}
              maxLength={60}
              onChange={(event) => updateGroup(groupIndex, { name: event.target.value })}
              className="min-w-[10rem] flex-1"
            />
            <label className="flex items-center gap-1.5 text-xs text-muted">
              <input
                type="checkbox"
                className="accent-[var(--color-accent)]"
                checked={group.required}
                onChange={(event) => updateGroup(groupIndex, { required: event.target.checked })}
              />
              Obligatorio
            </label>
            <label className="flex items-center gap-1.5 text-xs text-muted">
              <input
                type="checkbox"
                className="accent-[var(--color-accent)]"
                checked={group.multiple}
                onChange={(event) => updateGroup(groupIndex, { multiple: event.target.checked })}
              />
              Varias opciones
            </label>
            <button
              type="button"
              aria-label={`Quitar grupo ${group.name || groupIndex + 1}`}
              onClick={() => onChange(value.filter((_, i) => i !== groupIndex))}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-rose-500/10 hover:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="space-y-1.5">
            {group.options.map((option, optionIndex) => (
              <div key={optionIndex} className="flex items-center gap-2">
                <Input
                  aria-label={`Nombre de la opcion ${optionIndex + 1}`}
                  placeholder="Ej. BBQ"
                  value={option.name}
                  maxLength={60}
                  onChange={(event) =>
                    updateOption(groupIndex, optionIndex, { name: event.target.value })
                  }
                  className="min-w-0 flex-1"
                />
                <div className="relative w-28 shrink-0">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted">
                    +S/
                  </span>
                  <Input
                    aria-label={`Precio adicional de ${option.name || `opcion ${optionIndex + 1}`}`}
                    type="number"
                    step="0.01"
                    min="0"
                    value={option.priceDelta}
                    onChange={(event) =>
                      updateOption(groupIndex, optionIndex, { priceDelta: event.target.value })
                    }
                    className="pl-9"
                  />
                </div>
                <button
                  type="button"
                  aria-label={`Quitar opcion ${option.name || optionIndex + 1}`}
                  disabled={group.options.length <= 1}
                  onClick={() =>
                    updateGroup(groupIndex, {
                      options: group.options.filter((_, j) => j !== optionIndex),
                    })
                  }
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-30"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              updateGroup(groupIndex, {
                options: [...group.options, { name: '', priceDelta: '0' }],
              })
            }
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Agregar opcion
          </Button>
        </div>
      ))}
    </div>
  );
}
