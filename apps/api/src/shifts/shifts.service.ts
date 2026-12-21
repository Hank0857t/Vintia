import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CreateShiftInput,
  ListShiftsQuery,
  PreparationArea,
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
  preparationArea: PreparationArea | null;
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
  area: PreparationArea | null;
  /** `true` si el turno termina al día siguiente (por ejemplo 18:00 a 02:00). */
  crossesMidnight: boolean;
  attendanceCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const shiftInclude = {
  user: { select: { id: true, name: true, email: true, preparationArea: true } },
  _count: { select: { attendances: true } },
} satisfies Prisma.WorkShiftInclude;

type ShiftWithRelations = Prisma.WorkShiftGetPayload<{ include: typeof shiftInclude }>;

interface ShiftValues {
  userId: number;
  workDate: string;
  startTime: string;
  endTime: string;
  area: PreparationArea | null;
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
      area: input.area ?? null,
    };

    const created = await this.prisma.$transaction(async (tx) => {
      await lockShiftUser(tx, values.userId);
      const timezone = await this.assertAssignableUser(tx, actor.branchId, values.userId);
      await this.assertNoOverlap(tx, actor.branchId, timezone, values);

      const shift = await tx.workShift.create({
        data: {
          branchId: actor.branchId,
          userId: values.userId,
          workDate: dateOnlyToDbDate(values.workDate),
          startTime: values.startTime,
          endTime: values.endTime,
          area: values.area,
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
        area: current.area,
      };
      const next: ShiftValues = {
        userId: input.userId ?? previous.userId,
        workDate: input.workDate ?? previous.workDate,
        startTime: input.startTime ?? previous.startTime,
        endTime: input.endTime ?? previous.endTime,
        area: input.area !== undefined ? input.area : previous.area,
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
      if (next.area !== previous.area) changedFields.push('area');

      if (changedFields.length === 0) {
        return { changed: false as const, shift: current };
      }

      const scheduleChanged = changedFields.some((field) => field !== 'area');
      const fresh = await tx.workShift.findUniqueOrThrow({
        where: { id: current.id },
        include: shiftInclude,
      });
      if (scheduleChanged && fresh._count.attendances > 0) {
        throw new ConflictException(
          'El turno ya tiene asistencias ligadas; no se puede cambiar su horario ni su empleado. Solo puedes ajustar el área.',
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

      const shift = await tx.workShift.update({
        where: { id: current.id },
        data: {
          userId: next.userId,
          workDate: dateOnlyToDbDate(next.workDate),
          startTime: next.startTime,
          endTime: next.endTime,
          area: next.area,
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
          area: current.area,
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
      metadata,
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
      area: shift.area,
      crossesMidnight: this.crossesMidnight(shift.startTime, shift.endTime),
      attendanceCount: shift._count.attendances,
      createdAt: shift.createdAt,
      updatedAt: shift.updatedAt,
    };
  }
}
