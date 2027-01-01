import { useQuery } from '@tanstack/react-query';
import { Clock, Coffee, QrCode, RefreshCw, Search, Users } from 'lucide-react';
import { useState } from 'react';
import { PERMISSIONS } from '@vintia/shared';
import { SectionTabs } from '../components/SectionTabs';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingBlock,
  PageHeader,
} from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { formatTime } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import type { OnDutyItem, OnDutyResponse, QrCodeResponse } from '../lib/types';

type DutyFilter = 'ALL' | 'ON_DUTY' | 'ON_BREAK';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return `${parts[0]![0] ?? ''}${parts.length > 1 ? (parts[parts.length - 1]![0] ?? '') : ''}`.toUpperCase();
}

function dutyArea(item: OnDutyItem): string {
  const area = item.workArea ?? item.shift?.workArea ?? null;
  return area ? area.name : 'Sin área';
}

export function AttendancePage(): React.JSX.Element {
  const { can } = usePermissions();
  const canSeeQr = can(PERMISSIONS.asistencia.qrPantalla);
  const [filter, setFilter] = useState<DutyFilter>('ALL');
  const [search, setSearch] = useState('');

  const onDutyQuery = useQuery({
    queryKey: ['attendance', 'on-duty'],
    queryFn: () => api<OnDutyResponse>('/asistencia/en-turno'),
    refetchInterval: 15_000,
  });
  const qrQuery = useQuery({
    queryKey: ['attendance', 'qr'],
    queryFn: () => api<QrCodeResponse>('/asistencia/qr'),
    enabled: canSeeQr,
    refetchInterval: 5_000,
  });

  const data = onDutyQuery.data;
  const qr = qrQuery.data;
  const items = data?.items ?? [];
  const term = search.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (filter === 'ON_DUTY' && !item.onDuty) return false;
    if (filter === 'ON_BREAK' && !item.onBreak) return false;
    if (!term) return true;
    return (
      item.name.toLowerCase().includes(term) ||
      item.email.toLowerCase().includes(term) ||
      dutyArea(item).toLowerCase().includes(term)
    );
  });

  const filters: Array<{ key: DutyFilter; label: string; count: number }> = [
    { key: 'ALL', label: 'Todos', count: data?.totalOpen ?? 0 },
    { key: 'ON_DUTY', label: 'De turno', count: data?.onDuty ?? 0 },
    { key: 'ON_BREAK', label: 'En descanso', count: data?.onBreak ?? 0 },
  ];

  const qrProgress =
    qr && qr.rotationSeconds > 0
      ? Math.min(100, Math.max(0, (qr.validForSeconds / qr.rotationSeconds) * 100))
      : 0;

  return (
    <div>
      <PageHeader
        title="Personal en turno"
        subtitle="Quién está trabajando ahora y QR para marcar asistencia."
        actions={
          <Button
            variant="secondary"
            size="sm"
            loading={onDutyQuery.isFetching}
            onClick={() => {
              void onDutyQuery.refetch();
              if (canSeeQr) void qrQuery.refetch();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Actualizar
          </Button>
        }
      />
      <SectionTabs section="/personal" />

      <div
        className={`mb-5 grid gap-4 ${canSeeQr ? 'lg:grid-cols-[1fr_320px]' : ''}`}
        data-tour="attendance-summary"
      >
        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          <Card className="p-3 sm:p-4">
            <div className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
              <div className="min-w-0">
                <p className="text-[10px] font-medium uppercase leading-tight tracking-wide text-muted sm:text-[11px]">
                  Asistencias abiertas
                </p>
                <p className="mt-1 font-mono text-2xl font-semibold text-ink sm:text-3xl">
                  {data?.totalOpen ?? '—'}
                </p>
              </div>
              <span className="hidden h-11 w-11 items-center justify-center rounded-xl border border-line bg-panel text-muted sm:flex">
                <Users className="h-5 w-5" aria-hidden="true" />
              </span>
            </div>
          </Card>
          <Card className="p-3 sm:p-4">
            <div className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
              <div className="min-w-0">
                <p className="text-[10px] font-medium uppercase leading-tight tracking-wide text-muted sm:text-[11px]">
                  De turno
                </p>
                <p className="mt-1 font-mono text-2xl font-semibold text-[var(--color-success)] sm:text-3xl">
                  {data?.onDuty ?? '—'}
                </p>
              </div>
              <span className="hidden h-11 w-11 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 sm:flex">
                <Clock className="h-5 w-5" aria-hidden="true" />
              </span>
            </div>
          </Card>
          <Card className="p-3 sm:p-4">
            <div className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
              <div className="min-w-0">
                <p className="text-[10px] font-medium uppercase leading-tight tracking-wide text-muted sm:text-[11px]">
                  En descanso
                </p>
                <p className="mt-1 font-mono text-2xl font-semibold text-amber-300 sm:text-3xl">
                  {data?.onBreak ?? '—'}
                </p>
              </div>
              <span className="hidden h-11 w-11 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-300 sm:flex">
                <Coffee className="h-5 w-5" aria-hidden="true" />
              </span>
            </div>
          </Card>
        </div>

        {canSeeQr ? (
          <Card
            className="flex flex-col justify-between border-accent/35 bg-accent/[0.06]"
            data-tour="attendance-qr"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-accent">
                <QrCode className="h-4 w-4" aria-hidden="true" />
                QR del local
              </p>
              {qr ? (
                <span className="font-mono text-[11px] text-muted">
                  {qr.rotationSeconds} s
                </span>
              ) : null}
            </div>
            {qrQuery.isLoading ? <LoadingBlock label="Generando código…" /> : null}
            {qrQuery.isError ? (
              <ErrorState
                message={errorMessage(qrQuery.error)}
                onRetry={() => void qrQuery.refetch()}
              />
            ) : null}
            {qr ? (
              <div className="mt-3">
                <p
                  className="font-mono text-center text-[2.4rem] font-bold leading-none tracking-[0.18em] text-ink"
                  aria-label={`Código QR actual ${qr.code}`}
                >
                  {qr.code.slice(0, 3)} {qr.code.slice(3)}
                </p>
                <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-line">
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-1000 ease-linear"
                    style={{ width: `${qrProgress}%` }}
                  />
                </div>
                <p className="mt-1.5 text-center text-[11px] text-muted">
                  Válido {qr.validForSeconds} s · actualizado {formatTime(qr.generatedAt)}
                </p>
              </div>
            ) : null}
          </Card>
        ) : null}
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {filters.map((option) => {
            const active = filter === option.key;
            return (
              <button
                key={option.key}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(option.key)}
                className={`inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                  active
                    ? 'border-transparent bg-accent text-accent-ink'
                    : 'border-line bg-surface text-muted hover:text-ink'
                }`}
              >
                {option.label}
                <span
                  className={`min-w-5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                    active ? 'bg-black/10 text-accent-ink' : 'bg-panel text-muted'
                  }`}
                >
                  {option.count}
                </span>
              </button>
            );
          })}
        </div>
        <div className="relative w-full sm:w-64">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
            aria-hidden="true"
          />
          <Input
            aria-label="Buscar personal en turno"
            placeholder="Buscar nombre, correo o área…"
            value={search}
            className="h-10 rounded-xl pl-9"
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      </div>

      {onDutyQuery.isLoading ? <LoadingBlock /> : null}
      {onDutyQuery.isError ? (
        <ErrorState
          message={errorMessage(onDutyQuery.error)}
          onRetry={() => void onDutyQuery.refetch()}
        />
      ) : null}
      {data && items.length === 0 ? (
        <EmptyState
          title="Nadie está de turno"
          description="Cuando el personal marque su entrada aparecerá aquí en vivo."
        />
      ) : null}
      {data && items.length > 0 && filtered.length === 0 ? (
        <EmptyState
          title="Sin resultados"
          description="Prueba con otro filtro o término de búsqueda."
        />
      ) : null}

      {filtered.length > 0 ? (
        <div
          className="grid gap-3 md:grid-cols-2 xl:grid-cols-3"
          data-tour="attendance-list"
        >
          {filtered.map((item) => (
            <Card
              key={item.attendanceId}
              className={`relative overflow-hidden p-4 ${
                item.onBreak ? 'border-amber-500/35' : 'border-emerald-500/25'
              }`}
            >
              <div
                className={`absolute inset-x-0 top-0 h-1 ${
                  item.onBreak ? 'bg-amber-500/70' : 'bg-emerald-500/70'
                }`}
                aria-hidden="true"
              />
              <div className="flex items-start gap-3">
                <span
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl font-display text-sm font-semibold ${
                    item.onBreak
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'bg-accent/15 text-accent'
                  }`}
                  aria-hidden="true"
                >
                  {initials(item.name)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-ink">{item.name}</p>
                  <p className="truncate text-xs text-muted">{item.email}</p>
                </div>
                {item.onBreak ? (
                  <Badge tone="accent">En descanso</Badge>
                ) : (
                  <Badge tone="success">De turno</Badge>
                )}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg bg-canvas px-2.5 py-2">
                  <p className="text-[10px] uppercase tracking-wide text-muted">Entrada</p>
                  <p className="font-mono text-sm font-semibold text-ink">
                    {formatTime(item.clockInAt)}
                  </p>
                </div>
                <div className="rounded-lg bg-canvas px-2.5 py-2">
                  <p className="text-[10px] uppercase tracking-wide text-muted">Turno</p>
                  <p className="font-mono text-sm font-semibold text-ink">
                    {item.shift ? `${item.shift.startTime}–${item.shift.endTime}` : 'Sin turno'}
                  </p>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span>Área: {dutyArea(item)}</span>
                {item.onBreak && item.breakStartedAt ? (
                  <span className="text-amber-300">
                    Descanso desde {formatTime(item.breakStartedAt)}
                  </span>
                ) : (
                  <span className="text-[var(--color-success)]">Recibiendo avisos</span>
                )}
              </div>
            </Card>
          ))}
        </div>
      ) : null}
    </div>
  );
}
