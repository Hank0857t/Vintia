import * as PopoverPrimitive from '@radix-ui/react-popover';
import { CalendarDays } from 'lucide-react';
import { useState } from 'react';
import { DayPicker } from 'react-day-picker';
import { es } from 'react-day-picker/locale';
import { cn } from '../lib/cn';

function parseDateOnly(value: string | undefined): Date | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return undefined;
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function toDateOnly(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatDisplay(date: Date): string {
  return new Intl.DateTimeFormat('es-PE', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
    .format(date)
    .replace('.', '');
}

const triggerClass =
  'flex h-11 w-full items-center justify-between gap-2 rounded-[10px] border border-line bg-panel/45 px-3 text-left text-sm text-ink transition-colors hover:border-slate-500/50 focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:h-10';

export function DateRangePicker({
  from,
  to,
  onChange,
  className,
}: {
  from: string;
  to: string;
  onChange: (next: { from: string; to: string }) => void;
  className?: string;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState<{ from?: Date; to?: Date }>({ from: undefined, to: undefined });
  const fromDate = parseDateOnly(from);
  const toDate = parseDateOnly(to);
  const label = `${fromDate ? formatDisplay(fromDate) : 'Desde'} — ${
    toDate ? formatDisplay(toDate) : 'Hasta'
  }`;

  const handleOpenChange = (next: boolean): void => {
    if (next) setRange({ from: fromDate, to: toDate });
    setOpen(next);
  };

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          aria-label={`Rango de fechas: ${label}`}
          className={cn(
            'flex h-11 w-full items-center justify-between gap-2.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink transition-colors hover:border-accent/40 focus:border-accent focus:outline-none sm:h-9 sm:w-auto',
            className,
          )}
        >
          <CalendarDays className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
          <span className="whitespace-nowrap">{label}</span>
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="end"
          sideOffset={6}
          className="z-[80] rounded-2xl border border-line bg-surface p-3 text-ink shadow-2xl"
        >
          <DayPicker
            mode="range"
            locale={es}
            selected={range.from || range.to ? { from: range.from, to: range.to } : undefined}
            defaultMonth={range.from ?? fromDate ?? new Date()}
            numberOfMonths={1}
            showOutsideDays
            fixedWeeks
            onSelect={(next) => {
              const nextRange = { from: next?.from, to: next?.to };
              setRange(nextRange);
              if (next?.from && next?.to) {
                onChange({ from: toDateOnly(next.from), to: toDateOnly(next.to) });
                setOpen(false);
              }
            }}
          />
          <p className="mt-2 border-t border-line pt-2 text-[11px] text-muted">
            Selecciona la fecha de inicio y la fecha final.
          </p>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export function DatePicker({
  id,
  value,
  onChange,
  min,
  max,
  disabled,
  className,
  'aria-label': ariaLabel,
  placeholder = 'Selecciona fecha',
}: {
  id?: string;
  value: string;
  onChange: (event: { target: { value: string } }) => void;
  min?: string;
  max?: string;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
  placeholder?: string;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const selected = parseDateOnly(value);
  const minDate = parseDateOnly(min);
  const maxDate = parseDateOnly(max);
  const isDisabledDate = (day: Date): boolean => {
    if (minDate && day.getTime() < minDate.getTime()) return true;
    if (maxDate && day.getTime() > maxDate.getTime()) return true;
    return false;
  };
  const today = new Date();
  const todayAllowed = !isDisabledDate(new Date(today.getFullYear(), today.getMonth(), today.getDate()));

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <button
          id={id}
          type="button"
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn(triggerClass, className)}
        >
          <span className={cn('truncate', selected ? 'text-ink' : 'text-muted')}>
            {selected ? formatDisplay(selected) : placeholder}
          </span>
          <CalendarDays className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={6}
          className="z-[80] rounded-2xl border border-line bg-surface p-3 text-ink shadow-xl"
        >
          <DayPicker
            mode="single"
            locale={es}
            selected={selected}
            defaultMonth={selected ?? today}
            disabled={isDisabledDate}
            showOutsideDays
            fixedWeeks
            onSelect={(date) => {
              if (date) {
                onChange({ target: { value: toDateOnly(date) } });
                setOpen(false);
              }
            }}
          />
          <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
            <button
              type="button"
              className="rounded-md px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-panel hover:text-ink"
              onClick={() => {
                onChange({ target: { value: '' } });
                setOpen(false);
              }}
            >
              Limpiar
            </button>
            <button
              type="button"
              disabled={!todayAllowed}
              className="rounded-md px-2 py-1 text-xs font-medium text-accent transition-colors hover:bg-panel disabled:opacity-40"
              onClick={() => {
                onChange({ target: { value: toDateOnly(today) } });
                setOpen(false);
              }}
            >
              Hoy
            </button>
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
