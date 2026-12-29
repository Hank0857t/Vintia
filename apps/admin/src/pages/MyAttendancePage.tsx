import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  Clock,
  Coffee,
  LogIn,
  LogOut,
  PlayCircle,
  Timer,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PERMISSIONS } from '@vintia/shared';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
} from '../components/ui';
import { DateRangePicker } from '../components/DatePicker';
import { SectionTabs } from '../components/SectionTabs';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { useAuthStore } from '../lib/auth-store';
import { formatMinutes, formatTime } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import type { AttendanceListResponse, AttendanceResponse } from '../lib/types';

type ClockAction = 'entrada' | 'descanso-iniciar' | 'descanso-terminar' | 'salida';

const ACTION_PATH: Record<ClockAction, string> = {
  entrada: '/asistencia/entrada',
  'descanso-iniciar': '/asistencia/descanso/iniciar',
  'descanso-terminar': '/asistencia/descanso/terminar',
  salida: '/asistencia/salida',
};

const ACTION_OK: Record<ClockAction, string> = {
  entrada: 'Entrada registrada',
  'descanso-iniciar': 'Descanso iniciado',
  'descanso-terminar': 'Volviste al turno',
  salida: 'Salida registrada',
};

const METHOD_LABEL: Record<string, string> = {
  APP: 'App',
  QR: 'QR',
  MANUAL: 'Manual',
  AUTO: 'Automático',
};

function workDateParts(workDate: string): { day: string; month: string; weekday: string } {
  const date = new Date(`${workDate}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return { day: '--', month: '', weekday: '' };
  return {
    day: new Intl.DateTimeFormat('es-PE', { day: '2-digit', timeZone: 'UTC' }).format(date),
    month: new Intl.DateTimeFormat('es-PE', { month: 'short', timeZone: 'UTC' })
      .format(date)
      .replace('.', '')
      .toUpperCase(),
    weekday: new Intl.DateTimeFormat('es-PE', { weekday: 'short', timeZone: 'UTC' })
      .format(date)
      .replace('.', ''),
  };
}

function statusLabel(status: AttendanceListResponse['items'][number]['status']): string {
  if (status === 'OPEN') return 'Abierta';
  if (status === 'PENDING_REVIEW') return 'Por revisar';
  return 'Cerrada';
}

export function MyAttendancePage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const settings = useAuthStore((state) => state.user?.settings);
  const activeMethods = settings?.activeClockMethods ?? ['APP'];
  const canUseApp = activeMethods.includes('APP');
  const canUseQr = activeMethods.includes('QR');
  const [preferredMethod, setPreferredMethod] = useState<'APP' | 'QR'>(canUseApp ? 'APP' : 'QR');
  const method: 'APP' | 'QR' = canUseApp && canUseQr ? preferredMethod : canUseQr ? 'QR' : 'APP';
  const [qrCode, setQrCode] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const canList = can(PERMISSIONS.asistencia.verPropia);
  const canClock = can(PERMISSIONS.asistencia.marcar);

  const openQuery = useQuery({
    queryKey: ['attendance', 'mine', 'open'],
    queryFn: () =>
      api<AttendanceListResponse>('/asistencia/mia?page=1&pageSize=5&status=OPEN'),
    enabled: canList,
  });

  const invalidRange = Boolean(from && to && from > to);
  const historyParams = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (from) historyParams.set('from', from);
  if (to) historyParams.set('to', to);
  if (status) historyParams.set('status', status);

  const query = useQuery({
    queryKey: ['attendance', 'mine', 'history', from, to, status, page, pageSize],
    queryFn: () =>
      api<AttendanceListResponse>(`/asistencia/mia?${historyParams.toString()}`),
    enabled: canList && !invalidRange,
  });

  const actionMutation = useMutation({
    mutationFn: (action: ClockAction) =>
      api<AttendanceResponse>(ACTION_PATH[action], {
        method: 'POST',
        body:
          action === 'entrada' || action === 'salida'
            ? method === 'QR'
              ? { method: 'QR', qrCode: qrCode.trim() }
              : { method: 'APP' }
            : undefined,
        idem: newIdempotencyKey(),
      }),
    onSuccess: (_data, action) => {
      toast.success(ACTION_OK[action]);
      if (action === 'entrada' || action === 'salida') setQrCode('');
      void queryClient.invalidateQueries({ queryKey: ['attendance'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const runClockAction = (action: ClockAction): void => {
    if ((action === 'entrada' || action === 'salida') && method === 'QR') {
      if (!/^\d{6}$/.test(qrCode.trim())) {
        toast.error('Ingresa el código QR de 6 dígitos que se muestra en el local.');
        return;
      }
    }
    actionMutation.mutate(action);
  };

  const items = query.data?.items ?? [];
  const openAttendance =
    openQuery.data?.items.find((item) => item.status === 'OPEN') ?? null;
  const total = query.data?.total ?? 0;
  const totalPages = Math.max(1, query.data?.totalPages ?? 1);
  const fromRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const toRow = Math.min(total, page * pageSize);
  const hasFilters = Boolean(from || to || status);
  const onBreak = openAttendance?.breaks.some((item) => item.open) ?? false;
  const showMethodSelector = canClock && canUseQr && canUseApp;
  const onlyManual = canClock && !canUseApp && !canUseQr;
  const lastBreak = openAttendance?.breaks[openAttendance.breaks.length - 1] ?? null;

  const qrInput = (
    <div className="w-full sm:w-40">
      <Input
        aria-label="Código QR del local"
        inputMode="numeric"
        maxLength={6}
        placeholder="6 dígitos"
        value={qrCode}
        className="h-10 rounded-xl text-center font-mono tracking-[0.25em]"
        onChange={(event) => setQrCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
      />
    </div>
  );

  return (
    <div>
      <PageHeader
        title="Mi asistencia"
        subtitle="Marca tu entrada, descansos y salida."
      />
      <SectionTabs section="/personal" />

      <Card className="mb-5 overflow-hidden p-0" data-tour="my-attendance-actions">
        <div
          className={`h-1.5 w-full ${
            openAttendance
              ? onBreak
                ? 'bg-[var(--color-secondary)]'
                : 'bg-[var(--color-success)]'
              : 'bg-panel'
          }`}
        />
        <div className="p-5">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex items-start gap-4">
              <span
                className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border ${
                  openAttendance
                    ? onBreak
                      ? 'border-[var(--color-secondary)]/35 bg-[var(--color-secondary)]/12 text-[var(--color-secondary)]'
                      : 'border-[var(--color-success)]/35 bg-[var(--color-success)]/12 text-[var(--color-success)]'
                    : 'border-line bg-panel text-muted'
                }`}
                aria-hidden="true"
              >
                {openAttendance ? (
                  onBreak ? (
                    <Coffee className="h-6 w-6" />
                  ) : (
                    <Clock className="h-6 w-6" />
                  )
                ) : (
                  <LogIn className="h-6 w-6" />
                )}
              </span>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
                  Estado actual
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-2xl font-semibold leading-none text-ink">
                    {openAttendance
                      ? onBreak
                        ? 'En descanso'
                        : 'De turno'
                      : 'Fuera de turno'}
                  </h2>
                  {openAttendance ? (
                    <Badge tone={onBreak ? 'accent' : 'success'}>
                      {onBreak ? 'Descanso' : 'Activo'}
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-2 text-sm text-muted">
                  {openAttendance
                    ? openAttendance.shift
                      ? `Turno ${openAttendance.shift.startTime}–${openAttendance.shift.endTime}${
                          openAttendance.shift.workArea ? ` · ${openAttendance.shift.workArea.name}` : ''
                        }`
                      : 'Sin turno programado'
                    : canClock
                      ? 'Inicia tu turno para recibir avisos de pedidos.'
                      : 'No tienes permiso para marcar asistencia.'}
                </p>
              </div>
            </div>

            {canClock ? (
              onlyManual ? (
                <p className="max-w-sm rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-300">
                  Este local solo permite marcación manual por un supervisor con permiso de
                  corrección de asistencia.
                </p>
              ) : (
                <div className="flex w-full flex-col gap-3 sm:w-auto sm:items-end">
                  {showMethodSelector ? (
                    <div
                      role="group"
                      aria-label="Método de marcación"
                      className="flex h-10 items-center rounded-xl border border-line bg-canvas p-0.5"
                    >
                      {(['APP', 'QR'] as const).map((option) => (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={method === option}
                          onClick={() => setPreferredMethod(option)}
                          className={`h-9 rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                            method === option
                              ? 'bg-accent text-accent-ink'
                              : 'text-muted hover:text-ink'
                          }`}
                        >
                          {option === 'APP' ? 'App' : 'Código QR'}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {method === 'QR' ? qrInput : null}
                  <div className="flex flex-wrap gap-2 sm:justify-end">
                    {!openAttendance ? (
                      <Button
                        loading={actionMutation.isPending}
                        onClick={() => runClockAction('entrada')}
                      >
                        <LogIn className="h-4 w-4" aria-hidden="true" />
                        Iniciar turno
                      </Button>
                    ) : (
                      <>
                        {onBreak ? (
                          <Button
                            loading={actionMutation.isPending}
                            onClick={() => actionMutation.mutate('descanso-terminar')}
                          >
                            <PlayCircle className="h-4 w-4" aria-hidden="true" />
                            Volver al turno
                          </Button>
                        ) : (
                          <Button
                            variant="secondary"
                            loading={actionMutation.isPending}
                            onClick={() => actionMutation.mutate('descanso-iniciar')}
                          >
                            <Coffee className="h-4 w-4" aria-hidden="true" />
                            Salir a descanso
                          </Button>
                        )}
                        <Button
                          variant="danger"
                          loading={actionMutation.isPending}
                          onClick={() => runClockAction('salida')}
                        >
                          <LogOut className="h-4 w-4" aria-hidden="true" />
                          Terminar turno
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              )
            ) : null}
          </div>

          {openAttendance ? (
            <div className="mt-5 grid gap-3 border-t border-line pt-4 sm:grid-cols-3">
              <div className="flex items-center gap-3 rounded-xl bg-canvas px-3.5 py-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-panel text-accent">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-[11px] uppercase tracking-wide text-muted">Entrada</p>
                  <p className="font-mono text-sm font-semibold text-ink">
                    {formatTime(openAttendance.clockInAt)}
                    <span className="ml-1.5 font-sans text-[11px] font-normal text-muted">
                      {METHOD_LABEL[openAttendance.inMethod] ?? openAttendance.inMethod}
                    </span>
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3 rounded-xl bg-canvas px-3.5 py-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-panel text-[var(--color-secondary)]">
                  <Coffee className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-[11px] uppercase tracking-wide text-muted">Descanso</p>
                  <p className="font-mono text-sm font-semibold text-ink">
                    {lastBreak
                      ? lastBreak.open
                        ? `Desde ${formatTime(lastBreak.startAt)}`
                        : `${lastBreak.durationMinutes ?? 0} min`
                      : 'Sin descansos'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3 rounded-xl bg-canvas px-3.5 py-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-panel text-[var(--color-info)]">
                  <Timer className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-[11px] uppercase tracking-wide text-muted">Trabajado</p>
                  <p className="font-mono text-sm font-semibold text-ink">
                    {formatMinutes(openAttendance.workedMinutes)}
                  </p>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </Card>

      <Card className="mb-4" data-tour="my-attendance-filters">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <p className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted">
              Rango de fechas
            </p>
            <DateRangePicker
              from={from}
              to={to}
              onChange={(next) => {
                setFrom(next.from);
                setTo(next.to);
                setPage(1);
              }}
            />
          </div>
          <div className="w-44">
            <label
              htmlFor="att-status"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted"
            >
              Estado
            </label>
            <Select
              id="att-status"
              className="h-10"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="">Todos</option>
              <option value="OPEN">Abierta</option>
              <option value="CLOSED">Cerrada</option>
              <option value="PENDING_REVIEW">Por revisar</option>
            </Select>
          </div>
          {hasFilters ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setFrom('');
                setTo('');
                setStatus('');
                setPage(1);
              }}
            >
              Limpiar filtros
            </Button>
          ) : null}
        </div>
        {invalidRange ? (
          <p role="alert" className="mt-3 text-sm text-red-300">
            La fecha «Desde» no puede ser posterior a «Hasta».
          </p>
        ) : null}
      </Card>

      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-display flex items-center gap-2 text-base font-semibold text-ink">
          <CalendarDays className="h-4 w-4 text-accent" aria-hidden="true" />
          Últimas marcaciones
        </h2>
        {canList && query.data ? (
          <Badge>
            {total} registro{total === 1 ? '' : 's'}
          </Badge>
        ) : null}
      </div>

      {!canList ? (
        <EmptyState
          title="Sin historial visible"
          description="Tu rol puede marcar asistencia pero no tiene permiso «Ver mi asistencia»."
        />
      ) : null}
      {query.isLoading ? <LoadingBlock /> : null}
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : null}
      {canList && !invalidRange && query.data && items.length === 0 ? (
        <EmptyState
          title={hasFilters ? 'Sin marcaciones con esos filtros' : 'Aún no tienes marcaciones'}
          description={
            hasFilters
              ? 'Prueba con otro rango de fechas o estado.'
              : 'Cuando inicies turno aparecerán aquí.'
          }
        />
      ) : null}

      {canList && items.length > 0 ? (
        <Card className="overflow-hidden p-0" data-tour="my-attendance-history">
          <div className="table-scroll scrollbar-thin min-w-0">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-canvas/50 text-[10px] uppercase tracking-wide text-muted">
                  <th className="px-3 py-2 font-semibold">Fecha</th>
                  <th className="px-3 py-2 font-semibold">Estado</th>
                  <th className="px-3 py-2 font-semibold">Entrada</th>
                  <th className="px-3 py-2 font-semibold">Salida</th>
                  <th className="hidden px-3 py-2 font-semibold sm:table-cell">Descansos</th>
                  <th className="px-3 py-2 text-right font-semibold">Trabajado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((item) => {
                  const date = workDateParts(item.workDate);
                  const statusTone =
                    item.status === 'OPEN'
                      ? 'success'
                      : item.status === 'PENDING_REVIEW'
                        ? 'accent'
                        : 'neutral';
                  return (
                    <tr key={item.id} className="align-top">
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <p className="font-medium capitalize text-ink">
                          {date.weekday} · {item.workDate}
                        </p>
                      </td>
                      <td className="px-3 py-2.5">
                        <Badge tone={statusTone}>{statusLabel(item.status)}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <p className="font-mono text-[11px] text-ink">
                          {formatTime(item.clockInAt)}
                        </p>
                        <p className="text-[11px] text-muted">
                          {METHOD_LABEL[item.inMethod] ?? item.inMethod}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <p className="font-mono text-[11px] text-ink">
                          {item.clockOutAt ? formatTime(item.clockOutAt) : 'En curso'}
                        </p>
                        {item.clockOutAt && item.outMethod ? (
                          <p className="text-[11px] text-muted">
                            {METHOD_LABEL[item.outMethod] ?? item.outMethod}
                          </p>
                        ) : null}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-[11px] text-muted sm:table-cell">
                        {item.breaks.length > 0
                          ? `${item.breaks.length} descanso${item.breaks.length === 1 ? '' : 's'}`
                          : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono font-semibold text-ink">
                        {formatMinutes(item.workedMinutes)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {canList && query.data && total > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs text-muted">
              Mostrando {fromRow}–{toRow} de {total} · página {page} de {totalPages}
            </p>
            <label className="inline-flex items-center gap-2 text-xs text-muted">
              Mostrar
              <Select
                aria-label="Registros por página"
                className="h-8 w-20 py-1 text-xs"
                value={pageSize}
                onChange={(event) => {
                  setPageSize(Number(event.target.value));
                  setPage(1);
                }}
              >
                {[10, 15, 20, 50].map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </Select>
            </label>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              Anterior
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            >
              Siguiente
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
