import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../lib/api';
import { newIdempotencyKey } from '../lib/store';
import type {
  RouletteSpinResponse,
  RouletteStatusResponse,
} from '../lib/types';
import { Check, Loader2, Sparkles, X } from './icons';
import { Button } from './ui';

const WHEEL_COLORS = [
  'var(--brand)',
  '#f59e0b',
  '#10b981',
  '#ef4444',
  '#8b5cf6',
  '#06b6d4',
  '#ec4899',
  '#84cc16',
];

function polarToCartesian(cx: number, cy: number, radius: number, angleDeg: number) {
  const radians = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(radians),
    y: cy + radius * Math.sin(radians),
  };
}

function wheelPath(index: number, count: number): string {
  const cx = 100;
  const cy = 100;
  const radius = 92;
  if (count <= 1) {
    return `M ${cx} ${cy - radius} A ${radius} ${radius} 0 1 1 ${cx - 0.01} ${cy - radius} Z`;
  }
  const step = 360 / count;
  const start = polarToCartesian(cx, cy, radius, index * step);
  const end = polarToCartesian(cx, cy, radius, (index + 1) * step);
  const largeArc = step > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x} ${end.y} Z`;
}

function wheelLabelPosition(index: number, count: number) {
  const step = 360 / count;
  return polarToCartesian(100, 100, 58, (index + 0.5) * step);
}

function truncateLabel(value: string): string {
  return value.length > 15 ? `${value.slice(0, 14)}…` : value;
}

export function RouletteModal({ token }: { token: string }): React.JSX.Element | null {
  const queryClient = useQueryClient();
  const [dismissed, setDismissed] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'spinning' | 'result'>('idle');
  const [spinResult, setSpinResult] = useState<RouletteSpinResponse | null>(null);
  const [rotation, setRotation] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [wheelSegmentsSnapshot, setWheelSegmentsSnapshot] = useState<
    Array<{ id: number | null; name: string }>
  >([]);
  const idemRef = useRef<string>(newIdempotencyKey());
  const finishTimer = useRef<number | null>(null);

  const statusQuery = useQuery({
    queryKey: ['public-roulette', token],
    queryFn: () => api<RouletteStatusResponse>('/publico/ruleta'),
    enabled: Boolean(token),
  });
  const status = statusQuery.data;
  const segments = status?.segments ?? [];

  useEffect(() => {
    if (!status || status.segments.length === 0) return;
    setWheelSegmentsSnapshot([
      ...status.segments.map((segment) => ({
        id: segment.id as number | null,
        name: segment.name,
      })),
      { id: null, name: 'Sin premio' },
    ]);
  }, [status]);

  const wheelSegments =
    wheelSegmentsSnapshot.length > 0
      ? wheelSegmentsSnapshot
      : [
          ...segments.map((segment) => ({ id: segment.id as number | null, name: segment.name })),
          { id: null, name: 'Sin premio' },
        ];
  const segmentCount = wheelSegments.length;
  const segmentAngle = 360 / segmentCount;

  useEffect(() => {
    if (status?.spun && phase === 'idle' && !spinResult) {
      setDismissed(true);
    }
  }, [status?.spun, phase, spinResult]);

  useEffect(
    () => () => {
      if (finishTimer.current !== null) window.clearTimeout(finishTimer.current);
    },
    [],
  );

  const visible =
    (phase === 'result' && spinResult !== null) ||
    (phase === 'spinning') ||
    (phase === 'idle' && !dismissed && Boolean(status?.available));

  if (!visible) return null;

  const spin = async (): Promise<void> => {
    if (phase !== 'idle' || segments.length === 0) return;
    setError(null);
    setPhase('spinning');
    try {
      const result = await api<RouletteSpinResponse>('/publico/ruleta/girar', {
        method: 'POST',
        idem: idemRef.current,
      });
      const segmentIndex =
        result.prizeId !== null
          ? segments.findIndex((segment) => segment.id === result.prizeId)
          : -1;
      const landIndex = segmentIndex >= 0 ? segmentIndex : segments.length;
      const target =
        360 * 4 + (360 - (landIndex * segmentAngle + segmentAngle / 2));
      setRotation(target);
      setSpinResult(result);
      finishTimer.current = window.setTimeout(() => {
        setPhase('result');
        void queryClient.invalidateQueries({ queryKey: ['public-roulette', token] });
        void queryClient.invalidateQueries({ queryKey: ['guest-orders'] });
      }, 4000);
    } catch (spinError: unknown) {
      setError(errorMessage(spinError));
      setPhase('idle');
      void statusQuery.refetch();
    }
  };

  const close = (): void => {
    if (phase === 'spinning') return;
    setDismissed(true);
    if (phase === 'result') setPhase('idle');
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center">
      <button
        type="button"
        aria-label="Cerrar ruleta"
        disabled={phase === 'spinning'}
        onClick={close}
        className="absolute inset-0 bg-stone-900/60 backdrop-blur-[3px]"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Ruleta promocional"
        className="animate-rise relative flex max-h-[94dvh] w-full max-w-md flex-col overflow-y-auto rounded-t-[2rem] border border-line bg-surface p-5 shadow-2xl sm:rounded-[2rem]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-promo flex items-center gap-2 text-base font-normal uppercase tracking-[0.1em] text-[var(--brand)]">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              Ruleta de la suerte
            </p>
            <h2 className="font-display mt-1 text-[1.55rem] leading-tight text-ink">
              {phase === 'result'
                ? spinResult?.won
                  ? '¡Ganaste!'
                  : 'Sin premio'
                : 'Gira y gana'}
            </h2>
          </div>
          {phase !== 'spinning' ? (
            <button
              type="button"
              aria-label="Cerrar ruleta"
              onClick={close}
              className="press -mr-1 flex h-10 w-10 items-center justify-center rounded-full text-muted hover:bg-panel hover:text-ink"
            >
              <X className="h-5 w-5" />
            </button>
          ) : null}
        </div>

        <div className="relative mx-auto mt-4 w-full max-w-[19rem]">
          <div
            className="pointer-events-none absolute left-1/2 top-0 z-10 -translate-x-1/2 -translate-y-0.5 text-[var(--brand)] drop-shadow"
            aria-hidden="true"
          >
            <svg viewBox="0 0 24 24" className="h-7 w-7" fill="currentColor">
              <path d="M12 3 4 20h16L12 3Z" />
            </svg>
          </div>
          <div className="relative aspect-square w-full rounded-full border-4 border-surface bg-canvas shadow-[0_0_0_1px_var(--line),0_18px_45px_-18px_rgba(0,0,0,0.45)]">
            <svg
              viewBox="0 0 200 200"
              className="h-full w-full"
              style={{
                transform: `rotate(${rotation}deg)`,
                transition:
                  phase === 'spinning'
                    ? 'transform 4s cubic-bezier(0.12, 0.78, 0.12, 1)'
                    : undefined,
              }}
              aria-hidden="true"
            >
              {wheelSegments.map((segment, index) => {
                const fill =
                  segment.id === null
                    ? '#6b7280'
                    : WHEEL_COLORS[index % WHEEL_COLORS.length];
                const label = wheelLabelPosition(index, segmentCount);
                return (
                  <g key={`${segment.id ?? 'loss'}-${index}`}>
                    <path
                      d={wheelPath(index, segmentCount)}
                      fill={fill}
                      stroke="var(--surface)"
                      strokeWidth="1.5"
                    />
                    <text
                      x={label.x}
                      y={label.y}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fontSize="7"
                      fontWeight="700"
                      fill="#ffffff"
                      className="select-none"
                    >
                      {truncateLabel(segment.name)}
                    </text>
                  </g>
                );
              })}
              <circle cx="100" cy="100" r="18" fill="var(--surface)" stroke="var(--brand)" strokeWidth="3" />
              <text
                x="100"
                y="101"
                textAnchor="middle"
                dominantBaseline="middle"
                fontSize="8"
                fontWeight="800"
                fill="var(--brand)"
              >
                VINTIA
              </text>
            </svg>
          </div>
        </div>

        {phase === 'result' && spinResult ? (
          <div
            role="status"
            aria-live="polite"
            className={`mt-4 rounded-2xl border p-4 text-center ${
              spinResult.won
                ? 'border-[var(--brand)]/40 bg-[var(--brand)]/10'
                : 'border-line bg-canvas'
            }`}
          >
            <span
              className={`mx-auto flex h-11 w-11 items-center justify-center rounded-full ${
                spinResult.won
                  ? 'bg-[var(--brand)] text-[var(--brand-ink)]'
                  : 'bg-panel text-muted'
              }`}
            >
              {spinResult.won ? (
                <Check className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Sparkles className="h-5 w-5" aria-hidden="true" />
              )}
            </span>
            <p className="font-display mt-2 text-[1.15rem] text-ink">
              {spinResult.won
                ? `¡Ganaste ${spinResult.prizeName ?? 'un premio'}!`
                : 'Esta vez no hubo premio'}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-muted">
              {spinResult.won
                ? 'Ya está agregado a tu cuenta sin costo. El personal lo preparará y entregará.'
                : '¡Gracias por participar! Puedes seguir disfrutando de la carta.'}
            </p>
            <Button className="mt-3 w-full" onClick={close}>
              Continuar
            </Button>
          </div>
        ) : (
          <>
            <div className="mt-4 grid gap-1.5 rounded-2xl border border-line bg-canvas/70 p-3">
              {segments.map((segment, index) => (
                <p key={segment.id} className="flex items-center gap-2 text-xs text-muted">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor: WHEEL_COLORS[index % WHEEL_COLORS.length],
                    }}
                    aria-hidden="true"
                  />
                  <span className="truncate">{segment.name}</span>
                </p>
              ))}
              <p className="flex items-center gap-2 text-xs text-muted">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#6b7280]" aria-hidden="true" />
                Sin premio
              </p>
            </div>
            {error ? (
              <p role="alert" className="notice notice-danger mt-3">
                {error}
              </p>
            ) : null}
            <Button
              className="mt-4 w-full"
              loading={phase === 'spinning'}
              disabled={phase === 'spinning'}
              onClick={() => void spin()}
            >
              {phase === 'spinning' ? (
                <>
                  <Loader2 className="h-4 w-4" aria-hidden="true" /> Girando…
                </>
              ) : (
                'Girar la ruleta'
              )}
            </Button>
            {phase === 'idle' ? (
              <p className="mt-2 text-center text-[11px] text-muted">
                Un solo giro por mesa. ¡Suerte!
              </p>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
