import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { normalizeSearch } from '../lib/search';
import { Input } from './ui';

export interface MultiComboboxOption {
  value: string;
  label: string;
  description?: string;
  keywords?: string;
}

const MAX_RESULTS = 100;

/** Selector múltiple con búsqueda, chips de resumen y selección sin cerrar el panel. */
export function MultiCombobox({
  id,
  values,
  onChange,
  options,
  placeholder = 'Buscar y seleccionar…',
  searchPlaceholder = 'Buscar…',
  emptyMessage = 'Sin resultados',
  disabled,
  className,
  'aria-label': ariaLabel,
}: {
  id?: string;
  values: string[];
  onChange: (values: string[]) => void;
  options: MultiComboboxOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}): React.JSX.Element {
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const selected = useMemo(
    () => options.filter((option) => values.includes(option.value)),
    [options, values],
  );
  const filtered = useMemo(() => {
    const term = normalizeSearch(query.trim());
    if (!term) return options;
    return options.filter((option) =>
      normalizeSearch(
        `${option.label} ${option.description ?? ''} ${option.keywords ?? ''}`,
      ).includes(term),
    );
  }, [options, query]);
  const visible = filtered.slice(0, MAX_RESULTS);
  const safeActive = Math.min(activeIndex, Math.max(0, visible.length - 1));
  const summary =
    selected.length === 0
      ? placeholder
      : selected.length <= 2
        ? selected.map((option) => option.label).join(', ')
        : `${selected.length} seleccionados`;

  const toggle = (value: string): void => {
    onChange(
      values.includes(value)
        ? values.filter((item) => item !== value)
        : [...values, value],
    );
  };

  return (
    <PopoverPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setQuery('');
          setActiveIndex(0);
        }
      }}
    >
      <PopoverPrimitive.Trigger asChild>
        <button
          id={id}
          type="button"
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-haspopup="listbox"
          disabled={disabled}
          title={selected.length > 0 ? selected.map((option) => option.label).join(', ') : undefined}
          className={cn(
            'flex h-11 w-full items-center justify-between gap-2 rounded-[10px] border border-line bg-panel/45 px-3 text-left text-sm text-ink transition-colors hover:border-slate-500/50 focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:cursor-not-allowed disabled:opacity-60 sm:h-10',
            className,
          )}
        >
          <span className={cn('truncate', selected.length > 0 ? 'text-ink' : 'text-muted')}>
            {summary}
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            {selected.length > 1 ? (
              <span className="min-w-5 rounded-full bg-accent/15 px-1.5 text-center text-[10px] font-semibold leading-5 text-accent">
                {selected.length}
              </span>
            ) : null}
            <ChevronDown className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
          </span>
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={6}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            inputRef.current?.focus();
          }}
          className="z-[80] w-[var(--radix-popover-trigger-width)] min-w-[17rem] max-w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-1.5 text-sm text-ink shadow-xl"
        >
          <div className="relative mb-1.5">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <Input
              ref={inputRef}
              role="combobox"
              aria-expanded="true"
              aria-controls={listboxId}
              aria-activedescendant={
                visible.length > 0 ? `${listboxId}-opt-${safeActive}` : undefined
              }
              aria-label={searchPlaceholder}
              placeholder={searchPlaceholder}
              autoComplete="off"
              value={query}
              className="h-9 pl-8 text-sm"
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  setActiveIndex(Math.min(visible.length - 1, safeActive + 1));
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  setActiveIndex(Math.max(0, safeActive - 1));
                } else if (event.key === 'Enter') {
                  event.preventDefault();
                  const option = visible[safeActive];
                  if (option) toggle(option.value);
                } else if (event.key === 'Escape') {
                  setOpen(false);
                }
              }}
            />
          </div>
          <ul
            id={listboxId}
            role="listbox"
            aria-multiselectable="true"
            className="max-h-64 overflow-y-auto overscroll-contain"
          >
            {visible.length === 0 ? (
              <li className="px-2.5 py-6 text-center text-xs text-muted">
                {query.trim() ? `${emptyMessage} para «${query.trim()}»` : emptyMessage}
              </li>
            ) : (
              visible.map((option, index) => {
                const isActive = index === safeActive;
                const isSelected = values.includes(option.value);
                return (
                  <li
                    key={option.value}
                    id={`${listboxId}-opt-${index}`}
                    role="option"
                    aria-selected={isSelected}
                    className={cn(
                      'flex cursor-pointer select-none items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors',
                      isActive ? 'bg-panel' : 'hover:bg-panel/60',
                    )}
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => toggle(option.value)}
                  >
                    <span
                      className={cn(
                        'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
                        isSelected
                          ? 'border-accent bg-accent text-accent-ink'
                          : 'border-line bg-canvas',
                      )}
                      aria-hidden="true"
                    >
                      {isSelected ? <Check className="h-3 w-3" /> : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          'block truncate',
                          isSelected ? 'font-medium text-ink' : 'text-ink',
                        )}
                      >
                        {option.label}
                      </span>
                      {option.description ? (
                        <span className="block truncate text-[11px] text-muted">
                          {option.description}
                        </span>
                      ) : null}
                    </span>
                  </li>
                );
              })
            )}
          </ul>
          <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-line px-1.5 pb-0.5 pt-2">
            <span className="text-[11px] text-muted">
              {selected.length === 0
                ? 'Ninguno seleccionado'
                : `${selected.length} seleccionado${selected.length === 1 ? '' : 's'}`}
            </span>
            <div className="flex items-center gap-1">
              {selected.length > 0 ? (
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="rounded-md px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-panel hover:text-ink"
                >
                  Limpiar
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-md px-2 py-1 text-[11px] font-semibold text-accent transition-colors hover:bg-panel"
              >
                Listo
              </button>
            </div>
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
