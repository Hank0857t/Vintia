import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
  tableClass,
  tdClass,
  thClass,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { localToday } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import type { ShiftResponse, UserListResponse } from '../lib/types';

export function ShiftsPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canListUsers = can('usuarios.ver');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ShiftResponse | null>(null);
  const [userId, setUserId] = useState('');
  const [workDate, setWorkDate] = useState(localToday());
  const [startTime, setStartTime] = useState('18:00');
  const [endTime, setEndTime] = useState('02:00');
  const [area, setArea] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const shiftsQuery = useQuery({
    queryKey: ['shifts'],
    queryFn: () => api<ShiftResponse[]>('/turnos'),
  });
  const usersQuery = useQuery({
    queryKey: ['users', 'for-shifts'],
    queryFn: () => api<UserListResponse>('/usuarios?page=1&pageSize=100&isActive=true'),
    enabled: canListUsers,
  });

  const openCreate = (): void => {
    setEditing(null);
    setUserId('');
    setWorkDate(localToday());
    setStartTime('18:00');
    setEndTime('02:00');
    setArea('');
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (shift: ShiftResponse): void => {
    setEditing(shift);
    setUserId(String(shift.userId));
    setWorkDate(shift.workDate);
    setStartTime(shift.startTime);
    setEndTime(shift.endTime);
    setArea(shift.area ?? '');
    setFormError(null);
    setDialogOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      const numericUser = Number(userId);
      if (!Number.isInteger(numericUser) || numericUser <= 0) {
        throw new Error('Selecciona un empleado.');
      }
      const body = {
        userId: numericUser,
        workDate,
        startTime,
        endTime,
        area: area === '' ? null : area,
      };
      if (editing) {
        return api<ShiftResponse>(`/turnos/${editing.id}`, {
          method: 'PATCH',
          body,
          idem: newIdempotencyKey(),
        });
      }
      return api<ShiftResponse>('/turnos', {
        method: 'POST',
        body,
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success(editing ? 'Turno actualizado' : 'Turno creado');
      setDialogOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['shifts'] });
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      api<{ success: true }>(`/turnos/${id}`, {
        method: 'DELETE',
        idem: newIdempotencyKey(),
      }),
    onSuccess: () => {
      toast.success('Turno eliminado');
      void queryClient.invalidateQueries({ queryKey: ['shifts'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const onDelete = (shift: ShiftResponse): void => {
    if (window.confirm(`¿Eliminar el turno de ${shift.user.name} del ${shift.workDate}?`)) {
      deleteMutation.mutate(shift.id);
    }
  };

  const users = usersQuery.data?.items ?? [];

  return (
    <div>
      <PageHeader
        title="Programación de turnos"
        subtitle="Turnos del personal por día de negocio (hora de America/Lima)."
        actions={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Nuevo turno
          </Button>
        }
      />

      {shiftsQuery.isLoading ? <LoadingBlock /> : null}
      {shiftsQuery.isError ? (
        <ErrorState
          message={errorMessage(shiftsQuery.error)}
          onRetry={() => void shiftsQuery.refetch()}
        />
      ) : null}
      {shiftsQuery.data && shiftsQuery.data.length === 0 ? (
        <EmptyState
          title="Sin turnos programados"
          description="Crea el primer turno para que el personal sepa cuándo trabajar."
          action={
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Nuevo turno
            </Button>
          }
        />
      ) : null}
      {shiftsQuery.data && shiftsQuery.data.length > 0 ? (
        <Card className="overflow-x-auto p-0" data-tour="shifts-list">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Fecha</th>
                <th className={thClass}>Empleado</th>
                <th className={thClass}>Horario</th>
                <th className={thClass}>Área</th>
                <th className={thClass}>Asistencias</th>
                <th className={thClass}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {shiftsQuery.data.map((shift) => (
                <tr key={shift.id}>
                  <td className={tdClass}>{shift.workDate}</td>
                  <td className={tdClass}>
                    <p className="font-medium">{shift.user.name}</p>
                    <p className="text-xs text-muted">{shift.user.email}</p>
                  </td>
                  <td className={tdClass}>
                    {shift.startTime}–{shift.endTime}{' '}
                    {shift.crossesMidnight ? <Badge tone="info">Cruza medianoche</Badge> : null}
                  </td>
                  <td className={tdClass}>{shift.area ?? '—'}</td>
                  <td className={tdClass}>{shift.attendanceCount}</td>
                  <td className={tdClass}>
                    <div className="flex flex-wrap gap-1.5">
                      <Button variant="secondary" size="sm" onClick={() => openEdit(shift)}>
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        Editar
                      </Button>
                      <Button variant="danger" size="sm" onClick={() => onDelete(shift)}>
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Eliminar
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}

      <Dialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title={editing ? 'Editar turno' : 'Nuevo turno'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialogOpen(false)}>
              Cancelar
            </Button>
            <Button loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              Guardar turno
            </Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Empleado" htmlFor="shift-user" className="sm:col-span-2">
            {canListUsers && users.length > 0 ? (
              <Select
                id="shift-user"
                value={userId}
                onChange={(event) => setUserId(event.target.value)}
              >
                <option value="">Selecciona un empleado…</option>
                {users.map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.name} ({user.email})
                  </option>
                ))}
              </Select>
            ) : (
              <Input
                id="shift-user"
                type="number"
                min={1}
                placeholder="ID del empleado"
                value={userId}
                onChange={(event) => setUserId(event.target.value)}
              />
            )}
          </Field>
          <Field label="Fecha (día de negocio)" htmlFor="shift-date">
            <Input
              id="shift-date"
              type="date"
              value={workDate}
              onChange={(event) => setWorkDate(event.target.value)}
            />
          </Field>
          <Field label="Área">
            <Select value={area} onChange={(event) => setArea(event.target.value)}>
              <option value="">Sin área</option>
              <option value="BARRA">Barra</option>
              <option value="COCINA">Cocina</option>
            </Select>
          </Field>
          <Field label="Inicio" htmlFor="shift-start">
            <Input
              id="shift-start"
              type="time"
              value={startTime}
              onChange={(event) => setStartTime(event.target.value)}
            />
          </Field>
          <Field label="Fin" htmlFor="shift-end" hint="Si es menor o igual al inicio, cruza medianoche.">
            <Input
              id="shift-end"
              type="time"
              value={endTime}
              onChange={(event) => setEndTime(event.target.value)}
            />
          </Field>
          {editing && editing.attendanceCount > 0 ? (
            <p className="text-xs text-amber-300 sm:col-span-2">
              Este turno ya tiene asistencias: solo podrás cambiar el área.
            </p>
          ) : null}
          {formError ? (
            <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200 sm:col-span-2">
              {formError}
            </p>
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}
