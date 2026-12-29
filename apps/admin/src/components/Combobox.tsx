import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { normalizeSearch } from '../lib/search';
import { Input } from './ui';

export interface ComboboxOption {
  value: string;
  label: string;
  description?: string;
  keywords?: string;
}

const MAX_RESULTS = 100;

export function Combobox({
  id,
  value,
  onChange,
  options,
  placeholder = 'Buscar y seleccionar…',
  searchPlaceholder = 'Escribe para buscar…',
  emptyMessage = 'Sin resultados',
  loading = false,
  totalMatches,
  onSearchChange,
  disabled,
  className,
  'aria-label': ariaLabel,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: ComboboxOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  loading?: boolean;
  /** Total de coincidencias en el servidor; si se envía, se muestra en el pie. */
  totalMatches?: number;
  /** Búsqueda en servidor: se invoca con retardo al cambiar el texto o abrir. */
  onSearchChange?: (query: string) => void;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}): React.JSX.Element {
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [fallback, setFallback] = useState<ComboboxOption | null>(null);
  const selected =
    options.find((option) => option.value === value) ??
    (fallback?.value === value ? fallback : undefined);

  useEffect(() => {
    if (!open || !onSearchChange) return undefined;
    const timer = window.setTimeout(() => onSearchChange(query), 250);
    return () => window.clearTimeout(timer);
  }, [onSearchChange, open, query]);

  const filtered = useMemo(() => {
    const term = normalizeSearch(query.trim());
    if (!term) return options;
    return options.filter((option) =>
      normalizeSearch(`${option.label} ${option.description ?? ''} ${option.keywords ?? ''}`).includes(term),
    );
  }, [options, query]);
  const visible = filtered.slice(0, MAX_RESULTS);
  const safeActive = Math.min(activeIndex, Math.max(0, visible.length - 1));

  useEffect(() => {
    if (!open) return;
    document.getElementById(`${listboxId}-opt-${safeActive}`)?.scrollIntoView({ block: 'nearest' });
  }, [listboxId, open, safeActive]);

  const select = (option: ComboboxOption | undefined): void => {
    if (!option) return;
    setFallback(option);
    onChange(option.value);
    setOpen(false);
  };

  return (
    <PopoverPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setQuery('');
          setActiveIndex(0);
          onSearchChange?.('');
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
          className={cn(
            'flex h-11 w-full items-center justify-between gap-2 rounded-lg border border-line bg-canvas/60 px-3 text-left text-sm text-ink transition-colors hover:border-line focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:cursor-not-allowed disabled:opacity-60 sm:h-10',
            className,
          )}
        >
          <span className={cn('truncate', selected ? 'text-ink' : 'text-muted')}>
            {selected ? selected.label : placeholder}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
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
          className="z-[80] w-[var(--radix-popover-trigger-width)] min-w-[16rem] max-w-[min(28rem,calc(100vw-2rem))] rounded-lg border border-line bg-surface p-1.5 text-sm text-ink shadow-lg"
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
                  select(visible[safeActive]);
                }
              }}
            />
          </div>
          <ul
            id={listboxId}
            role="listbox"
            className="max-h-64 overflow-y-auto overscroll-contain"
          >
            {visible.length === 0 ? (
              <li className="px-2.5 py-6 text-center text-xs text-muted">
                {loading
                  ? 'Buscando…'
                  : query.trim()
                    ? `${emptyMessage} para «${query.trim()}»`
                    : emptyMessage}
              </li>
            ) : (
              visible.map((option, index) => {
                const isActive = index === safeActive;
                const isSelected = option.value === value;
                return (
                  <li
                    key={option.value}
                    id={`${listboxId}-opt-${index}`}
                    role="option"
                    aria-selected={isSelected}
                    className={cn(
                      'flex cursor-pointer select-none items-center justify-between gap-2 rounded-md px-2.5 py-2 transition-colors',
                      isActive ? 'bg-panel text-accent' : 'text-ink',
                      isSelected && 'font-medium',
                    )}
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => select(option)}
                  >
                    <span className="min-w-0">
                      <span className="block truncate">{option.label}</span>
                      {option.description ? (
                        <span className="block truncate text-[11px] font-normal text-muted">
                          {option.description}
                        </span>
                      ) : null}
                    </span>
                    {isSelected ? (
                      <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : null}
                  </li>
                );
              })
            )}
          </ul>
          {loading && visible.length > 0 ? (
            <p className="border-t border-line px-2.5 pb-1 pt-1.5 text-[11px] text-muted">
              Buscando…
            </p>
          ) : null}
          {!loading && (totalMatches ?? filtered.length) > visible.length ? (
            <p className="border-t border-line px-2.5 pb-1 pt-1.5 text-[11px] text-muted">
              Mostrando {visible.length} de {totalMatches ?? filtered.length} · escribe para afinar
              la búsqueda.
            </p>
          ) : null}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
