import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn';

/** Sección desplegable nativa (details/summary) para divulgación progresiva. */
export function CollapsibleSection({
  title,
  description,
  defaultOpen = false,
  badge,
  className,
  dataTour,
  children,
}: {
  title: string;
  description?: string;
  defaultOpen?: boolean;
  badge?: ReactNode;
  className?: string;
  dataTour?: string;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <details
      open={defaultOpen}
      data-tour={dataTour}
      className={cn('group rounded-2xl border border-line bg-surface', className)}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-ink [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block">{title}</span>
          {description ? (
            <span className="mt-0.5 block text-xs font-normal text-muted">{description}</span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {badge}
          <ChevronDown
            className="h-4 w-4 text-muted transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </span>
      </summary>
      <div className="border-t border-line px-4 py-3">{children}</div>
    </details>
  );
}

/** Menú desplegable compacto para acciones secundarias. */
export function MoreMenu({
  label = 'Más acciones',
  align = 'right',
  children,
  className,
}: {
  label?: string;
  align?: 'left' | 'right';
  children: ReactNode;
  className?: string;
}): React.JSX.Element {
  return (
    <details className={cn('relative inline-block', className)}>
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-[10px] border border-line bg-panel/70 px-3 text-xs font-medium text-ink transition-colors hover:bg-panel sm:h-8 sm:min-h-0 sm:px-2.5 [&::-webkit-details-marker]:hidden">
        {label}
        <ChevronDown className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
      </summary>
      <div
        className={cn(
          'absolute z-40 mt-1 min-w-[12rem] max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-surface p-1 shadow-xl',
          align === 'left' ? 'left-0' : 'right-0',
        )}
        onClick={(event) => {
          const details = event.currentTarget.parentElement;
          if (details instanceof HTMLDetailsElement) details.open = false;
        }}
      >
        {children}
      </div>
    </details>
  );
}

export function MenuItem({
  children,
  onClick,
  danger = false,
  disabled = false,
}: {
  children: ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}): React.JSX.Element {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        danger
          ? 'text-red-300 hover:bg-red-500/10'
          : 'text-ink hover:bg-panel',
      )}
    >
      {children}
    </button>
  );
}
