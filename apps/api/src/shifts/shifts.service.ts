import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import type {
  CreateShiftInput,
  ListShiftsQuery,
  PreparationArea,
  UpdateShiftInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import {
  DOMAIN_EVENTS,
  type ManagementEvent,
} from '../common/events/domain-events';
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
 * - Cada cambio se registra en `ActivityLog` mediante eventos de dominio.
 */
@Injectable()
export class ShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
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

    const timezone = await this.assertAssignableUser(actor.branchId, values.userId);
    await this.assertNoOverlap(actor.branchId, timezone, values);

    const created = await this.prisma.workShift.create({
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

    this.emitShiftEvent(DOMAIN_EVENTS.SHIFT_CREATED, created, actor, meta, {
      ...values,
      crossesMidnight: this.crossesMidnight(values.startTime, values.endTime),
    });

    return this.toShiftResponse(created);
  }

  async update(
    id: number,
    input: UpdateShiftInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<ShiftResponse> {
    const current = await this.findShift(actor.branchId, id);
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
      return this.toShiftResponse(current);
    }

    const scheduleChanged = changedFields.some((field) => field !== 'area');
    if (scheduleChanged && current._count.attendances > 0) {
      throw new ConflictException(
        'El turno ya tiene asistencias ligadas; no se puede cambiar su horario ni su empleado. Solo puedes ajustar el área.',
      );
    }

    let timezone: string | undefined;
    if (scheduleChanged) {
      if (next.userId !== previous.userId) {
        timezone = await this.assertAssignableUser(actor.branchId, next.userId);
      } else {
        timezone = await this.getBranchTimezone(actor.branchId);
      }
      await this.assertNoOverlap(actor.branchId, timezone, next, id);
    }

    const updated = await this.prisma.workShift.update({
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

    this.emitShiftEvent(DOMAIN_EVENTS.SHIFT_UPDATED, updated, actor, meta, {
      ...next,
      crossesMidnight: this.crossesMidnight(next.startTime, next.endTime),
      changedFields,
      before: previous,
    });

    return this.toShiftResponse(updated);
  }

  async remove(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    const current = await this.findShift(actor.branchId, id);
    if (current._count.attendances > 0) {
      throw new ConflictException(
        'No se puede eliminar un turno que ya tiene asistencias ligadas.',
      );
    }

    await this.prisma.workShift.delete({ where: { id: current.id } });

    const event: ManagementEvent = {
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      entityId: current.id,
      metadata: {
        userId: current.userId,
        userName: current.user.name,
        workDate: dbDateToDateOnly(current.workDate),
        startTime: current.startTime,
        endTime: current.endTime,
        area: current.area,
      },
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    };
    this.eventEmitter.emit(DOMAIN_EVENTS.SHIFT_DELETED, event);

    return { success: true, id: current.id };
  }

  // ------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------

  private async findShift(branchId: number, id: number): Promise<ShiftWithRelations> {
    const shift = await this.prisma.workShift.findFirst({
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
  private async assertAssignableUser(branchId: number, userId: number): Promise<string> {
    const membership = await this.prisma.userBranch.findUnique({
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

  private async getBranchTimezone(branchId: number): Promise<string> {
    const branch = await this.prisma.branch.findUnique({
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
    branchId: number,
    timezone: string,
    values: ShiftValues,
    excludeShiftId?: number,
  ): Promise<void> {
    const candidates = await this.prisma.workShift.findMany({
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

  private emitShiftEvent(
    eventName: string,
    shift: ShiftWithRelations,
    actor: AuthUser,
    meta: RequestMeta,
    metadata: Record<string, unknown>,
  ): void {
    const event: ManagementEvent = {
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      entityId: shift.id,
      metadata: { ...metadata, userName: shift.user.name },
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    };
    this.eventEmitter.emit(eventName, event);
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
