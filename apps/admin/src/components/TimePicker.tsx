import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Check, Clock3 } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../lib/cn';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function parseTime(value: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

function to24(hour12: number, minute: number, period: 'AM' | 'PM'): string {
  let hour = hour12 % 12;
  if (period === 'PM') hour += 12;
  return `${pad(hour)}:${pad(minute)}`;
}

function formatDisplay(value: string): string {
  const parsed = parseTime(value);
  if (!parsed) return '--:--';
  const period = parsed.hour >= 12 ? 'p. m.' : 'a. m.';
  const hour12 = parsed.hour % 12 || 12;
  return `${pad(hour12)}:${pad(parsed.minute)} ${period}`;
}

const triggerClass =
  'flex h-11 w-full items-center justify-between gap-2 rounded-[10px] border border-line bg-panel/45 px-3 text-left text-sm text-ink transition-colors hover:border-slate-500/50 focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:h-10';

/**
 * Selector de hora con el mismo patrón visual que `DatePicker` (Popover Radix + columnas
 * de hora/minuto/periodo), evitando el selector nativo del navegador.
 */
export function TimePicker({
  id,
  value,
  onChange,
  disabled,
  className,
  'aria-label': ariaLabel,
}: {
  id?: string;
  value: string;
  onChange: (event: { target: { value: string } }) => void;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const parsed = parseTime(value) ?? { hour: 0, minute: 0 };
  const period: 'AM' | 'PM' = parsed.hour >= 12 ? 'PM' : 'AM';
  const hour12 = parsed.hour % 12 || 12;
  const currentMinute = parsed.minute;
  const minuteOptions = Array.from(
    new Set([
      ...Array.from({ length: 12 }, (_, index) => index * 5),
      currentMinute,
    ]),
  ).sort((a, b) => a - b);

  const update = (nextHour12: number, nextMinute: number, nextPeriod: 'AM' | 'PM'): void => {
    onChange({ target: { value: to24(nextHour12, nextMinute, nextPeriod) } });
  };

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <button
          id={id}
          type="button"
          aria-label={ariaLabel ?? `Hora: ${formatDisplay(value)}`}
          disabled={disabled}
          className={cn(triggerClass, className)}
        >
          <span className={parseTime(value) ? 'text-ink' : 'text-muted'}>
            {formatDisplay(value)}
          </span>
          <Clock3 className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={6}
          className="z-[80] rounded-2xl border border-line bg-surface p-3 text-ink shadow-2xl"
        >
          <div className="flex gap-3">
            <div>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">
                Hora
              </p>
              <div
                role="group"
                aria-label="Hora en formato de 12 horas"
                className="grid grid-cols-3 gap-1"
              >
                {Array.from({ length: 12 }, (_, index) => index + 1).map((hour) => {
                  const active = hour === hour12;
                  return (
                    <button
                      key={hour}
                      type="button"
                      aria-pressed={active}
                      onClick={() => update(hour, currentMinute, period)}
                      className={cn(
                        'flex h-8 w-9 items-center justify-center rounded-lg text-xs font-medium transition-colors',
                        active
                          ? 'bg-accent text-accent-ink'
                          : 'text-ink hover:bg-panel',
                      )}
                    >
                      {pad(hour)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">
                Minuto
              </p>
              <div
                role="group"
                aria-label="Minutos"
                className="scrollbar-thin grid max-h-40 grid-cols-2 gap-1 overflow-y-auto pr-0.5"
              >
                {minuteOptions.map((minute) => {
                  const active = minute === currentMinute;
                  return (
                    <button
                      key={minute}
                      type="button"
                      aria-pressed={active}
                      onClick={() => update(hour12, minute, period)}
                      className={cn(
                        'flex h-8 w-10 items-center justify-center rounded-lg text-xs font-medium transition-colors',
                        active
                          ? 'bg-accent text-accent-ink'
                          : 'text-ink hover:bg-panel',
                      )}
                    >
                      {pad(minute)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">
                Periodo
              </p>
              <div role="group" aria-label="Periodo" className="flex flex-col gap-1">
                {(['AM', 'PM'] as const).map((option) => {
                  const active = option === period;
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={active}
                      onClick={() => update(hour12, currentMinute, option)}
                      className={cn(
                        'flex h-8 items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-colors',
                        active
                          ? 'bg-accent text-accent-ink'
                          : 'text-ink hover:bg-panel',
                      )}
                    >
                      {option === 'AM' ? 'a. m.' : 'p. m.'}
                      {active ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <div className="mt-2.5 flex items-center justify-between border-t border-line pt-2.5">
            <span className="font-mono text-[11px] text-muted">
              {formatDisplay(value)} · {value}
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md px-2 py-1 text-[11px] font-semibold text-accent transition-colors hover:bg-panel"
            >
              Listo
            </button>
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
