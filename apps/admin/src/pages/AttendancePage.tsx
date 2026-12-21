import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { PERMISSIONS } from '@vintia/shared';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingBlock,
  PageHeader,
  tableClass,
  tdClass,
  thClass,
} from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { formatTime } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import type { OnDutyResponse, QrCodeResponse } from '../lib/types';

export function AttendancePage(): React.JSX.Element {
  const { can } = usePermissions();
  const canSeeQr = can(PERMISSIONS.asistencia.qrPantalla);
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

  return (
    <div>
      <PageHeader
        title="Personal en turno"
        subtitle="Vista en vivo de quién está trabajando y código QR rotativo para marcar asistencia en el local."
        actions={
          <Button
            variant="secondary"
            size="sm"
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

      <div className="mb-5 grid gap-4 lg:grid-cols-[1fr_320px]" data-tour="attendance-summary">
        <div className="space-y-4">
          {data ? (
            <div className="grid grid-cols-3 gap-3">
              <Card className="p-3">
                <p className="text-xs text-muted">Abiertos</p>
                <p className="mt-1 text-2xl font-semibold">{data.totalOpen}</p>
              </Card>
              <Card className="p-3">
                <p className="text-xs text-muted">De turno</p>
                <p className="mt-1 text-2xl font-semibold text-emerald-300">{data.onDuty}</p>
              </Card>
              <Card className="p-3">
                <p className="text-xs text-muted">En descanso</p>
                <p className="mt-1 text-2xl font-semibold text-amber-300">{data.onBreak}</p>
              </Card>
            </div>
          ) : null}
        </div>

        {canSeeQr ? (
          <Card className="border-amber-500/30 bg-amber-500/5" data-tour="attendance-qr">
            <p className="text-xs uppercase tracking-wide text-amber-300">QR del local</p>
            {qrQuery.isLoading ? <LoadingBlock label="Generando código…" /> : null}
            {qrQuery.isError ? (
              <ErrorState message={errorMessage(qrQuery.error)} onRetry={() => void qrQuery.refetch()} />
            ) : null}
            {qr ? (
              <div className="mt-2 text-center">
                <p className="font-mono text-4xl font-bold tracking-[0.25em] text-ink">{qr.code}</p>
                <p className="mt-2 text-xs text-muted">
                  Rota cada {qr.rotationSeconds} s · válido {qr.validForSeconds} s
                </p>
                <p className="mt-1 text-[11px] text-slate-500">{formatTime(qr.generatedAt)}</p>
              </div>
            ) : null}
          </Card>
        ) : null}
      </div>

      <h2 className="mb-2 text-sm font-semibold text-ink">Asistencias abiertas</h2>
      {onDutyQuery.isLoading ? <LoadingBlock /> : null}
      {onDutyQuery.isError ? (
        <ErrorState
          message={errorMessage(onDutyQuery.error)}
          onRetry={() => void onDutyQuery.refetch()}
        />
      ) : null}
      {data && data.items.length === 0 ? (
        <EmptyState
          title="Nadie está de turno"
          description="Cuando el personal marque su entrada aparecerá aquí en vivo."
        />
      ) : null}
      {data && data.items.length > 0 ? (
        <Card className="overflow-x-auto p-0" data-tour="attendance-list">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Empleado</th>
                <th className={thClass}>Área</th>
                <th className={thClass}>Entrada</th>
                <th className={thClass}>Turno</th>
                <th className={thClass}>Estado</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.attendanceId}>
                  <td className={tdClass}>
                    <p className="font-medium">{item.name}</p>
                    <p className="text-xs text-muted">{item.email}</p>
                  </td>
                  <td className={tdClass}>{item.preparationArea ?? item.shift?.area ?? '—'}</td>
                  <td className={tdClass}>{formatTime(item.clockInAt)}</td>
                  <td className={tdClass}>
                    {item.shift ? `${item.shift.startTime}–${item.shift.endTime}` : 'Sin turno'}
                  </td>
                  <td className={tdClass}>
                    {item.onBreak ? (
                      <Badge tone="accent">En descanso desde {formatTime(item.breakStartedAt)}</Badge>
                    ) : (
                      <Badge tone="success">De turno</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
    </div>
  );
}
