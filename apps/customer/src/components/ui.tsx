import { Loader2 } from './icons';
import { useEffect, useState, type ComponentPropsWithRef, type ReactNode } from 'react';
import { formatQtyExact, parseQty, roundQty } from '../lib/quantity';

export function cn(...inputs: Array<string | false | null | undefined>): string {
  return inputs.filter(Boolean).join(' ');
}

export function Button({
  variant = 'primary',
  loading = false,
  disabled,
  className,
  children,
  ...props
}: ComponentPropsWithRef<'button'> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  loading?: boolean;
}): React.JSX.Element {
  const variants: Record<string, string> = {
    primary:
      'bg-[var(--brand)] text-[var(--brand-ink)] border border-transparent hover:bg-[var(--brand-hover)]',
    secondary: 'bg-surface text-ink border border-line hover:bg-panel',
    ghost: 'bg-transparent text-muted hover:text-ink hover:bg-panel/60 border border-transparent',
    danger: 'btn-danger',
  };
  return (
    <button
      className={cn(
        'press inline-flex h-11 items-center justify-center gap-2 rounded-2xl px-4 text-sm font-semibold tracking-[0.01em] transition-[filter,background-color,color,opacity] duration-200 ease-[var(--ease-out)] disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100',
        variants[variant],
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

export function Card({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}): React.JSX.Element {
  return <section className={cn('card-warm rounded-[1.6rem] p-4', className)}>{children}</section>;
}

export function BrandMark({
  name,
  logoUrl,
  size = 'md',
  className,
}: {
  name: string;
  logoUrl: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}): React.JSX.Element {
  const sizes: Record<string, string> = {
    sm: 'h-9 w-9 rounded-xl text-sm',
    md: 'h-11 w-11 rounded-2xl text-lg',
    lg: 'h-16 w-16 rounded-[1.35rem] text-2xl',
  };
  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt=""
        className={cn(
          'shrink-0 border border-line bg-white object-cover',
          sizes[size],
          className,
        )}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex shrink-0 items-center justify-center bg-[var(--brand)] font-display font-semibold text-[var(--brand-ink)]',
        sizes[size],
        className,
      )}
    >
      {(name.trim().slice(0, 1) || 'L').toUpperCase()}
    </span>
  );
}

const controlClass =
  'w-full rounded-2xl border border-line bg-surface px-3.5 py-3 text-base text-ink placeholder:text-muted/70 transition-colors duration-200 focus:border-[var(--brand)] focus:outline-none disabled:opacity-60';

export function Input({ className, ...props }: ComponentPropsWithRef<'input'>): React.JSX.Element {
  return <input className={cn(controlClass, className)} {...props} />;
}

/** Campo de cantidad decimal (hasta 3 decimales) con borrador local. */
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
    <input
      {...props}
      type="text"
      inputMode="decimal"
      value={text}
      className={cn(
        'text-ink placeholder:text-muted/70 focus:outline-none disabled:opacity-60',
        className,
      )}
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
  return (
    <textarea
      className={cn(controlClass, 'min-h-16 resize-y py-2.5 text-sm leading-relaxed', className)}
      {...props}
    />
  );
}

export function Badge({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: 'neutral' | 'accent' | 'success' | 'danger' | 'info';
  children: ReactNode;
  className?: string;
}): React.JSX.Element {
  const tones: Record<string, string> = {
    neutral: 'bg-panel/70 text-muted border-line',
    accent: 'brand-badge',
    success: 'tone-success',
    danger: 'tone-danger',
    info: 'tone-info',
  };
  return (
    <span
      className={cn(
        'font-promo inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-[13px] font-normal uppercase tracking-[0.06em]',
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function LoadingBlock({ label = 'Cargando…' }: { label?: string }): React.JSX.Element {
  return (
    <div
      role="status"
      aria-busy="true"
      className="flex items-center justify-center gap-2 py-10 text-sm text-muted"
    >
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
      className="notice notice-danger flex flex-wrap items-center justify-between gap-3 rounded-2xl"
    >
      <span>{message}</span>
      {onRetry ? (
        <Button variant="secondary" className="h-9 px-3 text-xs" onClick={onRetry}>
          Reintentar
        </Button>
      ) : null}
    </div>
  );
}

export function toCents(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

export function centsToMoney(cents: number): string {
  return `S/ ${(cents / 100).toFixed(2)}`;
}
