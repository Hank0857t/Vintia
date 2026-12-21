import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CatalogListQuery,
  CreateBrandInput,
  CreateCategoryInput,
  CreateSupplierInput,
  UpdateBrandInput,
  UpdateCategoryInput,
  UpdateSupplierInput,
} from '@vintia/shared';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { lockCatalogName } from '../common/prisma-locks';
import { PrismaService } from '../prisma/prisma.service';

// ------------------------------------------------------------------
// Categorías
// ------------------------------------------------------------------

export interface CategoryResponse {
  id: number;
  name: string;
  description: string | null;
  isActive: boolean;
  productCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const categoryInclude = {
  _count: { select: { products: true } },
} satisfies Prisma.CategoryInclude;

type CategoryWithCount = Prisma.CategoryGetPayload<{ include: typeof categoryInclude }>;

function toCategoryResponse(category: CategoryWithCount): CategoryResponse {
  return {
    id: category.id,
    name: category.name,
    description: category.description,
    isActive: category.isActive,
    productCount: category._count.products,
    createdAt: category.createdAt,
    updatedAt: category.updatedAt,
  };
}

function buildActivity(
  actor: AuthUser,
  meta: RequestMeta,
  action: string,
  entityType: string,
  entityId: number,
  metadata: Record<string, unknown>,
): ActivityRecordInput {
  return {
    branchId: actor.branchId,
    actorType: 'USER',
    actorId: String(actor.id),
    actorName: actor.name,
    action,
    entityType,
    entityId: String(entityId),
    metadata,
    ip: meta.ip,
    deviceInfo: meta.deviceInfo,
  };
}

/**
 * Categorías del catálogo global. `DELETE` desactiva (no borra) para no romper
 * productos ni historial; toda escritura queda en `ActivityLog` en la misma
 * transacción. El nombre es único sin distinguir mayúsculas/minúsculas.
 */
@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async list(query: CatalogListQuery): Promise<CategoryResponse[]> {
    const where: Prisma.CategoryWhereInput = {};
    if (query.isActive !== undefined) where.isActive = query.isActive;
    if (query.search) {
      where.name = { contains: query.search, mode: 'insensitive' };
    }
    const categories = await this.prisma.category.findMany({
      where,
      include: categoryInclude,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return categories.map(toCategoryResponse);
  }

  async create(
    input: CreateCategoryInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<CategoryResponse> {
    const created = await this.prisma.$transaction(async (tx) => {
      await lockCatalogName(tx, 'category', input.name);
      await this.assertNameAvailable(tx, input.name);
      const category = await tx.category.create({
        data: { name: input.name, description: input.description ?? null },
        include: categoryInclude,
      });
      await this.activity.record(
        buildActivity(actor, meta, 'category.created', 'Category', category.id, {
          name: category.name,
          description: category.description,
        }),
        tx,
      );
      return category;
    });
    return toCategoryResponse(created);
  }

  async update(
    id: number,
    input: UpdateCategoryInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<CategoryResponse> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.category.findUnique({ where: { id }, include: categoryInclude });
      if (!existing) throw new NotFoundException('La categoría no existe.');

      if (input.name !== undefined && input.name !== existing.name) {
        await lockCatalogName(tx, 'category', input.name);
        await this.assertNameAvailable(tx, input.name, id);
      }

      const next = {
        name: input.name ?? existing.name,
        description: input.description !== undefined ? input.description : existing.description,
        isActive: input.isActive ?? existing.isActive,
      };
      const changedFields: string[] = [];
      if (next.name !== existing.name) changedFields.push('name');
      if (next.description !== existing.description) changedFields.push('description');
      if (next.isActive !== existing.isActive) changedFields.push('isActive');
      if (changedFields.length === 0) {
        return existing;
      }

      const category = await tx.category.update({
        where: { id },
        data: next,
        include: categoryInclude,
      });
      const contentChanged = changedFields.some((field) => field !== 'isActive');
      const action =
        !contentChanged && next.isActive !== existing.isActive
          ? next.isActive
            ? 'category.reactivated'
            : 'category.deactivated'
          : 'category.updated';
      await this.activity.record(
        buildActivity(actor, meta, action, 'Category', id, {
          changedFields,
          before: { name: existing.name, description: existing.description, isActive: existing.isActive },
          name: category.name,
          description: category.description,
          isActive: category.isActive,
        }),
        tx,
      );
      return category;
    });
    return toCategoryResponse(updated);
  }

  async remove(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.category.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('La categoría no existe.');
      if (!existing.isActive) return;
      await tx.category.update({ where: { id }, data: { isActive: false } });
      await this.activity.record(
        buildActivity(actor, meta, 'category.deactivated', 'Category', id, {
          name: existing.name,
        }),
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
    const duplicate = await tx.category.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId !== undefined ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException('Ya existe una categoría con ese nombre.');
    }
  }
}

// ------------------------------------------------------------------
// Marcas
// ------------------------------------------------------------------

export interface BrandResponse {
  id: number;
  name: string;
  isActive: boolean;
  productCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const brandInclude = {
  _count: { select: { products: true } },
} satisfies Prisma.BrandInclude;

type BrandWithCount = Prisma.BrandGetPayload<{ include: typeof brandInclude }>;

function toBrandResponse(brand: BrandWithCount): BrandResponse {
  return {
    id: brand.id,
    name: brand.name,
    isActive: brand.isActive,
    productCount: brand._count.products,
    createdAt: brand.createdAt,
    updatedAt: brand.updatedAt,
  };
}

@Injectable()
export class BrandsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async list(query: CatalogListQuery): Promise<BrandResponse[]> {
    const where: Prisma.BrandWhereInput = {};
    if (query.isActive !== undefined) where.isActive = query.isActive;
    if (query.search) {
      where.name = { contains: query.search, mode: 'insensitive' };
    }
    const brands = await this.prisma.brand.findMany({
      where,
      include: brandInclude,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return brands.map(toBrandResponse);
  }

  async create(input: CreateBrandInput, actor: AuthUser, meta: RequestMeta): Promise<BrandResponse> {
    const created = await this.prisma.$transaction(async (tx) => {
      await lockCatalogName(tx, 'brand', input.name);
      await this.assertNameAvailable(tx, input.name);
      const brand = await tx.brand.create({
        data: { name: input.name },
        include: brandInclude,
      });
      await this.activity.record(
        buildActivity(actor, meta, 'brand.created', 'Brand', brand.id, { name: brand.name }),
        tx,
      );
      return brand;
    });
    return toBrandResponse(created);
  }

  async update(
    id: number,
    input: UpdateBrandInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<BrandResponse> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.brand.findUnique({ where: { id }, include: brandInclude });
      if (!existing) throw new NotFoundException('La marca no existe.');

      if (input.name !== undefined && input.name !== existing.name) {
        await lockCatalogName(tx, 'brand', input.name);
        await this.assertNameAvailable(tx, input.name, id);
      }

      const next = {
        name: input.name ?? existing.name,
        isActive: input.isActive ?? existing.isActive,
      };
      const changedFields: string[] = [];
      if (next.name !== existing.name) changedFields.push('name');
      if (next.isActive !== existing.isActive) changedFields.push('isActive');
      if (changedFields.length === 0) return existing;

      const brand = await tx.brand.update({
        where: { id },
        data: next,
        include: brandInclude,
      });
      const contentChanged = changedFields.includes('name');
      const action =
        !contentChanged && next.isActive !== existing.isActive
          ? next.isActive
            ? 'brand.reactivated'
            : 'brand.deactivated'
          : 'brand.updated';
      await this.activity.record(
        buildActivity(actor, meta, action, 'Brand', id, {
          changedFields,
          before: { name: existing.name, isActive: existing.isActive },
          name: brand.name,
          isActive: brand.isActive,
        }),
        tx,
      );
      return brand;
    });
    return toBrandResponse(updated);
  }

  async remove(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.brand.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('La marca no existe.');
      if (!existing.isActive) return;
      await tx.brand.update({ where: { id }, data: { isActive: false } });
      await this.activity.record(
        buildActivity(actor, meta, 'brand.deactivated', 'Brand', id, { name: existing.name }),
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
    const duplicate = await tx.brand.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId !== undefined ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException('Ya existe una marca con ese nombre.');
    }
  }
}

// ------------------------------------------------------------------
// Proveedores
// ------------------------------------------------------------------

export interface SupplierResponse {
  id: number;
  name: string;
  taxId: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  isActive: boolean;
  purchaseCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const supplierInclude = {
  _count: { select: { purchases: true } },
} satisfies Prisma.SupplierInclude;

type SupplierWithCount = Prisma.SupplierGetPayload<{ include: typeof supplierInclude }>;

function toSupplierResponse(supplier: SupplierWithCount): SupplierResponse {
  return {
    id: supplier.id,
    name: supplier.name,
    taxId: supplier.taxId,
    contactName: supplier.contactName,
    phone: supplier.phone,
    email: supplier.email,
    address: supplier.address,
    isActive: supplier.isActive,
    purchaseCount: supplier._count.purchases,
    createdAt: supplier.createdAt,
    updatedAt: supplier.updatedAt,
  };
}

@Injectable()
export class SuppliersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async list(query: CatalogListQuery): Promise<SupplierResponse[]> {
    const where: Prisma.SupplierWhereInput = {};
    if (query.isActive !== undefined) where.isActive = query.isActive;
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { taxId: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    const suppliers = await this.prisma.supplier.findMany({
      where,
      include: supplierInclude,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return suppliers.map(toSupplierResponse);
  }

  async create(
    input: CreateSupplierInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<SupplierResponse> {
    const created = await this.prisma.$transaction(async (tx) => {
      await lockCatalogName(tx, 'supplier', input.name);
      await this.assertNameAvailable(tx, input.name);
      const supplier = await tx.supplier.create({
        data: {
          name: input.name,
          taxId: input.taxId ?? null,
          contactName: input.contactName ?? null,
          phone: input.phone ?? null,
          email: input.email ?? null,
          address: input.address ?? null,
        },
        include: supplierInclude,
      });
      await this.activity.record(
        buildActivity(actor, meta, 'supplier.created', 'Supplier', supplier.id, {
          name: supplier.name,
          taxId: supplier.taxId,
        }),
        tx,
      );
      return supplier;
    });
    return toSupplierResponse(created);
  }

  async update(
    id: number,
    input: UpdateSupplierInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<SupplierResponse> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.supplier.findUnique({ where: { id }, include: supplierInclude });
      if (!existing) throw new NotFoundException('El proveedor no existe.');

      if (input.name !== undefined && input.name !== existing.name) {
        await lockCatalogName(tx, 'supplier', input.name);
        await this.assertNameAvailable(tx, input.name, id);
      }

      const next = {
        name: input.name ?? existing.name,
        taxId: input.taxId !== undefined ? input.taxId : existing.taxId,
        contactName: input.contactName !== undefined ? input.contactName : existing.contactName,
        phone: input.phone !== undefined ? input.phone : existing.phone,
        email: input.email !== undefined ? input.email : existing.email,
        address: input.address !== undefined ? input.address : existing.address,
        isActive: input.isActive ?? existing.isActive,
      };
      const changedFields: string[] = [];
      (Object.keys(next) as Array<keyof typeof next>).forEach((field) => {
        if (next[field] !== existing[field]) changedFields.push(field);
      });
      if (changedFields.length === 0) return existing;

      const supplier = await tx.supplier.update({
        where: { id },
        data: next,
        include: supplierInclude,
      });
      const contentChanged = changedFields.some((field) => field !== 'isActive');
      const action =
        !contentChanged && next.isActive !== existing.isActive
          ? next.isActive
            ? 'supplier.reactivated'
            : 'supplier.deactivated'
          : 'supplier.updated';
      await this.activity.record(
        buildActivity(actor, meta, action, 'Supplier', id, {
          changedFields,
          name: supplier.name,
          before: { name: existing.name, isActive: existing.isActive },
        }),
        tx,
      );
      return supplier;
    });
    return toSupplierResponse(updated);
  }

  async remove(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.supplier.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('El proveedor no existe.');
      if (!existing.isActive) return;
      await tx.supplier.update({ where: { id }, data: { isActive: false } });
      await this.activity.record(
        buildActivity(actor, meta, 'supplier.deactivated', 'Supplier', id, {
          name: existing.name,
        }),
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
    const duplicate = await tx.supplier.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId !== undefined ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException('Ya existe un proveedor con ese nombre.');
    }
  }
}
