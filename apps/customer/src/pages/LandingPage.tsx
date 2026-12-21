import { Check, QrCode, Sparkles } from '../components/icons';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ThemeToggle } from '../components/ThemeToggle';
import { Button, Input } from '../components/ui';

function extractToken(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const match = /\/m\/([A-Za-z0-9_-]{8,64})/.exec(trimmed);
  if (match?.[1]) return match[1];
  if (/^[A-Za-z0-9_-]{8,64}$/.test(trimmed)) return trimmed;
  return null;
}

const STEPS = [
  { title: 'Escanea el QR', hint: 'Está en tu mesa.' },
  { title: 'Arma tu pedido', hint: 'Elige de la carta y envía.' },
  { title: 'Síguelo en vivo', hint: 'Mira cuándo está listo.' },
];

export function LandingPage(): React.JSX.Element {
  const navigate = useNavigate();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const go = (): void => {
    const token = extractToken(value);
    if (!token) {
      setError('No reconocimos ese enlace o código. Revisa el QR de tu mesa.');
      return;
    }
    setError(null);
    navigate(`/m/${token}`);
  };

  return (
    <main className="relative mx-auto flex min-h-dvh w-full max-w-md flex-col overflow-hidden px-5 pb-10 pt-safe">
      <header className="animate-rise relative flex items-center justify-between gap-2.5 pt-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="brand-tile flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-line">
            <Sparkles className="h-5 w-5 text-ink/70" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="font-promo text-3xl font-normal leading-none text-[var(--brand)]">
              Vintia
            </p>
            <p className="font-display truncate text-sm leading-tight text-ink">
              Pide desde tu mesa
            </p>
          </div>
        </div>
        <ThemeToggle />
      </header>

      <section className="relative mt-10">
        <div
          className="animate-rise relative mx-auto mb-7 flex h-40 w-40 items-center justify-center"
          style={{ animationDelay: '40ms' }}
        >
          <div
            aria-hidden="true"
            className="animate-float absolute inset-0 rounded-[2.4rem] border border-line bg-panel"
          />
          <div
            aria-hidden="true"
            className="absolute inset-5 rounded-[1.8rem] border border-[var(--brand)]/30"
          />
          <div className="relative flex h-20 w-20 items-center justify-center rounded-[1.4rem] bg-[var(--brand)] text-[var(--brand-ink)]">
            <QrCode className="h-9 w-9" aria-hidden="true" />
          </div>
          <span
            aria-hidden="true"
            className="absolute left-3 top-5 h-2.5 w-2.5 rounded-full bg-[var(--brand)]"
          />
          <span
            aria-hidden="true"
            className="absolute bottom-7 right-2 h-1.5 w-1.5 rounded-full bg-ink/25"
          />
        </div>

        <h1
          className="animate-rise text-balance text-center font-display text-[2.55rem] font-medium leading-[0.98] tracking-[-0.03em] text-ink"
          style={{ animationDelay: '90ms' }}
        >
          La carta de tu mesa, en tu celular.
        </h1>
        <p
          className="animate-rise mx-auto mt-4 max-w-[30ch] text-center text-[15px] leading-relaxed text-muted"
          style={{ animationDelay: '140ms' }}
        >
          Escanea el QR de tu mesa o pega el enlace para ver la carta, pedir y seguir tu pedido en
          vivo.
        </p>
      </section>

      <section
        className="animate-rise relative mt-9"
        style={{ animationDelay: '200ms' }}
        aria-label="Abrir carta por enlace"
      >
        <div className="card-warm rounded-[1.75rem] p-4">
          <label
            htmlFor="table-link"
            className="font-promo mb-2 block text-base font-normal uppercase tracking-[0.08em] text-muted"
          >
            Enlace o código de tu mesa
          </label>
          <Input
            id="table-link"
            placeholder="Pega aquí el enlace o código"
            value={value}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') go();
            }}
          />
          {error ? (
            <p role="alert" className="animate-rise mt-2 text-sm text-[var(--color-danger)]">
              {error}
            </p>
          ) : null}
          <Button className="mt-3 h-12 w-full text-[15px]" onClick={go}>
            Ver la carta
          </Button>
        </div>
      </section>

      <section className="relative mt-9 space-y-3" aria-label="Cómo funciona">
        {STEPS.map((step, index) => (
          <div
            key={step.title}
            className="animate-rise flex items-center gap-3"
            style={{ animationDelay: `${260 + index * 55}ms` }}
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-[var(--brand)]">
              <Check className="h-4 w-4" aria-hidden="true" />
            </span>
            <p className="text-sm">
              <span className="font-promo text-base font-normal uppercase tracking-[0.05em] text-ink">
                {step.title}
              </span>
              <span className="text-muted"> · {step.hint}</span>
            </p>
          </div>
        ))}
      </section>

      <p
        className="animate-rise mt-auto pt-10 text-center text-[11px] tracking-wide text-muted"
        style={{ animationDelay: '440ms' }}
      >
        Solo necesitas tu nombre y confirmar que eres mayor de 18 años.
      </p>
    </main>
  );
}
