import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown } from './icons';
import { cn } from './ui';

export interface SelectOption {
  value: string;
  label: string;
}

const EMPTY_VALUE = '__vintia_all__';

export function Select({
  value,
  onChange,
  options,
  ariaLabel,
  active = false,
  className,
  id,
}: {
  value: string;
  onChange: (value: string) => void;
  options: readonly SelectOption[];
  ariaLabel: string;
  active?: boolean;
  className?: string;
  id?: string;
}): React.JSX.Element {
  const selected = options.find((option) => option.value === value) ?? options[0];
  const mapValue = (raw: string): string => (raw === '' ? EMPTY_VALUE : raw);
  return (
    <SelectPrimitive.Root
      value={mapValue(value)}
      onValueChange={(next) => onChange(next === EMPTY_VALUE ? '' : next)}
    >
      <SelectPrimitive.Trigger
        id={id}
        aria-label={ariaLabel}
        className={cn(
          'press inline-flex h-10 max-w-full min-w-0 shrink-0 items-center justify-between gap-1.5 rounded-full border bg-surface px-3.5 text-xs font-semibold outline-none transition-colors duration-200 focus:border-[var(--brand)] data-[state=open]:border-[var(--brand)]',
          active ? 'border-[var(--brand)] text-[var(--brand)]' : 'border-line text-ink',
          className,
        )}
      >
        <SelectPrimitive.Value placeholder={selected?.label ?? ''} className="min-w-0 truncate">
          <span className="block truncate">{selected?.label ?? ''}</span>
        </SelectPrimitive.Value>
        <SelectPrimitive.Icon asChild>
          <ChevronDown
            className={cn(
              'h-3.5 w-3.5 shrink-0 transition-colors',
              active ? 'text-[var(--brand)]' : 'text-muted',
            )}
          />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="animate-fade z-[100] max-h-[min(20rem,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] max-w-[min(20rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-line bg-surface p-1.5 shadow-xl"
        >
          <SelectPrimitive.Viewport>
            {options.map((option) => {
              const optionValue = mapValue(option.value);
              return (
                <SelectPrimitive.Item
                  key={optionValue}
                  value={optionValue}
                  className="relative flex min-h-[2.75rem] cursor-pointer select-none items-center rounded-xl px-3 py-2 pr-8 text-sm text-ink outline-none transition-colors data-[highlighted]:bg-panel data-[state=checked]:font-semibold data-[state=checked]:text-[var(--brand)]"
                >
                  <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                  <SelectPrimitive.ItemIndicator className="absolute right-2.5 inline-flex">
                    <Check className="h-4 w-4 text-[var(--brand)]" />
                  </SelectPrimitive.ItemIndicator>
                </SelectPrimitive.Item>
              );
            })}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
