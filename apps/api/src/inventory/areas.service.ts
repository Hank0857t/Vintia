import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CatalogListQuery,
  CreateAreaInput,
  UpdateAreaInput,
} from '@vintia/shared';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { lockCatalogName } from '../common/prisma-locks';
import { PrismaService } from '../prisma/prisma.service';

export interface AreaResponse {
  id: number;
  name: string;
  color: string;
  isActive: boolean;
  productCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const areaInclude = {
  _count: { select: { products: true } },
} satisfies Prisma.AreaInclude;

type AreaWithCounts = Prisma.AreaGetPayload<{ include: typeof areaInclude }>;

function toAreaResponse(area: AreaWithCounts): AreaResponse {
  return {
    id: area.id,
    name: area.name,
    color: area.color,
    isActive: area.isActive,
    productCount: area._count.products,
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
    entityType: 'Area',
    entityId: String(entityId),
    metadata,
    ip: meta.ip,
    deviceInfo: meta.deviceInfo,
  };
}

/**
 * Áreas de preparación del catálogo global (Barra, Cocina u otras propias).
 * Desactivar un área no borra productos, usuarios ni turnos históricos.
 */
@Injectable()
export class AreasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async list(query: CatalogListQuery): Promise<AreaResponse[]> {
    const where: Prisma.AreaWhereInput = {};
    if (query.isActive !== undefined) where.isActive = query.isActive;
    if (query.search) {
      where.name = { contains: query.search.trim(), mode: 'insensitive' };
    }
    const areas = await this.prisma.area.findMany({
      where,
      include: areaInclude,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return areas.map(toAreaResponse);
  }

  async create(
    input: CreateAreaInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<AreaResponse> {
    const name = input.name.trim();
    const color = input.color ?? '#6b7280';
    const created = await this.prisma.$transaction(async (tx) => {
      await lockCatalogName(tx, 'area', name);
      await this.assertNameAvailable(tx, name);
      const area = await tx.area.create({
        data: { name, color },
        include: areaInclude,
      });
      await this.activity.record(
        buildActivity(actor, meta, 'area.created', area.id, { name, color }),
        tx,
      );
      return area;
    });
    return toAreaResponse(created);
  }

  async update(
    id: number,
    input: UpdateAreaInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<AreaResponse> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.area.findUnique({
        where: { id },
        include: areaInclude,
      });
      if (!existing) throw new NotFoundException('El área no existe.');
      const name = input.name?.trim() ?? existing.name;
      const color = input.color ?? existing.color;
      const isActive = input.isActive ?? existing.isActive;
      const changedFields: string[] = [];
      if (name !== existing.name) changedFields.push('name');
      if (color !== existing.color) changedFields.push('color');
      if (isActive !== existing.isActive) changedFields.push('isActive');
      if (changedFields.length === 0) return existing;

      if (name !== existing.name) {
        await lockCatalogName(tx, 'area', name);
        await this.assertNameAvailable(tx, name, id);
      }
      const area = await tx.area.update({
        where: { id },
        data: { name, color, isActive },
        include: areaInclude,
      });
      const action =
        isActive && !existing.isActive ? 'area.reactivated' : 'area.updated';
      await this.activity.record(
        buildActivity(actor, meta, action, id, {
          name,
          color: input.color !== undefined ? color : undefined,
          changedFields,
        }),
        tx,
      );
      return area;
    });
    return toAreaResponse(updated);
  }

  async remove(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.area.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('El área no existe.');
      if (!existing.isActive) return;
      await tx.area.update({ where: { id }, data: { isActive: false } });
      await this.activity.record(
        buildActivity(actor, meta, 'area.deactivated', id, { name: existing.name }),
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
    const duplicate = await tx.area.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId !== undefined ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException('Ya existe un área con ese nombre.');
    }
  }
}
