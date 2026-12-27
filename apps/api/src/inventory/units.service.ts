import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CatalogListQuery,
  CreateUnitInput,
  UpdateUnitInput,
} from '@vintia/shared';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { lockCatalogName } from '../common/prisma-locks';
import { PrismaService } from '../prisma/prisma.service';

export interface UnitResponse {
  id: number;
  name: string;
  abbreviation: string;
  isActive: boolean;
  productCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const unitInclude = {
  _count: { select: { products: true } },
} satisfies Prisma.UnitInclude;

type UnitWithCount = Prisma.UnitGetPayload<{ include: typeof unitInclude }>;

function toUnitResponse(unit: UnitWithCount): UnitResponse {
  return {
    id: unit.id,
    name: unit.name,
    abbreviation: unit.abbreviation,
    isActive: unit.isActive,
    productCount: unit._count.products,
    createdAt: unit.createdAt,
    updatedAt: unit.updatedAt,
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
    entityType: 'Unit',
    entityId: String(entityId),
    metadata,
    ip: meta.ip,
    deviceInfo: meta.deviceInfo,
  };
}

function normalizeAbbreviation(value: string): string {
  return value.trim().toUpperCase();
}

/**
 * Catálogo global de unidades de medida (`Unidad`, `Botella`, `Caja`...).
 * Desactivar una unidad no borra productos ni historial; toda escritura queda
 * en `ActivityLog` en la misma transacción.
 */
@Injectable()
export class UnitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async list(query: CatalogListQuery): Promise<UnitResponse[]> {
    const where: Prisma.UnitWhereInput = {};
    if (query.isActive !== undefined) where.isActive = query.isActive;
    if (query.search) {
      const search = query.search.trim();
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { abbreviation: { contains: search, mode: 'insensitive' } },
      ];
    }
    const units = await this.prisma.unit.findMany({
      where,
      include: unitInclude,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return units.map(toUnitResponse);
  }

  async create(
    input: CreateUnitInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<UnitResponse> {
    const name = input.name.trim();
    const abbreviation = normalizeAbbreviation(input.abbreviation);
    const created = await this.prisma.$transaction(async (tx) => {
      await lockCatalogName(tx, 'unit', name);
      await this.assertAvailable(tx, name, abbreviation);
      const unit = await tx.unit.create({
        data: { name, abbreviation },
        include: unitInclude,
      });
      await this.activity.record(
        buildActivity(actor, meta, 'unit.created', unit.id, { name, abbreviation }),
        tx,
      );
      return unit;
    });
    return toUnitResponse(created);
  }

  async update(
    id: number,
    input: UpdateUnitInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<UnitResponse> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.unit.findUnique({ where: { id }, include: unitInclude });
      if (!existing) throw new NotFoundException('La unidad de medida no existe.');
      const name = input.name?.trim() ?? existing.name;
      const abbreviation =
        input.abbreviation !== undefined
          ? normalizeAbbreviation(input.abbreviation)
          : existing.abbreviation;
      const isActive = input.isActive ?? existing.isActive;

      const changedFields: string[] = [];
      if (name !== existing.name) changedFields.push('name');
      if (abbreviation !== existing.abbreviation) changedFields.push('abbreviation');
      if (isActive !== existing.isActive) changedFields.push('isActive');
      if (changedFields.length === 0) return existing;

      if (name !== existing.name || abbreviation !== existing.abbreviation) {
        await lockCatalogName(tx, 'unit', name);
        await this.assertAvailable(tx, name, abbreviation, id);
      }
      const unit = await tx.unit.update({
        where: { id },
        data: { name, abbreviation, isActive },
        include: unitInclude,
      });
      const contentChanged =
        name !== existing.name || abbreviation !== existing.abbreviation;
      const action = contentChanged
        ? 'unit.updated'
        : isActive
          ? 'unit.reactivated'
          : 'unit.deactivated';
      await this.activity.record(
        buildActivity(actor, meta, action, id, {
          name,
          abbreviation,
          isActive,
          changedFields,
          before: {
            name: existing.name,
            abbreviation: existing.abbreviation,
            isActive: existing.isActive,
          },
        }),
        tx,
      );
      return unit;
    });
    return toUnitResponse(updated);
  }

  async remove(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.unit.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('La unidad de medida no existe.');
      if (!existing.isActive) return;
      await tx.unit.update({ where: { id }, data: { isActive: false } });
      await this.activity.record(
        buildActivity(actor, meta, 'unit.deactivated', id, {
          name: existing.name,
          abbreviation: existing.abbreviation,
        }),
        tx,
      );
    });
    return { success: true, id };
  }

  private async assertAvailable(
    tx: Prisma.TransactionClient,
    name: string,
    abbreviation: string,
    excludeId?: number,
  ): Promise<void> {
    const exclude = excludeId !== undefined ? { id: { not: excludeId } } : {};
    const duplicateName = await tx.unit.findFirst({
      where: { name: { equals: name, mode: 'insensitive' }, ...exclude },
      select: { id: true },
    });
    if (duplicateName) {
      throw new ConflictException('Ya existe una unidad de medida con ese nombre.');
    }
    const duplicateAbbreviation = await tx.unit.findFirst({
      where: { abbreviation: { equals: abbreviation, mode: 'insensitive' }, ...exclude },
      select: { id: true },
    });
    if (duplicateAbbreviation) {
      throw new ConflictException('Ya existe una unidad de medida con esa abreviatura.');
    }
  }
}
