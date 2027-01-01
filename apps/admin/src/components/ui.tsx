import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown, Loader2, X } from 'lucide-react';
import {
  Children,
  isValidElement,
  useEffect,
  useState,
  type ComponentPropsWithRef,
  type ReactNode,
} from 'react';
import { cn } from '../lib/cn';
import { formatQtyExact, parseQty, roundQty } from '../lib/format';
import { RouteHelpButton } from './RouteHelpButton';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md';

const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-ink hover:bg-accent-hover border border-transparent shadow-sm',
  secondary: 'bg-panel/70 text-ink border border-line hover:bg-panel hover:border-slate-500/40',
  ghost: 'bg-transparent text-muted hover:text-ink hover:bg-panel/80 border border-transparent',
  danger: 'bg-red-500/10 text-red-300 border border-red-500/30 hover:bg-red-500/20',
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: 'h-9 px-3 text-xs sm:h-8 sm:px-2.5',
  md: 'h-11 px-4 text-sm sm:h-10 sm:px-3.5',
};

export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  className,
  children,
  ...props
}: ButtonProps): React.JSX.Element {
  return (
    <button
      className={cn(
        'inline-flex touch-manipulation select-none items-center justify-center gap-2 rounded-[10px] font-medium transition-colors active:brightness-95 disabled:cursor-not-allowed disabled:opacity-50',
        buttonVariants[variant],
        buttonSizes[size],
        className,
      )}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

const controlClass =
  'min-h-11 w-full rounded-[10px] border border-line bg-panel/45 px-3 py-2 text-sm text-ink placeholder:text-slate-500 transition-colors hover:border-slate-500/50 focus:border-accent focus:outline-none disabled:opacity-60 sm:min-h-0';

export function Input({ className, ...props }: ComponentPropsWithRef<'input'>): React.JSX.Element {
  return <input className={cn(controlClass, className)} {...props} />;
}

/** Campo de cantidad decimal (hasta 3 decimales) con borrador local para escribir comodo. */
export function QuantityInput({
  value,
  onChange,
  min = 0.001,
  max,
  className,
  onBlur,
  ...props
}: Omit<ComponentPropsWithRef<'input'>, 'value' | 'onChange' | 'type'> & {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
}): React.JSX.Element {
  const [text, setText] = useState(formatQtyExact(value));
  useEffect(() => {
    setText(formatQtyExact(value));
  }, [value]);
  return (
    <Input
      {...props}
      type="text"
      inputMode="decimal"
      value={text}
      className={className}
      onChange={(event) => {
        const raw = event.target.value;
        setText(raw);
        const parsed = parseQty(raw);
        if (parsed !== null && parsed >= min && (max === undefined || parsed <= max)) {
          onChange(parsed);
        }
      }}
      onBlur={(event) => {
        const parsed = parseQty(event.target.value);
        if (parsed === null) {
          setText(formatQtyExact(value));
        } else {
          const clamped = roundQty(Math.min(max ?? parsed, Math.max(min, parsed)));
          if (clamped !== value) onChange(clamped);
          setText(formatQtyExact(clamped));
        }
        onBlur?.(event);
      }}
    />
  );
}

export function Textarea({
  className,
  ...props
}: ComponentPropsWithRef<'textarea'>): React.JSX.Element {
  return <textarea className={cn(controlClass, 'min-h-20 resize-y', className)} {...props} />;
}

const EMPTY_OPTION = '__vintia_empty__';

interface SelectOption {
  value: string;
  label: string;
  disabled: boolean;
}

function textFromChildren(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) => {
      if (typeof child === 'string' || typeof child === 'number') return String(child);
      if (isValidElement<{ children?: ReactNode }>(child)) {
        return textFromChildren(child.props.children);
      }
      return '';
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractSelectOptions(children: ReactNode): SelectOption[] {
  const options: SelectOption[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement<{ value?: string | number; disabled?: boolean; children?: ReactNode }>(child)) {
      return;
    }
    if (child.type !== 'option') return;
    const label = textFromChildren(child.props.children);
    const rawValue = child.props.value ?? label;
    const value = String(rawValue ?? '');
    options.push({
      value: value === '' ? EMPTY_OPTION : value,
      label: label || value,
      disabled: Boolean(child.props.disabled),
    });
  });
  return options;
}

type SelectProps = Omit<
  ComponentPropsWithRef<'select'>,
  'children' | 'value' | 'defaultValue' | 'onChange' | 'multiple'
> & {
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (event: { target: { value: string; name?: string } }) => void;
  children?: ReactNode;
};

export function Select({
  className,
  children,
  value,
  defaultValue,
  onChange,
  disabled,
  id,
  name,
  'aria-label': ariaLabel,
}: SelectProps): React.JSX.Element {
  const options = extractSelectOptions(children);
  const mappedValue =
    value === undefined ? undefined : String(value) === '' ? EMPTY_OPTION : String(value);
  const mappedDefault =
    defaultValue === undefined
      ? undefined
      : String(defaultValue) === ''
        ? EMPTY_OPTION
        : String(defaultValue);
  const selectedLabel =
    options.find((option) => option.value === mappedValue)?.label ?? '';
  const placeholderOption = options.find((option) => option.value === EMPTY_OPTION);

  return (
    <SelectPrimitive.Root
      value={mappedValue}
      defaultValue={mappedDefault}
      disabled={disabled}
      name={name}
      onValueChange={(next) => {
        const nextValue = next === EMPTY_OPTION ? '' : next;
        onChange?.({ target: { value: nextValue, name } });
      }}
    >
      <SelectPrimitive.Trigger
        id={id}
        aria-label={ariaLabel}
        className={cn(
          controlClass,
          'flex items-center justify-between gap-2 text-left outline-none focus:border-accent data-[placeholder]:text-muted',
          className,
        )}
      >
        <SelectPrimitive.Value placeholder={selectedLabel || placeholderOption?.label || 'Selecciona…'} />
        <SelectPrimitive.Icon asChild>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={6}
          className="z-[80] max-h-72 min-w-[var(--radix-select-trigger-width)] max-w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-lg border border-line bg-surface text-sm text-ink shadow-lg"
        >
          <SelectPrimitive.Viewport className="p-1">
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                className="relative flex cursor-pointer select-none items-center overflow-hidden rounded-md px-2.5 py-2 pr-8 outline-none transition-colors data-[highlighted]:bg-panel data-[state=checked]:font-medium data-[state=checked]:text-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-45"
              >
                <SelectPrimitive.ItemText className="min-w-0 flex-1 truncate">
                  {option.label}
                </SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="absolute right-2 inline-flex">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

export function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  error?: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}): React.JSX.Element {
  return (
    <div className={cn('space-y-1.5', className)}>
      <label
        htmlFor={htmlFor}
        className="font-promo block text-xs font-normal uppercase tracking-[0.08em] text-muted"
      >
        {label}
      </label>
      {children}
      {hint ? <p className="text-xs text-slate-500">{hint}</p> : null}
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function Card({
  className,
  children,
  ...props
}: ComponentPropsWithRef<'section'>): React.JSX.Element {
  return (
    <section
      className={cn('rounded-2xl border border-line bg-surface p-4 sm:p-5', className)}
      {...props}
    >
      {children}
    </section>
  );
}

type BadgeTone = 'neutral' | 'accent' | 'success' | 'danger' | 'info';

const badgeTones: Record<BadgeTone, string> = {
  neutral: 'bg-panel text-muted border-line',
  accent: 'bg-accent/15 text-accent border-accent/35',
  success: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  danger: 'bg-red-500/15 text-red-300 border-red-500/30',
  info: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
};

export function Badge({
  tone = 'neutral',
  children,
}: {
  tone?: BadgeTone;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <span
      className={cn(
        'inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium',
        badgeTones[tone],
      )}
    >
      {children}
    </span>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}): React.JSX.Element {
  return (
    <header data-tour="page-header" className="mb-5 flex flex-wrap items-start justify-between gap-x-2 gap-y-3">
      <div className="flex min-w-0 flex-1 items-start justify-between gap-3 sm:contents">
        <div className="min-w-0">
          <h1 className="font-display text-[1.5rem] font-semibold leading-tight tracking-tight text-ink sm:text-[1.8rem]">
            {title}
          </h1>
          {subtitle ? (
            <p className="mt-1 max-w-2xl text-sm leading-snug text-muted sm:text-[13px]">
              {subtitle}
            </p>
          ) : null}
        </div>
        <div className="shrink-0 sm:hidden">
          <RouteHelpButton fallbackTitle={title} />
        </div>
      </div>
      <div className="contents sm:flex sm:items-center sm:gap-2">
        {actions ? (
          <div
            data-tour="page-actions"
            className="flex w-full flex-wrap items-center gap-2 sm:w-auto"
          >
            {actions}
          </div>
        ) : null}
        <div className="hidden sm:block">
          <RouteHelpButton fallbackTitle={title} />
        </div>
      </div>
    </header>
  );
}

export function LoadingBlock({ label = 'Cargando…' }: { label?: string }): React.JSX.Element {
  return (
    <div role="status" aria-busy="true" className="flex items-center gap-2 py-10 text-sm text-muted">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      {label}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}): React.JSX.Element {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200"
    >
      <span>{message}</span>
      {onRetry ? (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Reintentar
        </Button>
      ) : null}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}): React.JSX.Element {
  return (
    <div className="rounded-xl border border-dashed border-line px-4 py-10 text-center">
      <p className="text-sm font-medium text-ink">{title}</p>
      {description ? <p className="mx-auto mt-1 max-w-md text-sm text-muted">{description}</p> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  wide = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}): React.JSX.Element {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dialog-overlay fixed inset-0 z-40 bg-black/60" />
        <DialogPrimitive.Content
          className={cn(
            'dialog-content fixed left-1/2 top-1/2 z-50 max-h-[90dvh] w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface p-4 scrollbar-thin sm:w-[calc(100vw-2rem)] sm:p-6',
            wide ? 'max-w-3xl' : 'max-w-lg',
          )}
        >
          <div className="mb-5 flex items-start justify-between gap-4">
            <div className="min-w-0">
              <DialogPrimitive.Title className="font-display text-xl font-semibold tracking-tight text-ink">
                {title}
              </DialogPrimitive.Title>
              {description ? (
                <DialogPrimitive.Description className="mt-1 text-sm leading-relaxed text-muted">
                  {description}
                </DialogPrimitive.Description>
              ) : null}
            </div>
            <DialogPrimitive.Close
              aria-label="Cerrar"
              className="-mr-1.5 -mt-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-panel hover:text-ink"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </DialogPrimitive.Close>
          </div>
          {children}
          {footer ? (
            <div className="mt-5 flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:flex-wrap sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
              {footer}
            </div>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export const tableClass = 'w-full border-collapse text-left text-sm';
export const thClass = 'font-promo whitespace-nowrap border-b border-line px-3 py-2 text-xs font-normal uppercase tracking-[0.08em] text-muted';
export const tdClass = 'border-b border-line/60 px-3 py-2 align-top text-ink';
