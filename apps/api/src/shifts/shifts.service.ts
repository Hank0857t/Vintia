import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  WorkAreaRef,
  CreateRecurringShiftsInput,
  CreateShiftInput,
  ListShiftsQuery,
  UpdateShiftInput,
} from '@vintia/shared';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { lockShiftUser, lockShiftUsers } from '../common/prisma-locks';
import { PrismaService } from '../prisma/prisma.service';
import {
  addDaysDateOnly,
  dateOnlyToDbDate,
  dbDateToDateOnly,
  shiftWindow,
  subtractDaysDateOnly,
} from '../attendance/time.utils';

export interface ShiftUserSummary {
  id: number;
  name: string;
  email: string;
  workArea: WorkAreaRef | null;
}

export interface ShiftResponse {
  id: number;
  branchId: number;
  userId: number;
  user: ShiftUserSummary;
  /** Día de negocio en la zona horaria del local (`YYYY-MM-DD`). */
  workDate: string;
  startTime: string;
  endTime: string;
  workArea: WorkAreaRef | null;
  /** `true` si el turno termina al día siguiente (por ejemplo 18:00 a 02:00). */
  crossesMidnight: boolean;
  attendanceCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface RecurringShiftsResponse {
  created: number;
  skipped: Array<{ workDate: string; reason: string }>;
}

const MAX_RECURRING_DAYS = 366;
const MAX_RECURRING_SHIFTS = 180;

function isoWeekday(workDate: string): number {
  const day = dateOnlyToDbDate(workDate).getUTCDay();
  return day === 0 ? 7 : day;
}

function diffDays(from: string, to: string): number {
  return Math.round(
    (dateOnlyToDbDate(to).getTime() - dateOnlyToDbDate(from).getTime()) / 86_400_000,
  );
}

const shiftInclude = {
  user: {
    select: {
      id: true,
      name: true,
      email: true,
      workArea: { select: { id: true, name: true } },
    },
  },
  workArea: { select: { id: true, name: true } },
  _count: { select: { attendances: true } },
} satisfies Prisma.WorkShiftInclude;

type ShiftWithRelations = Prisma.WorkShiftGetPayload<{ include: typeof shiftInclude }>;

interface ShiftValues {
  userId: number;
  workDate: string;
  startTime: string;
  endTime: string;
  workAreaId: number | null;
}

/**
 * Programación de turnos del local (`WorkShift`).
 *
 * - Un turno pertenece a un local y a un empleado activo con acceso a ese local.
 * - No se permiten turnos superpuestos para el mismo empleado (contempla turnos
 *   que cruzan medianoche).
 * - Si un turno ya tiene asistencias ligadas no se puede eliminar ni mover su
 *   horario o empleado; solo se puede ajustar el área.
 * - Cada escritura se serializa por empleado con `lockShiftUser` (el mismo lock
 *   que usa la marcación al ligar una asistencia a un turno) y registra su fila
 *   en `ActivityLog` dentro de la misma transacción.
 */
@Injectable()
export class ShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async list(actor: AuthUser, query: ListShiftsQuery): Promise<ShiftResponse[]> {
    const where: Prisma.WorkShiftWhereInput = { branchId: actor.branchId };
    if (query.userId !== undefined) where.userId = query.userId;
    if (query.from !== undefined || query.to !== undefined) {
      const workDate: Prisma.DateTimeFilter = {};
      if (query.from !== undefined) workDate.gte = dateOnlyToDbDate(query.from);
      if (query.to !== undefined) workDate.lte = dateOnlyToDbDate(query.to);
      where.workDate = workDate;
    }

    const shifts = await this.prisma.workShift.findMany({
      where,
      include: shiftInclude,
      orderBy: [{ workDate: 'asc' }, { startTime: 'asc' }, { id: 'asc' }],
    });
    return shifts.map((shift) => this.toShiftResponse(shift));
  }

  async getById(actor: AuthUser, id: number): Promise<ShiftResponse> {
    const shift = await this.prisma.workShift.findFirst({
      where: { id, branchId: actor.branchId },
      include: shiftInclude,
    });
    if (!shift) {
      throw new NotFoundException('El turno no existe.');
    }
    return this.toShiftResponse(shift);
  }

  async create(
    input: CreateShiftInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<ShiftResponse> {
    const values: ShiftValues = {
      userId: input.userId,
      workDate: input.workDate,
      startTime: input.startTime,
      endTime: input.endTime,
      workAreaId: input.workAreaId ?? null,
    };

    const created = await this.prisma.$transaction(async (tx) => {
      await lockShiftUser(tx, values.userId);
      const timezone = await this.assertAssignableUser(tx, actor.branchId, values.userId);
      if (values.workAreaId !== null) await this.assertWorkAreaUsable(tx, values.workAreaId);
      await this.assertNoOverlap(tx, actor.branchId, timezone, values);

      const shift = await tx.workShift.create({
        data: {
          branchId: actor.branchId,
          userId: values.userId,
          workDate: dateOnlyToDbDate(values.workDate),
          startTime: values.startTime,
          endTime: values.endTime,
          workAreaId: values.workAreaId,
        },
        include: shiftInclude,
      });

      await this.activity.record(
        this.buildActivity(
          'shift.created',
          shift,
          actor,
          meta,
          {
            ...values,
            crossesMidnight: this.crossesMidnight(values.startTime, values.endTime),
            userName: shift.user.name,
          },
        ),
        tx,
      );

      return shift;
    });

    return this.toShiftResponse(created);
  }

  /**
   * Crea varios turnos concretos repitiendo un mismo horario en los días de la
   * semana elegidos dentro de un rango. Si una fecha se superpone con un turno
   * existente del empleado, se omite y se informa; las demás sí se crean.
   */
  async createRecurring(
    input: CreateRecurringShiftsInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<RecurringShiftsResponse> {
    const rangeDays = diffDays(input.from, input.to);
    if (rangeDays < 0) {
      throw new BadRequestException(
        'La fecha de inicio no puede ser posterior a la fecha límite.',
      );
    }
    if (rangeDays > MAX_RECURRING_DAYS) {
      throw new BadRequestException(
        'El rango máximo para repetir turnos es de 366 días (1 año).',
      );
    }
    const selectedWeekdays = new Set(input.daysOfWeek);
    const candidateDates: string[] = [];
    for (let offset = 0; offset <= rangeDays; offset += 1) {
      const date = addDaysDateOnly(input.from, offset);
      if (selectedWeekdays.has(isoWeekday(date))) candidateDates.push(date);
    }
    if (candidateDates.length === 0) {
      throw new BadRequestException(
        'Ninguno de los días seleccionados cae dentro del rango de fechas.',
      );
    }
    if (candidateDates.length > MAX_RECURRING_SHIFTS) {
      throw new BadRequestException(
        `Puedes crear hasta ${MAX_RECURRING_SHIFTS} turnos por vez. Reduce el rango o los días seleccionados.`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await lockShiftUser(tx, input.userId);
      const timezone = await this.assertAssignableUser(tx, actor.branchId, input.userId);
      if (input.workAreaId !== undefined && input.workAreaId !== null) {
        await this.assertWorkAreaUsable(tx, input.workAreaId);
      }
      const existing = await tx.workShift.findMany({
        where: {
          branchId: actor.branchId,
          userId: input.userId,
          workDate: {
            gte: dateOnlyToDbDate(subtractDaysDateOnly(input.from, 1)),
            lte: dateOnlyToDbDate(addDaysDateOnly(input.to, 1)),
          },
        },
        select: { id: true, workDate: true, startTime: true, endTime: true },
      });
      const occupiedWindows = existing.map((shift) => {
        const workDate = dbDateToDateOnly(shift.workDate);
        return shiftWindow(workDate, shift.startTime, shift.endTime, timezone);
      });
      const skipped: RecurringShiftsResponse['skipped'] = [];
      let created = 0;
      const workAreaId = input.workAreaId ?? null;
      const crossesMidnight = this.crossesMidnight(input.startTime, input.endTime);

      for (const workDate of candidateDates) {
        const nextWindow = shiftWindow(workDate, input.startTime, input.endTime, timezone);
        const overlaps = occupiedWindows.some(
          (other) => nextWindow.start < other.end && other.start < nextWindow.end,
        );
        if (overlaps) {
          skipped.push({
            workDate,
            reason: 'Ya existe un turno que se superpone.',
          });
          continue;
        }
        const shift = await tx.workShift.create({
          data: {
            branchId: actor.branchId,
            userId: input.userId,
            workDate: dateOnlyToDbDate(workDate),
            startTime: input.startTime,
            endTime: input.endTime,
            workAreaId,
          },
          include: shiftInclude,
        });
        occupiedWindows.push(nextWindow);
        created += 1;
        await this.activity.record(
          this.buildActivity('shift.created', shift, actor, meta, {
            userId: input.userId,
            userName: shift.user.name,
            workDate,
            startTime: input.startTime,
            endTime: input.endTime,
            workAreaId,
            crossesMidnight,
            recurring: true,
          }),
          tx,
        );
      }

      return { created, skipped };
    });
  }

  async update(
    id: number,
    input: UpdateShiftInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<ShiftResponse> {
    const preview = await this.prisma.workShift.findFirst({
      where: { id, branchId: actor.branchId },
      select: { userId: true },
    });
    if (!preview) {
      throw new NotFoundException('El turno no existe.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      // Bloquea a ambos empleados (origen y destino) en orden ascendente.
      await lockShiftUsers(tx, [preview.userId, input.userId ?? preview.userId]);

      const current = await this.findShift(tx, actor.branchId, id);
      const previous: ShiftValues = {
        userId: current.userId,
        workDate: dbDateToDateOnly(current.workDate),
        startTime: current.startTime,
        endTime: current.endTime,
        workAreaId: current.workAreaId,
      };
      const next: ShiftValues = {
        userId: input.userId ?? previous.userId,
        workDate: input.workDate ?? previous.workDate,
        startTime: input.startTime ?? previous.startTime,
        endTime: input.endTime ?? previous.endTime,
        workAreaId: input.workAreaId !== undefined ? input.workAreaId : previous.workAreaId,
      };

      if (next.startTime === next.endTime) {
        throw new BadRequestException(
          'La hora de inicio y la hora de fin no pueden ser iguales.',
        );
      }

      const changedFields: string[] = [];
      if (next.userId !== previous.userId) changedFields.push('userId');
      if (next.workDate !== previous.workDate) changedFields.push('workDate');
      if (next.startTime !== previous.startTime) changedFields.push('startTime');
      if (next.endTime !== previous.endTime) changedFields.push('endTime');
      if (next.workAreaId !== previous.workAreaId) changedFields.push('workAreaId');

      if (changedFields.length === 0) {
        return { changed: false as const, shift: current };
      }

      const scheduleChanged = changedFields.some((field) => field !== 'workAreaId');
      const fresh = await tx.workShift.findUniqueOrThrow({
        where: { id: current.id },
        include: shiftInclude,
      });
      if (scheduleChanged && fresh._count.attendances > 0) {
        throw new ConflictException(
          'El turno ya tiene asistencias ligadas; no se puede cambiar su horario ni su empleado. Solo puedes ajustar el área de trabajo.',
        );
      }

      if (scheduleChanged) {
        let timezone: string;
        if (next.userId !== previous.userId) {
          timezone = await this.assertAssignableUser(tx, actor.branchId, next.userId);
        } else {
          timezone = await this.getBranchTimezone(tx, actor.branchId);
        }
        await this.assertNoOverlap(tx, actor.branchId, timezone, next, id);
      }
      if (next.workAreaId !== previous.workAreaId && next.workAreaId !== null) {
        await this.assertWorkAreaUsable(tx, next.workAreaId);
      }

      const shift = await tx.workShift.update({
        where: { id: current.id },
        data: {
          userId: next.userId,
          workDate: dateOnlyToDbDate(next.workDate),
          startTime: next.startTime,
          endTime: next.endTime,
          workAreaId: next.workAreaId,
        },
        include: shiftInclude,
      });

      await this.activity.record(
        this.buildActivity('shift.updated', shift, actor, meta, {
          ...next,
          crossesMidnight: this.crossesMidnight(next.startTime, next.endTime),
          changedFields,
          before: previous,
          userName: shift.user.name,
        }),
        tx,
      );

      return { changed: true as const, shift };
    });

    return this.toShiftResponse(updated.shift);
  }

  async remove(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    const preview = await this.prisma.workShift.findFirst({
      where: { id, branchId: actor.branchId },
      select: { userId: true },
    });
    if (!preview) {
      throw new NotFoundException('El turno no existe.');
    }

    await this.prisma.$transaction(async (tx) => {
      await lockShiftUser(tx, preview.userId);
      const current = await this.findShift(tx, actor.branchId, id);
      if (current._count.attendances > 0) {
        throw new ConflictException(
          'No se puede eliminar un turno que ya tiene asistencias ligadas.',
        );
      }

      await tx.workShift.delete({ where: { id: current.id } });

      await this.activity.record(
        this.buildActivity('shift.deleted', current, actor, meta, {
          userId: current.userId,
          userName: current.user.name,
          workDate: dbDateToDateOnly(current.workDate),
          startTime: current.startTime,
          endTime: current.endTime,
          workAreaId: current.workAreaId,
        }),
        tx,
      );
    });

    return { success: true, id };
  }

  // ------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------

  private async findShift(
    client: Prisma.TransactionClient,
    branchId: number,
    id: number,
  ): Promise<ShiftWithRelations> {
    const shift = await client.workShift.findFirst({
      where: { id, branchId },
      include: shiftInclude,
    });
    if (!shift) {
      throw new NotFoundException('El turno no existe.');
    }
    return shift;
  }

  /**
   * Verifica que el empleado exista, esté activo y tenga acceso al local.
   * Devuelve la zona horaria del local para calcular ventanas de turno.
   */
  private async assertAssignableUser(
    client: Prisma.TransactionClient,
    branchId: number,
    userId: number,
  ): Promise<string> {
    const membership = await client.userBranch.findUnique({
      where: { userId_branchId: { userId, branchId } },
      select: {
        user: { select: { id: true, isActive: true, name: true } },
        branch: { select: { timezone: true, isActive: true } },
      },
    });
    if (!membership || !membership.user.isActive) {
      throw new BadRequestException(
        'El empleado indicado no existe, está inactivo o no pertenece a este local.',
      );
    }
    if (!membership.branch.isActive) {
      throw new UnprocessableEntityException('El local está inactivo.');
    }
    return membership.branch.timezone;
  }

  private async assertWorkAreaUsable(
    tx: Prisma.TransactionClient,
    workAreaId: number,
  ): Promise<void> {
    const area = await tx.workArea.findUnique({ where: { id: workAreaId } });
    if (!area) throw new BadRequestException('El área de trabajo indicada no existe.');
    if (!area.isActive) {
      throw new BadRequestException('El área de trabajo indicada está inactiva.');
    }
  }

  private async getBranchTimezone(
    client: Prisma.TransactionClient,
    branchId: number,
  ): Promise<string> {
    const branch = await client.branch.findUnique({
      where: { id: branchId },
      select: { timezone: true },
    });
    if (!branch) {
      throw new NotFoundException('El local no existe.');
    }
    return branch.timezone;
  }

  /** Rechaza turnos superpuestos para el mismo empleado en el local. */
  private async assertNoOverlap(
    client: Prisma.TransactionClient,
    branchId: number,
    timezone: string,
    values: ShiftValues,
    excludeShiftId?: number,
  ): Promise<void> {
    const candidates = await client.workShift.findMany({
      where: {
        branchId,
        userId: values.userId,
        workDate: {
          gte: dateOnlyToDbDate(subtractDaysDateOnly(values.workDate, 1)),
          lte: dateOnlyToDbDate(addDaysDateOnly(values.workDate, 1)),
        },
        ...(excludeShiftId !== undefined ? { id: { not: excludeShiftId } } : {}),
      },
      select: { id: true, workDate: true, startTime: true, endTime: true },
    });

    const nextWindow = shiftWindow(
      values.workDate,
      values.startTime,
      values.endTime,
      timezone,
    );
    for (const other of candidates) {
      const otherWindow = shiftWindow(
        dbDateToDateOnly(other.workDate),
        other.startTime,
        other.endTime,
        timezone,
      );
      const overlaps =
        nextWindow.start.getTime() < otherWindow.end.getTime() &&
        otherWindow.start.getTime() < nextWindow.end.getTime();
      if (overlaps) {
        throw new ConflictException(
          `El empleado ya tiene un turno que se superpone (${dbDateToDateOnly(other.workDate)} de ${other.startTime} a ${other.endTime}).`,
        );
      }
    }
  }

  private crossesMidnight(startTime: string, endTime: string): boolean {
    return endTime <= startTime;
  }

  private buildActivity(
    action: string,
    shift: ShiftWithRelations,
    actor: AuthUser,
    meta: RequestMeta,
    metadata: Record<string, unknown>,
  ): ActivityRecordInput {
    return {
      branchId: actor.branchId,
      actorType: 'USER',
      actorId: String(actor.id),
      actorName: actor.name,
      action,
      entityType: 'WorkShift',
      entityId: String(shift.id),
      metadata:
        metadata.workAreaId !== undefined
          ? { ...metadata, workAreaName: shift.workArea?.name ?? null }
          : metadata,
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    };
  }

  private toShiftResponse(shift: ShiftWithRelations): ShiftResponse {
    return {
      id: shift.id,
      branchId: shift.branchId,
      userId: shift.userId,
      user: shift.user,
      workDate: dbDateToDateOnly(shift.workDate),
      startTime: shift.startTime,
      endTime: shift.endTime,
      workArea: shift.workArea,
      crossesMidnight: this.crossesMidnight(shift.startTime, shift.endTime),
      attendanceCount: shift._count.attendances,
      createdAt: shift.createdAt,
      updatedAt: shift.updatedAt,
    };
  }
}
