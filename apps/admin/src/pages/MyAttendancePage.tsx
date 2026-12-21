import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Coffee, LogIn, LogOut, PlayCircle } from 'lucide-react';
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
  tableClass,
  tdClass,
  thClass,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { useAuthStore } from '../lib/auth-store';
import { formatDateTime, formatMinutes, formatTime } from '../lib/format';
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
  const canList = can(PERMISSIONS.asistencia.verPropia);
  const canClock = can(PERMISSIONS.asistencia.marcar);

  const query = useQuery({
    queryKey: ['attendance', 'mine'],
    queryFn: () => api<AttendanceListResponse>('/asistencia/mia?page=1&pageSize=10'),
    enabled: canList,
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
  const openAttendance = items.find((item) => item.status === 'OPEN') ?? null;
  const onBreak = openAttendance?.breaks.some((item) => item.open) ?? false;
  const showMethodSelector = canClock && canUseQr && canUseApp;
  const onlyManual = canClock && !canUseApp && !canUseQr;

  return (
    <div>
      <PageHeader
        title="Mi asistencia"
        subtitle="Marca tu entrada, descansos y salida. Solo el personal de turno recibe avisos de pedidos."
      />

      <Card className="mb-5" data-tour="my-attendance-actions">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-wide text-muted">Estado actual</p>
            {openAttendance ? (
              <div className="mt-1 space-y-1">
                <p className="flex items-center gap-2 text-lg font-semibold">
                  {onBreak ? 'En descanso' : 'De turno'}
                  <Badge tone={onBreak ? 'accent' : 'success'}>{onBreak ? 'Descanso' : 'Activo'}</Badge>
                </p>
                <p className="text-sm text-muted">
                  Entrada: {formatTime(openAttendance.clockInAt)} · Turno:{' '}
                  {openAttendance.shift
                    ? `${openAttendance.shift.startTime}–${openAttendance.shift.endTime}`
                    : 'sin turno programado'}
                </p>
              </div>
            ) : (
              <p className="mt-1 text-lg font-semibold text-muted">Fuera de turno</p>
            )}
          </div>
          {canClock ? (
            onlyManual ? (
              <p className="max-w-xs text-xs text-amber-300">
                Este local solo permite marcación manual por un supervisor con permiso de
                corrección de asistencia.
              </p>
            ) : (
              <div className="flex flex-col gap-2 sm:items-end">
                {showMethodSelector ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="w-36">
                      <Select
                        aria-label="Método de marcación"
                        value={method}
                        onChange={(event) =>
                          setPreferredMethod(event.target.value as 'APP' | 'QR')
                        }
                      >
                        <option value="APP">App</option>
                        <option value="QR">Código QR</option>
                      </Select>
                    </div>
                    {method === 'QR' ? (
                      <div className="w-36">
                        <Input
                          aria-label="Código QR del local"
                          inputMode="numeric"
                          maxLength={6}
                          placeholder="6 dígitos"
                          value={qrCode}
                          className="text-center font-mono tracking-[0.25em]"
                          onChange={(event) =>
                            setQrCode(event.target.value.replace(/\D/g, '').slice(0, 6))
                          }
                        />
                      </div>
                    ) : null}
                  </div>
                ) : canUseQr ? (
                  <div className="w-40">
                    <Input
                      aria-label="Código QR del local"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="Código QR (6 dígitos)"
                      value={qrCode}
                      className="text-center font-mono tracking-[0.25em]"
                      onChange={(event) =>
                        setQrCode(event.target.value.replace(/\D/g, '').slice(0, 6))
                      }
                    />
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-2">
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
          ) : (
            <p className="text-xs text-muted">No tienes permiso para marcar asistencia.</p>
          )}
        </div>
      </Card>

      <h2 className="mb-2 text-sm font-semibold text-ink">Últimas marcaciones</h2>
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
      {canList && query.data && items.length === 0 ? (
        <EmptyState title="Aún no tienes marcaciones" description="Cuando inicies turno aparecerán aquí." />
      ) : null}
      {canList && items.length > 0 ? (
        <Card className="overflow-x-auto p-0" data-tour="my-attendance-history">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Día</th>
                <th className={thClass}>Entrada</th>
                <th className={thClass}>Salida</th>
                <th className={thClass}>Descansos</th>
                <th className={thClass}>Trabajado</th>
                <th className={thClass}>Estado</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td className={tdClass}>{item.workDate}</td>
                  <td className={tdClass}>
                    {formatTime(item.clockInAt)}
                    <span className="ml-1 text-xs text-muted">({item.inMethod})</span>
                  </td>
                  <td className={tdClass}>
                    {item.clockOutAt ? (
                      <>
                        {formatTime(item.clockOutAt)}
                        <span className="ml-1 text-xs text-muted">({item.outMethod ?? '—'})</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className={tdClass}>
                    {item.breaks.length > 0
                      ? item.breaks
                          .map((b) => `${formatTime(b.startAt)}–${b.endAt ? formatTime(b.endAt) : 'abierto'}`)
                          .join(', ')
                      : '—'}
                  </td>
                  <td className={tdClass}>{formatMinutes(item.workedMinutes)}</td>
                  <td className={tdClass}>
                    <Badge
                      tone={
                        item.status === 'OPEN'
                          ? 'success'
                          : item.status === 'PENDING_REVIEW'
                            ? 'accent'
                            : 'neutral'
                      }
                    >
                      {item.status === 'OPEN'
                        ? 'Abierta'
                        : item.status === 'PENDING_REVIEW'
                          ? 'Por revisar'
                          : 'Cerrada'}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
      {openAttendance ? (
        <p className="mt-3 text-xs text-muted">
          Entrada registrada el {formatDateTime(openAttendance.clockInAt)}.
        </p>
      ) : null}
    </div>
  );
}
