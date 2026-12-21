import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Moon,
  Pencil,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Combobox } from '../components/Combobox';
import { DatePicker } from '../components/DatePicker';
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
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { localToday } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import type { ShiftResponse, UserListResponse } from '../lib/types';

const AREA_LABEL: Record<string, string> = {
  BARRA: 'Barra',
  COCINA: 'Cocina',
};

function parseDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1, 12);
}

function toDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(value: string, days: number): string {
  const date = parseDate(value);
  date.setDate(date.getDate() + days);
  return toDateKey(date);
}

function startOfWeek(value: string): string {
  const date = parseDate(value);
  const day = date.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  date.setDate(date.getDate() + diff);
  return toDateKey(date);
}

function formatWeekRange(start: string, end: string): string {
  const startDate = parseDate(start);
  const endDate = parseDate(end);
  const sameMonth = startDate.getMonth() === endDate.getMonth();
  const dayFormat = new Intl.DateTimeFormat('es-PE', { day: 'numeric' });
  const monthFormat = new Intl.DateTimeFormat('es-PE', { month: 'short' });
  const year = endDate.getFullYear();
  const startLabel = sameMonth
    ? dayFormat.format(startDate)
    : `${dayFormat.format(startDate)} ${monthFormat.format(startDate).replace('.', '')}`;
  const endLabel = `${dayFormat.format(endDate)} ${monthFormat
    .format(endDate)
    .replace('.', '')} ${year}`;
  return `${startLabel} – ${endLabel}`;
}

function dayHeader(value: string): { weekday: string; day: string; month: string } {
  const date = parseDate(value);
  return {
    weekday: new Intl.DateTimeFormat('es-PE', { weekday: 'short' })
      .format(date)
      .replace('.', ''),
    day: new Intl.DateTimeFormat('es-PE', { day: '2-digit' }).format(date),
    month: new Intl.DateTimeFormat('es-PE', { month: 'short' })
      .format(date)
      .replace('.', '')
      .toUpperCase(),
  };
}

export function ShiftsPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canListUsers = can('usuarios.ver');
  const today = localToday();
  const [weekStart, setWeekStart] = useState(() => startOfWeek(today));
  const [areaFilter, setAreaFilter] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ShiftResponse | null>(null);
  const [userId, setUserId] = useState('');
  const [workDate, setWorkDate] = useState(today);
  const [startTime, setStartTime] = useState('18:00');
  const [endTime, setEndTime] = useState('02:00');
  const [area, setArea] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const weekEnd = addDays(weekStart, 6);

  const shiftsQuery = useQuery({
    queryKey: ['shifts', weekStart],
    queryFn: () =>
      api<ShiftResponse[]>(`/turnos?from=${weekStart}&to=${weekEnd}`),
  });
  const usersQuery = useQuery({
    queryKey: ['users', 'for-shifts'],
    queryFn: () => api<UserListResponse>('/usuarios?page=1&pageSize=100&isActive=true'),
    enabled: canListUsers,
  });

  const openCreate = (): void => {
    setEditing(null);
    setUserId('');
    setWorkDate(today >= weekStart && today <= weekEnd ? today : weekStart);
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
  const allShifts = shiftsQuery.data ?? [];
  const shifts = allShifts.filter((shift) => {
    if (!areaFilter) return true;
    if (areaFilter === 'NONE') return shift.area === null;
    return shift.area === areaFilter;
  });
  const days = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
  const uniqueStaff = new Set(allShifts.map((shift) => shift.userId)).size;
  const linkedAttendances = allShifts.reduce((sum, shift) => sum + shift.attendanceCount, 0);
  const isCurrentWeek = today >= weekStart && today <= weekEnd;

  return (
    <div>
      <PageHeader
        title="Programación de turnos"
        subtitle="Turnos del personal por semana."
        actions={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Nuevo turno
          </Button>
        }
      />

      <Card className="mb-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label
                htmlFor="shift-week-from"
                className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted"
              >
                Desde
              </label>
              <DatePicker
                id="shift-week-from"
                className="w-44"
                value={weekStart}
                onChange={(event) => {
                  if (event.target.value) setWeekStart(startOfWeek(event.target.value));
                }}
              />
            </div>
            <div>
              <label
                htmlFor="shift-week-to"
                className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted"
              >
                Hasta
              </label>
              <DatePicker
                id="shift-week-to"
                className="w-44"
                value={weekEnd}
                onChange={(event) => {
                  if (event.target.value) setWeekStart(startOfWeek(event.target.value));
                }}
              />
            </div>
            <div className="w-44">
              <label
                htmlFor="shift-area-filter"
                className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-muted"
              >
                Área
              </label>
              <Select
                id="shift-area-filter"
                value={areaFilter}
                onChange={(event) => setAreaFilter(event.target.value)}
              >
                <option value="">Todas</option>
                <option value="BARRA">Barra</option>
                <option value="COCINA">Cocina</option>
                <option value="NONE">Sin área</option>
              </Select>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              aria-label="Semana anterior"
              onClick={() => setWeekStart(addDays(weekStart, -7))}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </Button>
            <span className="font-display min-w-[11rem] px-2 text-center text-sm font-semibold text-ink">
              {formatWeekRange(weekStart, weekEnd)}
            </span>
            <Button
              variant="secondary"
              size="sm"
              aria-label="Semana siguiente"
              onClick={() => setWeekStart(addDays(weekStart, 7))}
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
            {!isCurrentWeek ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setWeekStart(startOfWeek(today))}
              >
                Hoy
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Card className="p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] uppercase tracking-wide text-muted">Turnos</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-ink">
                {allShifts.length}
              </p>
            </div>
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-panel text-accent">
              <CalendarDays className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] uppercase tracking-wide text-muted">Personal</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-ink">{uniqueStaff}</p>
            </div>
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-panel text-accent">
              <Users className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] uppercase tracking-wide text-muted">
                Asistencias vinculadas
              </p>
              <p className="mt-1 font-mono text-2xl font-semibold text-ink">
                {linkedAttendances}
              </p>
            </div>
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-panel text-accent">
              <Clock className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
        </Card>
      </div>

      {shiftsQuery.isLoading ? <LoadingBlock /> : null}
      {shiftsQuery.isError ? (
        <ErrorState
          message={errorMessage(shiftsQuery.error)}
          onRetry={() => void shiftsQuery.refetch()}
        />
      ) : null}
      {shiftsQuery.data && allShifts.length === 0 ? (
        <EmptyState
          title="Sin turnos esta semana"
          description="Crea el primer turno para que el personal sepa cuándo trabajar."
          action={
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Nuevo turno
            </Button>
          }
        />
      ) : null}
      {shiftsQuery.data && allShifts.length > 0 && shifts.length === 0 ? (
        <EmptyState
          title="Sin turnos con ese filtro"
          description="Prueba con otra área o cambia de semana."
        />
      ) : null}

      {shiftsQuery.data && allShifts.length > 0 && shifts.length > 0 ? (
        <div
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-7"
          data-tour="shifts-list"
        >
          {days.map((dayKey) => {
            const header = dayHeader(dayKey);
            const isToday = dayKey === today;
            const dayShifts = shifts.filter((shift) => shift.workDate === dayKey);
            return (
              <section
                key={dayKey}
                className={`flex min-h-44 flex-col rounded-xl border p-2.5 ${
                  isToday ? 'border-accent/50 bg-accent/[0.05]' : 'border-line bg-surface'
                }`}
                aria-label={`Turnos del ${dayKey}`}
              >
                <header className="mb-2.5 flex items-center justify-between gap-2 px-0.5">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">
                      {header.weekday}
                    </p>
                    <p className="font-mono text-lg font-semibold leading-none text-ink">
                      {header.day}
                      <span className="ml-1 text-[10px] font-normal text-muted">
                        {header.month}
                      </span>
                    </p>
                  </div>
                  {isToday ? <Badge tone="accent">Hoy</Badge> : null}
                </header>

                {dayShifts.length === 0 ? (
                  <p className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-line/80 px-2 py-4 text-center text-[11px] text-muted">
                    Sin turnos
                  </p>
                ) : (
                  <div className="space-y-2">
                    {dayShifts.map((shift) => (
                      <article
                        key={shift.id}
                        className="rounded-lg border border-line bg-canvas/60 p-2.5"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-xs font-semibold text-ink">
                            {shift.startTime}–{shift.endTime}
                          </span>
                          {shift.crossesMidnight ? (
                            <Moon className="h-3.5 w-3.5 text-[var(--color-info)]" aria-label="Cruza medianoche">
                              <title>Cruza medianoche</title>
                            </Moon>
                          ) : null}
                        </div>
                        <p className="mt-1 truncate text-sm font-medium text-ink" title={shift.user.name}>
                          {shift.user.name}
                        </p>
                        <p className="truncate text-[11px] text-muted" title={shift.user.email}>
                          {shift.user.email}
                        </p>
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <Badge tone={shift.area ? 'info' : 'neutral'}>
                            {shift.area ? (AREA_LABEL[shift.area] ?? shift.area) : 'Sin área'}
                          </Badge>
                          <span className="text-[10px] text-muted">
                            {shift.attendanceCount} asist.
                          </span>
                        </div>
                        <div className="mt-2 flex items-center gap-1 border-t border-line pt-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            className="h-7 flex-1 px-1.5"
                            aria-label={`Editar turno de ${shift.user.name}`}
                            onClick={() => openEdit(shift)}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="danger"
                            size="sm"
                            className="h-7 flex-1 px-1.5"
                            aria-label={`Eliminar turno de ${shift.user.name}`}
                            onClick={() => onDelete(shift)}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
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
              <Combobox
                id="shift-user"
                aria-label="Empleado"
                value={userId}
                onChange={setUserId}
                placeholder="Buscar y seleccionar empleado…"
                searchPlaceholder="Buscar por nombre o correo…"
                options={users.map((user) => ({
                  value: String(user.id),
                  label: user.name,
                  description: user.email,
                  keywords: user.email,
                }))}
              />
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
            <DatePicker
              id="shift-date"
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
