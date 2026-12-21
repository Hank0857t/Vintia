import type { ReactNode } from 'react';

export interface ChartSeries {
  name: string;
  color: string;
  values: number[];
}

function niceMax(value: number): number {
  if (value <= 0) return 1;
  const exponent = Math.floor(Math.log10(value));
  const magnitude = 10 ** exponent;
  const normalized = value / magnitude;
  const nice = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return nice * magnitude;
}

function axisLabel(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)}k`;
  return String(Math.round(value * 100) / 100);
}

function labelStep(count: number, maxLabels = 6): number {
  return Math.max(1, Math.ceil(count / maxLabels));
}

export function ChartEmpty({ text }: { text: string }): React.JSX.Element {
  return (
    <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-line text-sm text-muted">
      {text}
    </div>
  );
}

export function LineChart({
  labels,
  series,
  valuePrefix = 'S/ ',
  ariaLabel,
  emptyText,
  height = 220,
}: {
  labels: string[];
  series: ChartSeries[];
  valuePrefix?: string;
  ariaLabel: string;
  emptyText: string;
  height?: number;
}): React.JSX.Element {
  const hasData = labels.length > 0 && series.some((item) => item.values.some((value) => value > 0));
  if (!hasData) return <ChartEmpty text={emptyText} />;

  const width = 640;
  const padding = { top: 16, right: 16, bottom: 30, left: 48 };
  const innerW = width - padding.left - padding.right;
  const innerH = height - padding.top - padding.bottom;
  const maxValue = niceMax(Math.max(...series.flatMap((item) => item.values), 0));
  const xAt = (index: number): number =>
    padding.left + (labels.length <= 1 ? innerW / 2 : (index / (labels.length - 1)) * innerW);
  const yAt = (value: number): number => padding.top + innerH - (value / maxValue) * innerH;
  const step = labelStep(labels.length, 6);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => maxValue * fraction);

  return (
    <figure aria-label={ariaLabel}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full"
        role="img"
        aria-label={ariaLabel}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={padding.left}
              x2={width - padding.right}
              y1={yAt(tick)}
              y2={yAt(tick)}
              style={{ stroke: 'var(--color-line)', strokeWidth: 1 }}
            />
            <text
              x={padding.left - 8}
              y={yAt(tick) + 3}
              textAnchor="end"
              style={{ fill: 'var(--color-muted)', fontSize: 10 }}
            >
              {axisLabel(tick)}
            </text>
          </g>
        ))}
        {series.map((item) => {
          const points = item.values
            .map((value, index) => `${xAt(index)},${yAt(value)}`)
            .join(' ');
          return (
            <g key={item.name}>
              <polyline
                points={points}
                fill="none"
                style={{ stroke: item.color, strokeWidth: 2.5, strokeLinejoin: 'round' }}
              />
              {item.values.map((value, index) => (
                <circle
                  key={`${item.name}-${index}`}
                  cx={xAt(index)}
                  cy={yAt(value)}
                  r={3.2}
                  style={{ fill: 'var(--color-surface)', stroke: item.color, strokeWidth: 2 }}
                >
                  <title>{`${labels[index] ?? ''}: ${valuePrefix}${value.toFixed(2)}`}</title>
                </circle>
              ))}
            </g>
          );
        })}
        {labels.map((label, index) =>
          index % step === 0 || index === labels.length - 1 ? (
            <text
              key={`${label}-${index}`}
              x={xAt(index)}
              y={height - 8}
              textAnchor="middle"
              style={{ fill: 'var(--color-muted)', fontSize: 10 }}
            >
              {label.length > 10 ? `${label.slice(0, 10)}…` : label}
            </text>
          ) : null,
        )}
      </svg>
      {series.length > 1 ? (
        <figcaption className="mt-1 flex flex-wrap gap-3 text-xs text-muted">
          {series.map((item) => (
            <span key={item.name} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: item.color }}
              />
              {item.name}
            </span>
          ))}
        </figcaption>
      ) : null}
    </figure>
  );
}

export function BarChart({
  points,
  color = 'var(--color-accent)',
  secondaryColor = 'var(--color-info)',
  ariaLabel,
  emptyText,
  height = 210,
  compact = false,
}: {
  points: Array<{ label: string; value: number; secondary?: number; display?: string }>;
  color?: string;
  secondaryColor?: string;
  ariaLabel: string;
  emptyText: string;
  height?: number;
  compact?: boolean;
}): React.JSX.Element {
  const hasData = points.some((point) => point.value > 0 || (point.secondary ?? 0) > 0);
  if (!hasData) return <ChartEmpty text={emptyText} />;

  const width = 640;
  const padding = { top: 14, right: 12, bottom: compact ? 24 : 32, left: 44 };
  const innerW = width - padding.left - padding.right;
  const innerH = height - padding.top - padding.bottom;
  const hasSecondary = points.some((point) => point.secondary !== undefined);
  const maxValue = niceMax(
    Math.max(...points.map((point) => Math.max(point.value, point.secondary ?? 0)), 0),
  );
  const slot = innerW / points.length;
  const gap = compact ? 2 : Math.max(3, slot * 0.18);
  const groupCount = hasSecondary ? 2 : 1;
  const barWidth = Math.max(2, (slot - gap * 2) / groupCount);
  const yAt = (value: number): number => padding.top + innerH - (value / maxValue) * innerH;
  const step = labelStep(points.length, compact ? 8 : 7);
  const ticks = [0, 0.5, 1].map((fraction) => maxValue * fraction);

  return (
    <figure aria-label={ariaLabel}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full"
        role="img"
        aria-label={ariaLabel}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={padding.left}
              x2={width - padding.right}
              y1={yAt(tick)}
              y2={yAt(tick)}
              style={{ stroke: 'var(--color-line)', strokeWidth: 1 }}
            />
            <text
              x={padding.left - 7}
              y={yAt(tick) + 3}
              textAnchor="end"
              style={{ fill: 'var(--color-muted)', fontSize: 10 }}
            >
              {axisLabel(tick)}
            </text>
          </g>
        ))}
        {points.map((point, index) => {
          const slotX = padding.left + index * slot;
          const heightPrimary = Math.max(0, padding.top + innerH - yAt(point.value));
          const heightSecondary =
            point.secondary !== undefined
              ? Math.max(0, padding.top + innerH - yAt(point.secondary))
              : 0;
          return (
            <g key={`${point.label}-${index}`}>
              <rect
                x={slotX + (hasSecondary ? gap * 0.5 : (slot - barWidth) / 2)}
                y={yAt(point.value)}
                width={barWidth}
                height={heightPrimary}
                rx={compact ? 0 : 3}
                style={{ fill: color }}
              >
                <title>{`${point.label}: ${point.display ?? point.value.toFixed(2)}`}</title>
              </rect>
              {hasSecondary && point.secondary !== undefined ? (
                <rect
                  x={slotX + barWidth + gap * 1.5}
                  y={yAt(point.secondary)}
                  width={barWidth}
                  height={heightSecondary}
                  rx={compact ? 0 : 3}
                  style={{ fill: secondaryColor }}
                >
                  <title>{`${point.label}: ${point.secondary.toFixed(2)}`}</title>
                </rect>
              ) : null}
              {index % step === 0 || index === points.length - 1 ? (
                <text
                  x={slotX + slot / 2}
                  y={height - 6}
                  textAnchor="middle"
                  style={{ fill: 'var(--color-muted)', fontSize: 10 }}
                >
                  {point.label.length > 8 ? `${point.label.slice(0, 8)}…` : point.label}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      {hasSecondary ? (
        <figcaption className="mt-1 flex gap-4 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} />
            Ingresos
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: secondaryColor }}
            />
            Egresos
          </span>
        </figcaption>
      ) : null}
    </figure>
  );
}

export function DonutChart({
  items,
  centerLabel,
  centerValue,
  ariaLabel,
}: {
  items: Array<{ label: string; value: number; display: string; color: string }>;
  centerLabel: string;
  centerValue: string;
  ariaLabel: string;
}): React.JSX.Element {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  let accumulated = 0;

  return (
    <figure aria-label={ariaLabel} className="flex flex-col items-center gap-4 sm:flex-row">
      <div className="relative h-40 w-40 shrink-0">
        <svg viewBox="0 0 160 160" className="h-full w-full -rotate-90" role="img" aria-label={ariaLabel}>
          <circle
            cx="80"
            cy="80"
            r={radius}
            fill="none"
            style={{ stroke: 'var(--color-panel)', strokeWidth: 22 }}
          />
          {total > 0
            ? items.map((item) => {
                if (item.value <= 0) return null;
                const fraction = item.value / total;
                const dash = fraction * circumference;
                const offset = -accumulated * circumference;
                accumulated += fraction;
                return (
                  <circle
                    key={item.label}
                    cx="80"
                    cy="80"
                    r={radius}
                    fill="none"
                    strokeLinecap="butt"
                    style={{
                      stroke: item.color,
                      strokeWidth: 22,
                      strokeDasharray: `${Math.max(dash - 1.5, 0)} ${circumference}`,
                      strokeDashoffset: offset,
                    }}
                  >
                    <title>{`${item.label}: ${item.display}`}</title>
                  </circle>
                );
              })
            : null}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-[10px] uppercase tracking-wide text-muted">{centerLabel}</span>
          <span className="font-mono text-base font-semibold text-ink">{centerValue}</span>
        </div>
      </div>
      <ul className="min-w-0 flex-1 space-y-2 text-sm">
        {items.map((item) => {
          const percent = total > 0 ? Math.round((item.value / total) * 100) : 0;
          return (
            <li key={item.label} className="flex items-center justify-between gap-3">
              <span className="inline-flex min-w-0 items-center gap-2 text-muted">
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: item.color }}
                />
                <span className="truncate">{item.label}</span>
              </span>
              <span className="whitespace-nowrap text-right font-mono text-xs text-ink">
                {item.display}
                <span className="ml-1.5 text-muted">{percent}%</span>
              </span>
            </li>
          );
        })}
      </ul>
    </figure>
  );
}

export function HorizontalBars({
  items,
  color = 'var(--color-accent)',
  emptyText,
}: {
  items: Array<{ label: string; value: number; display: string; meta?: string }>;
  color?: string;
  emptyText: string;
}): React.JSX.Element {
  if (items.length === 0) return <ChartEmpty text={emptyText} />;
  const max = Math.max(...items.map((item) => item.value), 0);
  return (
    <ul className="space-y-3">
      {items.map((item, index) => (
        <li key={`${item.label}-${index}`} className="min-w-0">
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-ink" title={item.label}>
              <span className="mr-1.5 font-mono text-[11px] text-muted">{index + 1}.</span>
              {item.label}
            </span>
            <span className="whitespace-nowrap font-mono text-xs text-ink">
              {item.display}
              {item.meta ? <span className="ml-1.5 text-muted">{item.meta}</span> : null}
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-panel" aria-hidden="true">
            <div
              className="h-full rounded-full"
              style={{
                width: max > 0 ? `${Math.max(3, (item.value / max) * 100)}%` : '0%',
                backgroundColor: color,
              }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ChartCard({
  title,
  icon,
  action,
  children,
  className,
}: {
  title: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}): React.JSX.Element {
  return (
    <section className={`rounded-xl border border-line bg-surface p-4 sm:p-5 ${className ?? ''}`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display flex items-center gap-2 text-base font-semibold text-ink">
          {icon}
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}
