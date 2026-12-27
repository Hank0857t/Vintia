import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  PERMISSIONS,
  type AttendanceActionInput,
  type AttendanceExportQuery,
  type AttendanceListQuery,
  type AttendanceReportQuery,
  type CorrectAttendanceInput,
} from '@vintia/shared';
import type { AttendanceStatus, WorkAreaRef } from '@vintia/shared';
import { can, type AuthUser, type RequestMeta } from '../common/auth/auth-user';
import {
  DOMAIN_EVENTS,
  type AttendanceDutyChangedEvent,
} from '../common/events/domain-events';
import { ActivityService } from '../activity/activity.service';
import { CSV_MAX_ROWS, csvCell, csvDocument } from '../common/csv';
import { lockShiftUser } from '../common/prisma-locks';
import { PrismaService } from '../prisma/prisma.service';
import { AttendanceQrService } from './attendance-qr.service';
import {
  addDaysDateOnly,
  addMinutes,
  dateOnlyToDbDate,
  dbDateToDateOnly,
  formatInTimezone,
  localDateOnly,
  localDateTimeToUtc,
  shiftWindow,
  subtractDaysDateOnly,
} from './time.utils';
import { OutboxService } from '../common/outbox/outbox.service';

/** Namespace de los locks de transacción por empleado (evita asistencias abiertas duplicadas). */
const ATTENDANCE_LOCK_NS = 4101;

/**
 * Toma un lock de transacción por empleado. Los parámetros se castean a `int`
 * porque Prisma envía los números como `bigint` y PostgreSQL no tiene la
 * sobrecarga `pg_advisory_xact_lock(bigint, bigint)`.
 */
async function lockAttendanceUser(
  tx: Prisma.TransactionClient,
  userId: number,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ATTENDANCE_LOCK_NS}::int, ${userId}::int)`;
}

/** Minutos de anticipación con los que se puede iniciar un turno y quedar ligado al turno programado. */
const EARLY_CLOCK_IN_MINUTES = 120;

export interface AttendanceBreakResponse {
  id: number;
  startAt: Date;
  endAt: Date | null;
  durationMinutes: number | null;
  open: boolean;
}

export interface AttendanceResponse {
  id: number;
  userId: number;
  user: { id: number; name: string; email: string };
  branchId: number;
  workDate: string;
  clockInAt: Date;
  clockOutAt: Date | null;
  status: AttendanceStatus;
  inMethod: 'APP' | 'QR' | 'MANUAL' | 'AUTO';
  outMethod: 'APP' | 'QR' | 'MANUAL' | 'AUTO' | null;
  shiftId: number | null;
  shift: { id: number; startTime: string; endTime: string; workArea: WorkAreaRef | null } | null;
  breaks: AttendanceBreakResponse[];
  workedMinutes: number;
  correctedById: number | null;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AttendanceListResponse {
  items: AttendanceResponse[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface OnDutyItem {
  attendanceId: number;
  userId: number;
  name: string;
  email: string;
  workArea: WorkAreaRef | null;
  clockInAt: Date;
  shift: { id: number; startTime: string; endTime: string; workArea: WorkAreaRef | null } | null;
  /** `true` si tiene asistencia abierta y ningún descanso en curso. */
  onDuty: boolean;
  /** `true` si está en descanso (sigue con asistencia abierta, pero no recibe avisos). */
  onBreak: boolean;
  breakStartedAt: Date | null;
}

export interface OnDutyResponse {
  generatedAt: string;
  timezone: string;
  totalOpen: number;
  onDuty: number;
  onBreak: number;
  items: OnDutyItem[];
}

export interface AttendanceReportUser {
  user: { id: number; name: string; email: string; role: string | null };
  scheduledShifts: number;
  absences: number;
  lateArrivals: number;
  lateMinutes: number;
  workedMinutes: number;
  pendingReview: number;
  open: number;
  attendances: number;
}

export interface AttendanceReportResponse {
  from: string;
  to: string;
  timezone: string;
  generatedAt: string;
  totals: {
    scheduledShifts: number;
    absences: number;
    lateArrivals: number;
    lateMinutes: number;
    workedMinutes: number;
    pendingReview: number;
    open: number;
    attendances: number;
  };
  users: AttendanceReportUser[];
}

export interface AttendanceCsvResponse {
  filename: string;
  content: string;
  /** `true` si la exportación se cortó en el límite de filas. */
  truncated: boolean;
}

const attendanceInclude = {
  user: { select: { id: true, name: true, email: true } },
  shift: {
    select: {
      id: true,
      startTime: true,
      endTime: true,
      workArea: { select: { id: true, name: true } },
    },
  },
  breaks: {
    select: { id: true, startAt: true, endAt: true },
    orderBy: { startAt: 'asc' },
  },
} satisfies Prisma.AttendanceInclude;

type AttendanceWithRelations = Prisma.AttendanceGetPayload<{
  include: typeof attendanceInclude;
}>;

interface AttendanceFilters {
  from?: string;
  to?: string;
  userId?: number;
  status?: AttendanceStatus;
}

function appendNote(existing: string | null, text: string): string {
  return existing ? `${existing} | ${text}` : text;
}

/**
 * Asistencia y turnos: marcación, descansos, cierre automático, correcciones,
 * quién está de turno, reporte y exportación.
 *
 * Todas las acciones que modifican asistencia escriben su registro en
 * `ActivityLog` dentro de la misma transacción que el cambio.
 */
@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly qrService: AttendanceQrService,
    private readonly outbox: OutboxService,
  ) {}

  // ------------------------------------------------------------------
  // Marcación: iniciar turno, descanso, volver y terminar turno
  // ------------------------------------------------------------------

  async clockIn(
    action: AttendanceActionInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<AttendanceResponse> {
    const resolved = await this.resolveClockAction(action, actor);
    const branch = await this.getBranch(actor.branchId);
    const now = new Date();
    const today = localDateOnly(now, branch.timezone);

    const attendance = await this.prisma.$transaction(async (tx) => {
      await lockAttendanceUser(tx, resolved.targetUserId);
      // Mismo lock que usa la programación de turnos al editar/borrar turnos.
      await lockShiftUser(tx, resolved.targetUserId);

      const open = await tx.attendance.findFirst({
        where: { userId: resolved.targetUserId, status: 'OPEN' },
        select: { id: true },
      });
      if (open) {
        throw new ConflictException(
          resolved.targetUserId === actor.id
            ? 'Ya tienes un turno abierto. Termina tu turno antes de iniciar otro.'
            : 'El usuario ya tiene un turno abierto.',
        );
      }

      // Buscar un turno programado vigente (puede haber empezado el día anterior y cruzar medianoche).
      const candidates = await tx.workShift.findMany({
        where: {
          branchId: branch.id,
          userId: resolved.targetUserId,
          workDate: {
            gte: dateOnlyToDbDate(subtractDaysDateOnly(today, 1)),
            lte: dateOnlyToDbDate(addDaysDateOnly(today, 1)),
          },
        },
        select: { id: true, workDate: true, startTime: true, endTime: true },
      });

      let matchedShiftId: number | null = null;
      let matchedWorkDate: Date | null = null;
      let bestDistanceMs = Number.POSITIVE_INFINITY;
      const nowMs = now.getTime();

      for (const shift of candidates) {
        const window = shiftWindow(
          dbDateToDateOnly(shift.workDate),
          shift.startTime,
          shift.endTime,
          branch.timezone,
        );
        const earliestMs = window.start.getTime() - EARLY_CLOCK_IN_MINUTES * 60_000;
        if (nowMs >= earliestMs && nowMs <= window.end.getTime()) {
          const distance = Math.abs(nowMs - window.start.getTime());
          if (distance < bestDistanceMs) {
            bestDistanceMs = distance;
            matchedShiftId = shift.id;
            matchedWorkDate = shift.workDate;
          }
        }
      }

      const workDate = matchedWorkDate ?? dateOnlyToDbDate(today);

      const created = await tx.attendance.create({
        data: {
          branchId: branch.id,
          userId: resolved.targetUserId,
          shiftId: matchedShiftId,
          workDate,
          clockInAt: now,
          status: 'OPEN',
          inMethod: resolved.method,
          note: resolved.note,
        },
        include: attendanceInclude,
      });

      const isManualForOther = resolved.method === 'MANUAL' && resolved.targetUserId !== actor.id;
      await this.activity.record(
        {
          branchId: branch.id,
          actorType: 'USER',
          actorId: String(actor.id),
          actorName: actor.name,
          action: isManualForOther ? 'attendance.manual_clock_in' : 'attendance.clock_in',
          entityType: 'Attendance',
          entityId: String(created.id),
          metadata: {
            userId: resolved.targetUserId,
            method: resolved.method,
            shiftId: matchedShiftId,
            workDate: dbDateToDateOnly(workDate),
            note: resolved.note,
            registeredBy: isManualForOther ? actor.id : null,
          },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );

      await this.emitDutyChanged(tx, branch.id, resolved.targetUserId, true, 'clock_in', now);
      return created;
    });

    return this.toAttendanceResponse(attendance, now);
  }

  async startBreak(actor: AuthUser, meta: RequestMeta): Promise<AttendanceResponse> {
    const now = new Date();

    const attendance = await this.prisma.$transaction(async (tx) => {
      await lockAttendanceUser(tx, actor.id);

      const current = await tx.attendance.findFirst({
        where: { userId: actor.id, branchId: actor.branchId, status: 'OPEN' },
        include: attendanceInclude,
      });
      if (!current) {
        throw new ConflictException('No tienes un turno abierto. Inicia tu turno primero.');
      }
      if (current.breaks.some((b) => b.endAt === null)) {
        throw new ConflictException('Ya tienes un descanso en curso.');
      }

      const createdBreak = await tx.attendanceBreak.create({
        data: { attendanceId: current.id, startAt: now },
        select: { id: true },
      });

      await this.activity.record(
        {
          branchId: current.branchId,
          actorType: 'USER',
          actorId: String(actor.id),
          actorName: actor.name,
          action: 'attendance.break_started',
          entityType: 'AttendanceBreak',
          entityId: String(createdBreak.id),
          metadata: {
            attendanceId: current.id,
            userId: actor.id,
            startAt: now.toISOString(),
          },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );

      const attendance = await tx.attendance.findUniqueOrThrow({
        where: { id: current.id },
        include: attendanceInclude,
      });
      await this.emitDutyChanged(tx, attendance.branchId, actor.id, false, 'break_started', now);
      return attendance;
    });

    // Mientras está en descanso no debe recibir avisos de pedidos.
    return this.toAttendanceResponse(attendance, now);
  }

  async endBreak(actor: AuthUser, meta: RequestMeta): Promise<AttendanceResponse> {
    const now = new Date();

    const attendance = await this.prisma.$transaction(async (tx) => {
      await lockAttendanceUser(tx, actor.id);

      const current = await tx.attendance.findFirst({
        where: { userId: actor.id, branchId: actor.branchId, status: 'OPEN' },
        include: attendanceInclude,
      });
      if (!current) {
        throw new ConflictException('No tienes un turno abierto.');
      }
      const openBreak = current.breaks.find((b) => b.endAt === null);
      if (!openBreak) {
        throw new ConflictException('No tienes un descanso en curso.');
      }

      await tx.attendanceBreak.update({
        where: { id: openBreak.id },
        data: { endAt: now },
      });

      await this.activity.record(
        {
          branchId: current.branchId,
          actorType: 'USER',
          actorId: String(actor.id),
          actorName: actor.name,
          action: 'attendance.break_ended',
          entityType: 'AttendanceBreak',
          entityId: String(openBreak.id),
          metadata: {
            attendanceId: current.id,
            userId: actor.id,
            startAt: openBreak.startAt.toISOString(),
            endAt: now.toISOString(),
            durationMinutes: Math.max(
              0,
              Math.round((now.getTime() - openBreak.startAt.getTime()) / 60_000),
            ),
          },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );

      const attendance = await tx.attendance.findUniqueOrThrow({
        where: { id: current.id },
        include: attendanceInclude,
      });
      await this.emitDutyChanged(tx, attendance.branchId, actor.id, true, 'break_ended', now);
      return attendance;
    });

    // Al volver del descanso vuelve a recibir avisos de pedidos.
    return this.toAttendanceResponse(attendance, now);
  }

  async clockOut(
    action: AttendanceActionInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<AttendanceResponse> {
    const resolved = await this.resolveClockAction(action, actor);
    const now = new Date();

    const attendance = await this.prisma.$transaction(async (tx) => {
      await lockAttendanceUser(tx, resolved.targetUserId);

      const current = await tx.attendance.findFirst({
        where: { userId: resolved.targetUserId, branchId: actor.branchId, status: 'OPEN' },
        include: attendanceInclude,
      });
      if (!current) {
        throw new ConflictException(
          resolved.targetUserId === actor.id
            ? 'No tienes un turno abierto.'
            : 'El usuario no tiene un turno abierto.',
        );
      }

      // Si quedó un descanso abierto, se cierra con la salida para no dejar datos inconsistentes.
      const closedBreakIds: number[] = [];
      for (const item of current.breaks) {
        if (item.endAt === null) {
          await tx.attendanceBreak.update({
            where: { id: item.id },
            data: { endAt: now },
          });
          closedBreakIds.push(item.id);
        }
      }

      await tx.attendance.update({
        where: { id: current.id },
        data: {
          clockOutAt: now,
          status: 'CLOSED',
          outMethod: resolved.method,
          note: resolved.note ? appendNote(current.note, resolved.note) : current.note,
        },
      });

      const isManualForOther = resolved.method === 'MANUAL' && resolved.targetUserId !== actor.id;
      await this.activity.record(
        {
          branchId: current.branchId,
          actorType: 'USER',
          actorId: String(actor.id),
          actorName: actor.name,
          action: isManualForOther ? 'attendance.manual_clock_out' : 'attendance.clock_out',
          entityType: 'Attendance',
          entityId: String(current.id),
          metadata: {
            userId: resolved.targetUserId,
            method: resolved.method,
            note: resolved.note,
            closedBreakIds,
            registeredBy: isManualForOther ? actor.id : null,
          },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );

      const attendance = await tx.attendance.findUniqueOrThrow({
        where: { id: current.id },
        include: attendanceInclude,
      });
      await this.emitDutyChanged(tx, attendance.branchId, resolved.targetUserId, false, 'clock_out', now);
      return attendance;
    });

    // Al terminar turno se desactivan sus avisos (sin borrar sus suscripciones Push).
    return this.toAttendanceResponse(attendance, now);
  }

  /**
   * Cierre automático: si un empleado olvidó marcar salida, al vencer el turno
   * programado más la tolerancia del local se cierra la asistencia a la hora
   * de fin del turno y se deja en `PENDING_REVIEW` para revisión del supervisor.
   * Las asistencias sin turno programado (respaldo) se cierran al final del día
   * de negocio + tolerancia con el mismo estado para que no queden abiertas para siempre.
   * Lo ejecuta `AttendanceScheduler` cada minuto (también se puede invocar en pruebas).
   */
  async autoCloseExpiredAttendances(now: Date = new Date(), branchId?: number): Promise<number> {
    const candidates = await this.prisma.attendance.findMany({
      where: {
        status: 'OPEN',
        ...(branchId !== undefined ? { branchId } : {}),
      },
      select: {
        id: true,
        branchId: true,
        userId: true,
        workDate: true,
        note: true,
        branch: { select: { timezone: true } },
        shift: {
          select: { id: true, workDate: true, startTime: true, endTime: true },
        },
        breaks: {
          where: { endAt: null },
          select: { id: true, startAt: true },
        },
      },
    });
    if (candidates.length === 0) return 0;

    const toleranceByBranch = new Map<number, number>();
    let closedCount = 0;

    for (const candidate of candidates) {
      let tolerance = toleranceByBranch.get(candidate.branchId);
      if (tolerance === undefined) {
        const settings = await this.prisma.localSettings.findUnique({
          where: { branchId: candidate.branchId },
          select: { autoCloseToleranceMinutes: true },
        });
        tolerance = settings?.autoCloseToleranceMinutes ?? 15;
        toleranceByBranch.set(candidate.branchId, tolerance);
      }
      const toleranceMinutes = tolerance;
      const shift = candidate.shift;

      const scheduledEnd = shift
        ? shiftWindow(
            dbDateToDateOnly(shift.workDate),
            shift.startTime,
            shift.endTime,
            candidate.branch.timezone,
          ).end
        : localDateTimeToUtc(
            addDaysDateOnly(dbDateToDateOnly(candidate.workDate), 1),
            '00:00',
            candidate.branch.timezone,
          );
      if (now.getTime() <= addMinutes(scheduledEnd, toleranceMinutes).getTime()) {
        continue;
      }

      const closureNote = shift
        ? 'Cierre automático: no se marcó la salida al finalizar el turno programado.'
        : 'Cierre automático de respaldo: no se marcó la salida y la asistencia no tenía turno programado.';
      const closed = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.attendance.updateMany({
          where: { id: candidate.id, status: 'OPEN' },
          data: {
            clockOutAt: scheduledEnd,
            status: 'PENDING_REVIEW',
            outMethod: 'AUTO',
            note: appendNote(candidate.note, closureNote),
          },
        });
        if (updated.count === 0) return false;

        // Un descanso abierto se cierra al final del turno; si empezó después
        // (caso anómalo), se cierra a su propia hora de inicio.
        for (const openBreak of candidate.breaks) {
          await tx.attendanceBreak.update({
            where: { id: openBreak.id },
            data: {
              endAt: openBreak.startAt.getTime() > scheduledEnd.getTime()
                ? openBreak.startAt
                : scheduledEnd,
            },
          });
        }

        await this.activity.record(
          {
            branchId: candidate.branchId,
            actorType: 'SYSTEM',
            actorId: null,
            actorName: 'Sistema (cierre automático)',
            action: 'attendance.auto_closed',
            entityType: 'Attendance',
            entityId: String(candidate.id),
            metadata: {
              userId: candidate.userId,
              shiftId: shift?.id ?? null,
              scheduledEndAt: scheduledEnd.toISOString(),
              toleranceMinutes,
              clockOutAt: scheduledEnd.toISOString(),
              status: 'PENDING_REVIEW',
            },
            ip: null,
            deviceInfo: null,
          },
          tx,
        );
        await this.emitDutyChanged(tx, candidate.branchId, candidate.userId, false, 'auto_closed', now);
        return true;
      });

      if (closed) {
        closedCount += 1;
      }
    }

    return closedCount;
  }

  // ------------------------------------------------------------------
  // Correcciones (supervisor, con motivo, quedan en ActivityLog)
  // ------------------------------------------------------------------

  async correctAttendance(
    id: number,
    input: CorrectAttendanceInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<AttendanceResponse> {
    const preview = await this.prisma.attendance.findFirst({
      where: { id, branchId: actor.branchId },
      select: { userId: true },
    });
    if (!preview) {
      throw new NotFoundException('La asistencia no existe.');
    }

    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      await lockAttendanceUser(tx, preview.userId);

      // Se relee dentro de la transacción: otra marcación/corrección pudo cambiar la fila.
      const current = await tx.attendance.findFirst({
        where: { id, branchId: actor.branchId },
        include: attendanceInclude,
      });
      if (!current) {
        throw new NotFoundException('La asistencia no existe.');
      }

      const newClockInAt = input.clockInAt ? new Date(input.clockInAt) : current.clockInAt;
      const newClockOutAt =
        input.clockOutAt === undefined
          ? current.clockOutAt
          : input.clockOutAt === null
            ? null
            : new Date(input.clockOutAt);
      const newStatus: AttendanceStatus = input.status ?? current.status;

      if (Number.isNaN(newClockInAt.getTime())) {
        throw new BadRequestException('La hora de entrada no es una fecha válida.');
      }
      if (newClockOutAt && Number.isNaN(newClockOutAt.getTime())) {
        throw new BadRequestException('La hora de salida no es una fecha válida.');
      }
      if (newClockOutAt && newClockOutAt.getTime() <= newClockInAt.getTime()) {
        throw new UnprocessableEntityException(
          'La hora de salida debe ser posterior a la hora de entrada.',
        );
      }
      if (newStatus === 'OPEN' && newClockOutAt !== null) {
        throw new UnprocessableEntityException(
          'Una asistencia abierta no puede tener hora de salida. Envía clockOutAt: null junto con status: "OPEN".',
        );
      }
      if (newStatus !== 'OPEN' && newClockOutAt === null) {
        throw new UnprocessableEntityException(
          'Una asistencia cerrada o pendiente de revisión requiere hora de salida. Envía clockOutAt o mantén el estado OPEN.',
        );
      }

      const changedFields: string[] = [];
      if (newClockInAt.getTime() !== current.clockInAt.getTime()) changedFields.push('clockInAt');
      if ((newClockOutAt?.getTime() ?? null) !== (current.clockOutAt?.getTime() ?? null)) {
        changedFields.push('clockOutAt');
      }
      if (newStatus !== current.status) changedFields.push('status');

      if (changedFields.length === 0) {
        return {
          changed: false as const,
          attendance: current,
          wasOpen: current.status === 'OPEN',
          isOpen: current.status === 'OPEN',
        };
      }

      if (newStatus === 'OPEN') {
        const otherOpen = await tx.attendance.findFirst({
          where: { userId: current.userId, status: 'OPEN', id: { not: current.id } },
          select: { id: true },
        });
        if (otherOpen) {
          throw new ConflictException(
            'El usuario ya tiene otra asistencia abierta; ciérrala antes de reabrir esta.',
          );
        }
      }

      // Si la asistencia deja de estar abierta, se cierran los descansos que
      // hubieran quedado abiertos, a la hora de salida corregida (o al inicio
      // del descanso si este empezó después de esa hora).
      const closedBreakIds: number[] = [];
      if (newStatus !== 'OPEN' && newClockOutAt !== null) {
        for (const item of current.breaks) {
          if (item.endAt === null) {
            await tx.attendanceBreak.update({
              where: { id: item.id },
              data: {
                endAt:
                  item.startAt.getTime() > newClockOutAt.getTime()
                    ? item.startAt
                    : newClockOutAt,
              },
            });
            closedBreakIds.push(item.id);
          }
        }
      }

      await tx.attendance.update({
        where: { id: current.id },
        data: {
          clockInAt: newClockInAt,
          clockOutAt: newClockOutAt,
          status: newStatus,
          correctedById: actor.id,
        },
      });

      await this.activity.record(
        {
          branchId: current.branchId,
          actorType: 'USER',
          actorId: String(actor.id),
          actorName: actor.name,
          action: 'attendance.corrected',
          entityType: 'Attendance',
          entityId: String(current.id),
          metadata: {
            userId: current.userId,
            changedFields,
            closedBreakIds,
            before: {
              clockInAt: current.clockInAt.toISOString(),
              clockOutAt: current.clockOutAt?.toISOString() ?? null,
              status: current.status,
            },
            after: {
              clockInAt: newClockInAt.toISOString(),
              clockOutAt: newClockOutAt?.toISOString() ?? null,
              status: newStatus,
            },
            reason: input.note,
          },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );

      const attendance = await tx.attendance.findUniqueOrThrow({
        where: { id: current.id },
        include: attendanceInclude,
      });
      const wasOpen = current.status === 'OPEN';
      const isOpen = newStatus === 'OPEN';
      if (wasOpen !== isOpen) {
        await this.emitDutyChanged(
          tx,
          attendance.branchId,
          attendance.userId,
          isOpen,
          'corrected',
          now,
        );
      }
      return {
        changed: true as const,
        attendance,
        wasOpen,
        isOpen,
      };
    });

    return this.toAttendanceResponse(result.attendance, now);
  }

  // ------------------------------------------------------------------
  // Consultas
  // ------------------------------------------------------------------

  /** Historial propio de asistencia. */
  async listMine(
    actor: AuthUser,
    query: AttendanceListQuery,
  ): Promise<AttendanceListResponse> {
    return this.paginatedList(actor.branchId, query, actor.id);
  }

  /** Asistencia de todo el personal del local. */
  async listAll(
    actor: AuthUser,
    query: AttendanceListQuery,
  ): Promise<AttendanceListResponse> {
    return this.paginatedList(actor.branchId, query);
  }

  /** Quién está de turno ahora (incluye a quienes están en descanso, marcados como tales). */
  async getOnDuty(actor: AuthUser): Promise<OnDutyResponse> {
    const branch = await this.getBranch(actor.branchId);
    const now = new Date();

    const rows = await this.prisma.attendance.findMany({
      where: { branchId: branch.id, status: 'OPEN' },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            workArea: { select: { id: true, name: true } },
          },
        },
        shift: {
          select: {
            id: true,
            startTime: true,
            endTime: true,
            workArea: { select: { id: true, name: true } },
          },
        },
        breaks: {
          select: { id: true, startAt: true, endAt: true },
          orderBy: { startAt: 'asc' },
        },
      },
      orderBy: { clockInAt: 'asc' },
    });

    const items: OnDutyItem[] = rows.map((row) => {
      const openBreak = row.breaks.find((b) => b.endAt === null);
      return {
        attendanceId: row.id,
        userId: row.user.id,
        name: row.user.name,
        email: row.user.email,
        workArea: row.user.workArea,
        clockInAt: row.clockInAt,
        shift: row.shift
          ? {
              id: row.shift.id,
              startTime: row.shift.startTime,
              endTime: row.shift.endTime,
              workArea: row.shift.workArea,
            }
          : null,
        onDuty: openBreak === undefined,
        onBreak: openBreak !== undefined,
        breakStartedAt: openBreak?.startAt ?? null,
      };
    });

    // Primero quienes están trabajando; luego quienes están en descanso.
    items.sort(
      (a, b) => Number(b.onDuty) - Number(a.onDuty) || a.name.localeCompare(b.name, 'es'),
    );

    return {
      generatedAt: now.toISOString(),
      timezone: branch.timezone,
      totalOpen: items.length,
      onDuty: items.filter((item) => item.onDuty).length,
      onBreak: items.filter((item) => item.onBreak).length,
      items,
    };
  }

  /**
   * Reporte de asistencia por empleado: turnos programados, faltas, tardanzas,
   * minutos trabajados, asistencias pendientes de revisión y abiertas.
   */
  async getReport(
    actor: AuthUser,
    query: AttendanceReportQuery,
  ): Promise<AttendanceReportResponse> {
    const branch = await this.getBranch(actor.branchId);
    const now = new Date();
    const to = query.to ?? localDateOnly(now, branch.timezone);
    const from = query.from ?? subtractDaysDateOnly(to, 6);
    if (from > to) {
      throw new BadRequestException('La fecha "desde" no puede ser posterior a la fecha "hasta".');
    }

    const rangeStart = dateOnlyToDbDate(from);
    const rangeEnd = dateOnlyToDbDate(to);

    const [memberships, attendanceRows, shiftRows, settings] = await Promise.all([
      this.prisma.userBranch.findMany({
        // Solo personal activo: los usuarios desactivados no deben inflar faltas ni totales.
        where: { branchId: branch.id, user: { isActive: true } },
        select: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              role: { select: { name: true } },
            },
          },
        },
      }),
      this.prisma.attendance.findMany({
        where: { branchId: branch.id, workDate: { gte: rangeStart, lte: rangeEnd } },
        select: {
          id: true,
          userId: true,
          shiftId: true,
          status: true,
          workDate: true,
          clockInAt: true,
          clockOutAt: true,
          breaks: { select: { startAt: true, endAt: true } },
          shift: { select: { id: true, workDate: true, startTime: true, endTime: true } },
        },
      }),
      this.prisma.workShift.findMany({
        where: { branchId: branch.id, workDate: { gte: rangeStart, lte: rangeEnd } },
        select: {
          id: true,
          userId: true,
          workDate: true,
          startTime: true,
          endTime: true,
        },
      }),
      this.prisma.localSettings.findUnique({
        where: { branchId: branch.id },
        select: { autoCloseToleranceMinutes: true },
      }),
    ]);
    const toleranceMinutes = settings?.autoCloseToleranceMinutes ?? 15;

    type AttendanceRow = (typeof attendanceRows)[number];
    type ShiftRow = (typeof shiftRows)[number];

    const attendancesByUser = new Map<number, AttendanceRow[]>();
    for (const row of attendanceRows) {
      const list = attendancesByUser.get(row.userId);
      if (list) list.push(row);
      else attendancesByUser.set(row.userId, [row]);
    }
    const shiftsByUser = new Map<number, ShiftRow[]>();
    for (const row of shiftRows) {
      const list = shiftsByUser.get(row.userId);
      if (list) list.push(row);
      else shiftsByUser.set(row.userId, [row]);
    }

    const users = memberships
      .map((membership) => membership.user)
      .sort((a, b) => a.name.localeCompare(b.name, 'es') || a.id - b.id);

    const totals = {
      scheduledShifts: 0,
      absences: 0,
      lateArrivals: 0,
      lateMinutes: 0,
      workedMinutes: 0,
      pendingReview: 0,
      open: 0,
      attendances: 0,
    };

    const reportUsers: AttendanceReportUser[] = users.map((user) => {
      const userAttendances = attendancesByUser.get(user.id) ?? [];
      const userShifts = shiftsByUser.get(user.id) ?? [];

      const coveredShiftIds = new Set<number>();
      let workedMinutes = 0;
      let lateArrivals = 0;
      let lateMinutes = 0;
      let pendingReview = 0;
      let open = 0;

      for (const att of userAttendances) {
        workedMinutes += this.calculateWorkedMinutes(att, now);
        if (att.status === 'PENDING_REVIEW') pendingReview += 1;
        if (att.status === 'OPEN') open += 1;

        if (att.shiftId !== null) coveredShiftIds.add(att.shiftId);
        if (att.shift) {
          const window = shiftWindow(
            dbDateToDateOnly(att.shift.workDate),
            att.shift.startTime,
            att.shift.endTime,
            branch.timezone,
          );
          // Tardanza: entrada después del inicio del turno (con 1 minuto de gracia por reloj).
          const lateMs = att.clockInAt.getTime() - window.start.getTime();
          if (lateMs > 60_000) {
            lateArrivals += 1;
            lateMinutes += Math.ceil(lateMs / 60_000);
          }
        }
      }

      const scheduledShifts = userShifts.length;
      // Una entrada anticipada más allá del margen de ligado queda con `shiftId = null`;
      // se considera cubierto el turno si hay una asistencia sin ligar en su ventana.
      const unlinkedAttendances = userAttendances.filter((att) => att.shiftId === null);
      const isShiftCovered = (shift: ShiftRow): boolean => {
        if (coveredShiftIds.has(shift.id)) return true;
        const window = shiftWindow(
          dbDateToDateOnly(shift.workDate),
          shift.startTime,
          shift.endTime,
          branch.timezone,
        );
        const earliestMs = window.start.getTime() - 12 * 60 * 60 * 1000;
        const latestMs = window.end.getTime();
        return unlinkedAttendances.some((att) => {
          const clockInMs = att.clockInAt.getTime();
          return clockInMs >= earliestMs && clockInMs <= latestMs;
        });
      };
      const absences = userShifts.filter((shift) => {
        const window = shiftWindow(
          dbDateToDateOnly(shift.workDate),
          shift.startTime,
          shift.endTime,
          branch.timezone,
        );
        // Solo los turnos ya vencidos (fin + tolerancia) pueden contar como falta.
        if (now.getTime() <= addMinutes(window.end, toleranceMinutes).getTime()) {
          return false;
        }
        return !isShiftCovered(shift);
      }).length;

      totals.scheduledShifts += scheduledShifts;
      totals.absences += absences;
      totals.lateArrivals += lateArrivals;
      totals.lateMinutes += lateMinutes;
      totals.workedMinutes += workedMinutes;
      totals.pendingReview += pendingReview;
      totals.open += open;
      totals.attendances += userAttendances.length;

      return {
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role?.name ?? null,
        },
        scheduledShifts,
        absences,
        lateArrivals,
        lateMinutes,
        workedMinutes,
        pendingReview,
        open,
        attendances: userAttendances.length,
      };
    });

    return {
      from,
      to,
      timezone: branch.timezone,
      generatedAt: now.toISOString(),
      totals,
      users: reportUsers,
    };
  }

  /** Exporta las asistencias filtradas a CSV (UTF-8 con BOM para abrir en Excel). */
  async exportCsv(
    actor: AuthUser,
    query: AttendanceExportQuery,
  ): Promise<AttendanceCsvResponse> {
    const branch = await this.getBranch(actor.branchId);
    const now = new Date();
    const to = query.to ?? localDateOnly(now, branch.timezone);
    const from = query.from ?? subtractDaysDateOnly(to, 29);
    const where = this.buildListWhere(
      branch.id,
      { from, to, userId: query.userId, status: query.status },
      undefined,
    );

    const fetched = await this.prisma.attendance.findMany({
      where,
      include: attendanceInclude,
      orderBy: [{ clockInAt: 'asc' }, { id: 'asc' }],
      take: CSV_MAX_ROWS + 1,
    });
    const truncated = fetched.length > CSV_MAX_ROWS;
    const rows = truncated ? fetched.slice(0, CSV_MAX_ROWS) : fetched;

    const tz = branch.timezone;
    const header = [
      'ID',
      'Usuario',
      'Correo',
      'Fecha de trabajo',
      'Entrada',
      'Salida',
      'Estado',
      'Método de entrada',
      'Método de salida',
      'Descanso (min)',
      'Minutos trabajados',
      'Nota',
    ];

    const lines: string[] = [header.map(csvCell).join(',')];
    for (const row of rows) {
      const breakMs = row.breaks.reduce((acc, item) => {
        const endMs = item.endAt ? item.endAt.getTime() : now.getTime();
        return acc + Math.max(0, endMs - item.startAt.getTime());
      }, 0);
      lines.push(
        [
          row.id,
          row.user.name,
          row.user.email,
          dbDateToDateOnly(row.workDate),
          formatInTimezone(row.clockInAt, tz, 'yyyy-LL-dd HH:mm'),
          row.clockOutAt ? formatInTimezone(row.clockOutAt, tz, 'yyyy-LL-dd HH:mm') : '',
          row.status,
          row.inMethod,
          row.outMethod ?? '',
          Math.round(breakMs / 60_000),
          this.calculateWorkedMinutes(row, now),
          row.note ?? '',
        ]
          .map(csvCell)
          .join(','),
      );
    }

    return {
      filename: `asistencia_${from}_a_${to}.csv`,
      content: csvDocument(lines),
      truncated,
    };
  }

  // ------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------

  /**
   * Resuelve método y empleado objetivo. Los métodos APP y QR solo aplican al
   * propio usuario y requieren estar habilitados en la configuración del local.
   * MANUAL lo usa un supervisor (permiso `asistencia.corregir`) por otro empleado
   * y exige motivo.
   */
  private async resolveClockAction(
    action: AttendanceActionInput,
    actor: AuthUser,
  ): Promise<{ method: 'APP' | 'QR' | 'MANUAL'; targetUserId: number; note: string | null }> {
    if (action.method === 'MANUAL') {
      if (!can(actor, PERMISSIONS.asistencia.corregir)) {
        throw new ForbiddenException(
          'Solo un supervisor con permiso para corregir asistencia puede realizar una marcación manual.',
        );
      }
      if (action.userId === undefined) {
        throw new BadRequestException(
          'Indica el usuario por el que realizas la marcación manual.',
        );
      }
      if (action.userId !== actor.id) {
        const target = await this.prisma.user.findFirst({
          where: {
            id: action.userId,
            isActive: true,
            branches: { some: { branchId: actor.branchId } },
          },
          select: { id: true },
        });
        if (!target) {
          throw new NotFoundException(
            'El usuario indicado no existe, está inactivo o no pertenece a este local.',
          );
        }
      }
      return {
        method: 'MANUAL',
        targetUserId: action.userId,
        note: action.note?.trim() ?? null,
      };
    }

    const settings = await this.prisma.localSettings.findUnique({
      where: { branchId: actor.branchId },
      select: { activeClockMethods: true },
    });
    const activeMethods: string[] = settings?.activeClockMethods ?? [];

    if (action.method === 'QR') {
      if (!activeMethods.includes('QR')) {
        throw new ForbiddenException('La marcación por QR no está habilitada en este local.');
      }
      if (!action.qrCode) {
        throw new BadRequestException('Ingresa el código QR que se muestra en el local.');
      }
      await this.qrService.assertCanAttempt(actor.branchId, actor.id);
      const valid = await this.qrService.verify(actor.branchId, action.qrCode);
      if (!valid) {
        // Lanza 429 si se alcanzó el límite de intentos fallidos.
        await this.qrService.registerFailure(actor.branchId, actor.id);
        throw new BadRequestException(
          'Código QR inválido o vencido. Pide que actualicen la pantalla del local.',
        );
      }
      await this.qrService.resetFailures(actor.branchId, actor.id);
      return { method: 'QR', targetUserId: actor.id, note: null };
    }

    if (!activeMethods.includes('APP')) {
      throw new ForbiddenException(
        'La marcación desde la app no está habilitada en este local.',
      );
    }
    return { method: 'APP', targetUserId: actor.id, note: null };
  }

  private async getBranch(branchId: number): Promise<{ id: number; timezone: string }> {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { id: true, timezone: true },
    });
    if (!branch) {
      throw new NotFoundException('El local no existe.');
    }
    return branch;
  }

  private async paginatedList(
    branchId: number,
    query: AttendanceListQuery,
    forcedUserId?: number,
  ): Promise<AttendanceListResponse> {
    const where = this.buildListWhere(branchId, query, forcedUserId);
    const skip = (query.page - 1) * query.pageSize;

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.attendance.count({ where }),
      this.prisma.attendance.findMany({
        where,
        include: attendanceInclude,
        orderBy: [{ clockInAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.pageSize,
      }),
    ]);

    const now = new Date();
    return {
      items: rows.map((row) => this.toAttendanceResponse(row, now)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  private buildListWhere(
    branchId: number,
    filters: AttendanceFilters,
    forcedUserId: number | undefined,
  ): Prisma.AttendanceWhereInput {
    if (filters.from && filters.to && filters.from > filters.to) {
      throw new BadRequestException(
        'La fecha "desde" no puede ser posterior a la fecha "hasta".',
      );
    }
    const where: Prisma.AttendanceWhereInput = { branchId };
    const userId = forcedUserId ?? filters.userId;
    if (userId !== undefined) where.userId = userId;
    if (filters.status !== undefined) where.status = filters.status;
    if (filters.from !== undefined || filters.to !== undefined) {
      const workDate: Prisma.DateTimeFilter = {};
      if (filters.from !== undefined) workDate.gte = dateOnlyToDbDate(filters.from);
      if (filters.to !== undefined) workDate.lte = dateOnlyToDbDate(filters.to);
      where.workDate = workDate;
    }
    return where;
  }

  private async emitDutyChanged(
    tx: Prisma.TransactionClient,
    branchId: number,
    userId: number,
    onDuty: boolean,
    reason: AttendanceDutyChangedEvent['reason'],
    at: Date,
  ): Promise<void> {
    const payload: AttendanceDutyChangedEvent = {
      branchId,
      userId,
      onDuty,
      reason,
      occurredAt: at.toISOString(),
    };
    await this.outbox.enqueueInTx(tx, DOMAIN_EVENTS.ATTENDANCE_DUTY_CHANGED, payload);
  }

  /** Minutos trabajados = (salida o ahora) − entrada − descansos. */
  private calculateWorkedMinutes(
    attendance: {
      clockInAt: Date;
      clockOutAt: Date | null;
      breaks: ReadonlyArray<{ startAt: Date; endAt: Date | null }>;
    },
    now: Date = new Date(),
  ): number {
    const endMs = (attendance.clockOutAt ?? now).getTime();
    const startMs = attendance.clockInAt.getTime();
    const totalMs = Math.max(0, endMs - startMs);

    let breakMs = 0;
    for (const item of attendance.breaks) {
      const breakEndMs = Math.min((item.endAt ?? now).getTime(), endMs);
      const breakStartMs = Math.max(item.startAt.getTime(), startMs);
      if (breakEndMs > breakStartMs) breakMs += breakEndMs - breakStartMs;
    }

    return Math.max(0, Math.round((totalMs - breakMs) / 60_000));
  }

  private toAttendanceResponse(
    record: AttendanceWithRelations,
    now: Date = new Date(),
  ): AttendanceResponse {
    const breaks: AttendanceBreakResponse[] = record.breaks.map((item) => ({
      id: item.id,
      startAt: item.startAt,
      endAt: item.endAt,
      durationMinutes:
        item.endAt !== null
          ? Math.max(0, Math.round((item.endAt.getTime() - item.startAt.getTime()) / 60_000))
          : null,
      open: item.endAt === null,
    }));

    return {
      id: record.id,
      userId: record.userId,
      user: record.user,
      branchId: record.branchId,
      workDate: dbDateToDateOnly(record.workDate),
      clockInAt: record.clockInAt,
      clockOutAt: record.clockOutAt,
      status: record.status,
      inMethod: record.inMethod,
      outMethod: record.outMethod,
      shiftId: record.shiftId,
      shift: record.shift,
      breaks,
      workedMinutes: this.calculateWorkedMinutes(record, now),
      correctedById: record.correctedById,
      note: record.note,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }
}
