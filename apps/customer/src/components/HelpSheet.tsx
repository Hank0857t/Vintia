import { Check, Clock3, HelpCircle, X } from './icons';
import { Button } from './ui';

const STEPS = [
  {
    title: 'Elige de la carta',
    body: 'Toca + en los productos que quieras. Ajusta cantidades o agrega una nota para el personal.',
  },
  {
    title: 'Envía tu pedido',
    body: 'La primera vez solo te pedimos tu nombre o alias y confirmar que eres mayor de 18 años.',
  },
  {
    title: 'Espera la confirmación',
    body: 'El personal revisa y acepta tu pedido. Verás cada cambio en «Mis pedidos».',
  },
  {
    title: 'Recibe en tu mesa',
    body: 'Cuando esté listo, el personal lo lleva a tu mesa. Disfruta tu consumo.',
  },
];

export function HelpSheet({
  open,
  onClose,
  cancelWindowMinutes,
}: {
  open: boolean;
  onClose: () => void;
  cancelWindowMinutes: number;
}): React.JSX.Element {
  return (
    <div
      className={`fixed inset-0 z-50 flex items-end justify-center ${
        open ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
      aria-hidden={!open}
      inert={!open}
    >
      <button
        type="button"
        aria-label="Cerrar ayuda"
        tabIndex={open ? 0 : -1}
        className={`absolute inset-0 bg-stone-900/45 transition-opacity duration-200 ease-[var(--ease-out)] ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={onClose}
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Cómo funciona el pedido"
        className={`relative flex max-h-[88dvh] w-full max-w-md flex-col rounded-t-[2rem] border border-line bg-surface transition-transform duration-[340ms] ease-[var(--ease-drawer)] ${
          open ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-line" />
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-3.5">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--brand)]/12 text-[var(--brand)]">
              <HelpCircle className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-display text-[1.45rem] leading-none tracking-tight">¿Cómo funciona?</h2>
              <p className="mt-1 text-xs text-muted">Ayuda rápida para pedir desde tu mesa.</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Cerrar"
            className="press -mr-1.5 flex h-11 w-11 items-center justify-center rounded-full text-muted hover:bg-panel hover:text-ink"
            onClick={onClose}
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="scrollbar-none flex-1 space-y-5 overflow-y-auto px-5 py-4">
          <ol className="space-y-3">
            {STEPS.map((step, index) => (
              <li key={step.title} className="flex gap-3">
                <span className="font-mono flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--brand)] text-xs font-bold text-[var(--brand-ink)]">
                  {index + 1}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">{step.title}</p>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{step.body}</p>
                </div>
              </li>
            ))}
          </ol>

          <section className="rounded-2xl border border-line bg-canvas p-3.5">
            <h3 className="text-sm font-semibold text-ink">Estados de tu pedido</h3>
            <ul className="mt-2 space-y-1.5 text-[13px] leading-relaxed text-muted">
              <li><strong className="text-ink">Por confirmar / Pendiente:</strong> el personal aún debe confirmar o aceptar tu pedido.</li>
              <li><strong className="text-ink">Aceptado:</strong> el personal ya lo tomó.</li>
              <li><strong className="text-ink">En preparación:</strong> lo están preparando en su área correspondiente.</li>
              <li><strong className="text-ink">Listo:</strong> pronto lo llevan a tu mesa.</li>
              <li><strong className="text-ink">Entregado:</strong> ya lo tienes. ¡Buen provecho!</li>
              <li><strong className="text-ink">Anulado:</strong> muestra el motivo; consulta al personal si tienes dudas.</li>
            </ul>
          </section>

          <div className="grid gap-3 sm:grid-cols-2">
            <section className="rounded-2xl border border-line bg-canvas p-3.5">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                <Clock3 className="h-4 w-4 text-[var(--brand)]" />
                Cancelaciones
              </h3>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
                {cancelWindowMinutes > 0
                  ? `Puedes cancelar un pedido dentro de los primeros ${cancelWindowMinutes} minuto(s) mientras siga pendiente o por confirmar.`
                  : 'La cancelación desde la app está desactivada en este local. Si necesitas cancelar, habla con el personal.'}
              </p>
            </section>
            <section className="rounded-2xl border border-line bg-canvas p-3.5">
              <h3 className="text-sm font-semibold text-ink">Cuenta compartida o separada</h3>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
                En cuenta compartida todos piden en la misma cuenta de la mesa. En cuenta separada cada persona tiene su cuenta. Si necesitas cambiar el modo, pide ayuda al personal.
              </p>
            </section>
          </div>

          <section className="notice notice-warning">
            <p className="flex items-start gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Si la mesa aún no está abierta, pide al personal que la abra. Si un producto aparece agotado o la caja está cerrada, la carta se actualiza y podrás pedir cuando esté disponible.
              </span>
            </p>
          </section>
        </div>

        <footer className="border-t border-line px-5 pb-safe pt-3">
          <Button className="w-full" onClick={onClose}>
            Entendido
          </Button>
        </footer>
      </section>
    </div>
  );
}
