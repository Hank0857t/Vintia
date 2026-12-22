import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CatalogListQuery,
  CreateWorkAreaInput,
  UpdateWorkAreaInput,
} from '@vintia/shared';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { lockCatalogName } from '../common/prisma-locks';
import { PrismaService } from '../prisma/prisma.service';

export interface WorkAreaResponse {
  id: number;
  name: string;
  isActive: boolean;
  userCount: number;
  shiftCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const workAreaInclude = {
  _count: { select: { users: true, workShifts: true } },
} satisfies Prisma.WorkAreaInclude;

type WorkAreaWithCounts = Prisma.WorkAreaGetPayload<{ include: typeof workAreaInclude }>;

function toWorkAreaResponse(area: WorkAreaWithCounts): WorkAreaResponse {
  return {
    id: area.id,
    name: area.name,
    isActive: area.isActive,
    userCount: area._count.users,
    shiftCount: area._count.workShifts,
    createdAt: area.createdAt,
    updatedAt: area.updatedAt,
  };
}

function buildActivity(
  actor: AuthUser,
  meta: RequestMeta,
  action: string,
  entityId: number,
  metadata: Record<string, unknown>,
): ActivityRecordInput {
  return {
    branchId: actor.branchId,
    actorType: 'USER',
    actorId: String(actor.id),
    actorName: actor.name,
    action,
    entityType: 'WorkArea',
    entityId: String(entityId),
    metadata,
    ip: meta.ip,
    deviceInfo: meta.deviceInfo,
  };
}

/**
 * Áreas de trabajo del personal (Salón, Barra, Cocina, Caja...). Catálogo
 * global separado de las áreas de preparación de productos. Desactivar un área
 * no borra usuarios ni turnos históricos.
 */
@Injectable()
export class WorkAreasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async list(query: CatalogListQuery): Promise<WorkAreaResponse[]> {
    const where: Prisma.WorkAreaWhereInput = {};
    if (query.isActive !== undefined) where.isActive = query.isActive;
    if (query.search) {
      where.name = { contains: query.search.trim(), mode: 'insensitive' };
    }
    const areas = await this.prisma.workArea.findMany({
      where,
      include: workAreaInclude,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return areas.map(toWorkAreaResponse);
  }

  async create(
    input: CreateWorkAreaInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<WorkAreaResponse> {
    const name = input.name.trim();
    const created = await this.prisma.$transaction(async (tx) => {
      await lockCatalogName(tx, 'work_area', name);
      await this.assertNameAvailable(tx, name);
      const area = await tx.workArea.create({
        data: { name },
        include: workAreaInclude,
      });
      await this.activity.record(
        buildActivity(actor, meta, 'work_area.created', area.id, { name }),
        tx,
      );
      return area;
    });
    return toWorkAreaResponse(created);
  }

  async update(
    id: number,
    input: UpdateWorkAreaInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<WorkAreaResponse> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.workArea.findUnique({
        where: { id },
        include: workAreaInclude,
      });
      if (!existing) throw new NotFoundException('El área de trabajo no existe.');
      const name = input.name?.trim() ?? existing.name;
      const isActive = input.isActive ?? existing.isActive;
      const changedFields: string[] = [];
      if (name !== existing.name) changedFields.push('name');
      if (isActive !== existing.isActive) changedFields.push('isActive');
      if (changedFields.length === 0) return existing;

      if (name !== existing.name) {
        await lockCatalogName(tx, 'work_area', name);
        await this.assertNameAvailable(tx, name, id);
      }
      const area = await tx.workArea.update({
        where: { id },
        data: { name, isActive },
        include: workAreaInclude,
      });
      const action =
        isActive && !existing.isActive ? 'work_area.reactivated' : 'work_area.updated';
      await this.activity.record(
        buildActivity(actor, meta, action, id, {
          name,
          changedFields,
          before: { name: existing.name, isActive: existing.isActive },
          isActive,
        }),
        tx,
      );
      return area;
    });
    return toWorkAreaResponse(updated);
  }

  async remove(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.workArea.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('El área de trabajo no existe.');
      if (!existing.isActive) return;
      await tx.workArea.update({ where: { id }, data: { isActive: false } });
      await this.activity.record(
        buildActivity(actor, meta, 'work_area.deactivated', id, { name: existing.name }),
        tx,
      );
    });
    return { success: true, id };
  }

  private async assertNameAvailable(
    tx: Prisma.TransactionClient,
    name: string,
    excludeId?: number,
  ): Promise<void> {
    const duplicate = await tx.workArea.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId !== undefined ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException('Ya existe un área de trabajo con ese nombre.');
    }
  }
}
