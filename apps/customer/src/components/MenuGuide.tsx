import { useEffect, useState } from 'react';
import { ChevronRight, Sparkles, X } from './icons';

interface GuideStep {
  target: string;
  title: string;
  body: string;
}

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const GUIDE_STEPS: readonly GuideStep[] = [
  {
    target: '[data-guide="menu-header"]',
    title: 'Tu mesa, lista para pedir',
    body: 'Arriba ves el local y tu mesa. El botón «?» abre la ayuda y el botón de estrellas abre esta guía cuando quieras.',
  },
  {
    target: '[data-guide="menu-categories"]',
    title: 'Explora por categorías',
    body: 'Toca una categoría para ir directo a sus productos.',
  },
  {
    target: '[data-guide="menu-search"]',
    title: 'Busca y elige tu producto',
    body: 'Escribe el nombre de un producto y toca una sugerencia: te llevamos directo a su tarjeta y la resaltamos.',
  },
  {
    target: '[data-guide="menu-filters"]',
    title: 'Filtra a tu gusto',
    body: 'Elige categoría o marca, marca «Solo disponibles» para ocultar agotados, filtra por área si aplica y ordena por precio o nombre.',
  },
  {
    target: '[data-guide="menu-product"]',
    title: 'Agrega lo que quieras',
    body: 'Toca el botón «+» para sumarlo a tu pedido. Puedes ajustar cantidades o dejar una nota para el personal.',
  },
  {
    target: '[data-guide="menu-cart"]',
    title: 'Revisa tu pedido',
    body: 'Cuando tengas productos en el carrito, toca esta barra para revisar el detalle y enviar tu pedido.',
  },
  {
    target: '[data-guide="menu-orders-tab"]',
    title: 'Sigue tu pedido',
    body: 'En «Mis pedidos» ves si el personal lo confirmó, lo está preparando, está listo o ya fue entregado.',
  },
];

function isVisible(element: Element): boolean {
  if (element.closest('[aria-hidden="true"]')) return false;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function MenuGuide({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}): React.JSX.Element | null {
  const [steps, setSteps] = useState<GuideStep[]>([]);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<TargetRect | null>(null);

  useEffect(() => {
    if (!open) {
      setIndex(0);
      setRect(null);
      return;
    }
    const available = GUIDE_STEPS.filter((item) => {
      const element = document.querySelector(item.target);
      return element !== null && isVisible(element);
    });
    setSteps(available.length > 0 ? available : [GUIDE_STEPS[0]!]);
    setIndex(0);
  }, [open]);

  const step = steps[index] ?? null;

  useEffect(() => {
    if (!open || !step) return undefined;
    const first = document.querySelector(step.target);
    if (first instanceof HTMLElement) {
      first.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }
    let frame = 0;
    let running = true;
    const update = (): void => {
      const element = document.querySelector(step.target);
      if (!(element instanceof HTMLElement)) return;
      const box = element.getBoundingClientRect();
      setRect({ top: box.top, left: box.left, width: box.width, height: box.height });
    };
    const tick = (): void => {
      if (!running) return;
      update();
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => {
      running = false;
      window.cancelAnimationFrame(frame);
    };
  }, [open, step]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !step) return null;

  const isLast = index >= steps.length - 1;
  const viewportHeight = window.innerHeight;
  const viewportWidth = window.innerWidth;
  const tooltipStyle =
    rect !== null
      ? (() => {
          const estimatedHeight = 230;
          const below = rect.top + rect.height + 14;
          const showAbove =
            below + estimatedHeight > viewportHeight && rect.top > estimatedHeight;
          return showAbove
            ? { bottom: Math.max(12, viewportHeight - rect.top + 14) }
            : { top: Math.min(below, viewportHeight - 140) };
        })()
      : { bottom: 16 };
  const safeLeft = rect ? Math.max(4, rect.left - 6) : 0;
  const safeWidth = rect ? Math.min(viewportWidth - 8 - safeLeft, rect.width + 12) : 0;

  return (
    <div className="fixed inset-0 z-[75]">
      <div className="absolute inset-0" aria-hidden="true" />
      {rect ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-2xl border-2 border-[var(--brand)] transition-none"
          style={{
            top: Math.max(4, rect.top - 6),
            left: safeLeft,
            width: safeWidth,
            height: rect.height + 12,
            boxShadow: '0 0 0 9999px rgba(28, 25, 23, 0.58)',
          }}
        />
      ) : (
        <div className="absolute inset-0 bg-stone-900/55" aria-hidden="true" />
      )}

      <section
        role="dialog"
        aria-modal="true"
        aria-label="Guía rápida de la carta"
        className="animate-rise fixed left-1/2 z-[90] w-[min(calc(100vw-2rem),26rem)] -translate-x-1/2 rounded-[1.6rem] border border-line bg-surface p-4 shadow-2xl"
        style={tooltipStyle}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-promo inline-flex items-center gap-1.5 text-xs font-normal uppercase tracking-[0.08em] text-[var(--brand)]">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Guía rápida
          </span>
          <span className="font-mono text-[11px] text-muted">
            Paso {index + 1} de {steps.length}
          </span>
          <button
            type="button"
            aria-label="Cerrar guía"
            onClick={onClose}
            className="press -mr-1 flex h-9 w-9 items-center justify-center rounded-full text-muted hover:bg-panel hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <h2 className="font-display mt-2 text-[1.35rem] leading-tight tracking-tight text-ink">
          {step.title}
        </h2>
        <p className="mt-1 text-[13.5px] leading-relaxed text-muted">{step.body}</p>

        <div className="mt-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {steps.map((item, stepIndex) => (
              <span
                key={item.target}
                className={`h-1.5 rounded-full transition-all duration-200 ${
                  stepIndex === index ? 'w-5 bg-[var(--brand)]' : 'w-2 bg-line'
                }`}
              />
            ))}
          </div>
          <div className="flex items-center gap-2">
            {index > 0 ? (
              <button
                type="button"
                onClick={() => setIndex((current) => Math.max(0, current - 1))}
                className="press h-10 rounded-full border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-panel"
              >
                Anterior
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                if (isLast) onClose();
                else setIndex((current) => Math.min(steps.length - 1, current + 1));
              }}
              className="press inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--brand)] px-4 text-sm font-semibold text-[var(--brand-ink)]"
            >
              {isLast ? 'Listo' : 'Siguiente'}
              {!isLast ? <ChevronRight className="h-4 w-4" aria-hidden="true" /> : null}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
