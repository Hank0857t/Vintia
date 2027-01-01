import { useEffect, useState } from 'react';

type ToastTone = 'success' | 'error' | 'info';

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<(value: ToastItem[]) => void>();

function emit(): void {
  for (const listener of listeners) listener([...items]);
}

function push(message: string, tone: ToastTone): void {
  const id = nextId;
  nextId += 1;
  items = [...items, { id, message, tone }];
  emit();
  window.setTimeout(() => {
    items = items.filter((item) => item.id !== id);
    emit();
  }, 3500);
}

export const toast = {
  success: (message: string): void => push(message, 'success'),
  error: (message: string): void => push(message, 'error'),
  message: (message: string): void => push(message, 'info'),
};

export function Toaster(): React.JSX.Element {
  const [visible, setVisible] = useState<ToastItem[]>([]);

  useEffect(() => {
    const listener = (value: ToastItem[]): void => setVisible(value);
    listeners.add(listener);
    setVisible([...items]);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-3 z-[60] mx-auto flex w-full max-w-sm flex-col gap-2 px-4 pt-safe"
    >
      {visible.map((item) => (
        <div
          key={item.id}
          role="status"
          className={
            'animate-toast flex items-center gap-2.5 rounded-2xl border px-4 py-3 text-sm font-medium ' +
            (item.tone === 'success'
              ? 'toast-success'
              : item.tone === 'error'
                ? 'toast-error'
                : 'toast-info')
          }
        >
          <span
            aria-hidden="true"
            className={
              'h-2 w-2 shrink-0 rounded-full ' +
              (item.tone === 'success'
                ? 'bg-emerald-500'
                : item.tone === 'error'
                  ? 'bg-red-500'
                  : 'bg-[var(--brand)]')
            }
          />
          <span className="min-w-0 break-words">{item.message}</span>
        </div>
      ))}
    </div>
  );
}
