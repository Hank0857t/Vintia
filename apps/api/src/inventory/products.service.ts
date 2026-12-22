import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  AreaRef,
  CreateProductInput,
  ListProductsQuery,
  UpdateProductInput,
} from '@vintia/shared';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import {
  dec,
  formatMoney,
  formatQuantity,
  formatRate,
} from '../common/money';
import { isPrismaUniqueError } from '../common/prisma-errors';
import {
  lockCatalogName,
  lockProductRow,
  lockStockProduct,
} from '../common/prisma-locks';
import { PrismaService } from '../prisma/prisma.service';

const productInclude = {
  category: { select: { id: true, name: true, isActive: true } },
  brand: { select: { id: true, name: true, isActive: true } },
  area: { select: { id: true, name: true, color: true } },
  stockLevels: {
    select: { branchId: true, quantity: true, minStock: true, updatedAt: true },
  },
} satisfies Prisma.ProductInclude;

type ProductWithRelations = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

export interface ProductStockResponse {
  quantity: string;
  minStock: string;
  lowStock: boolean;
  updatedAt: Date | null;
}

export interface ProductResponse {
  id: number;
  categoryId: number;
  category: { id: number; name: string; isActive: boolean };
  brandId: number | null;
  brand: { id: number; name: string; isActive: boolean } | null;
  name: string;
  sku: string | null;
  barcode: string | null;
  description: string | null;
  area: AreaRef;
  salePrice: string;
  priceIncludesIgv: boolean;
  taxRate: string;
  cost: string;
  unit: string;
  isActive: boolean;
  stock: ProductStockResponse;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProductListResponse {
  items: ProductResponse[];
  total: number;
  page: number;
  pageSize: number;
}

export function toProductResponse(product: ProductWithRelations, branchId: number): ProductResponse {
  const level = product.stockLevels.find((item) => item.branchId === branchId);
  const quantity = level?.quantity ?? new Prisma.Decimal(0);
  const minStock = level?.minStock ?? new Prisma.Decimal(0);
  return {
    id: product.id,
    categoryId: product.categoryId,
    category: product.category,
    brandId: product.brandId,
    brand: product.brand,
    name: product.name,
    sku: product.sku,
    barcode: product.barcode,
    description: product.description,
    area: product.area,
    salePrice: formatMoney(product.salePrice),
    priceIncludesIgv: product.priceIncludesIgv,
    taxRate: formatRate(product.taxRate),
    cost: formatMoney(product.cost),
    unit: product.unit,
    isActive: product.isActive,
    stock: {
      quantity: formatQuantity(quantity),
      minStock: formatQuantity(minStock),
      lowStock: quantity.lessThanOrEqualTo(minStock),
      updatedAt: level?.updatedAt ?? null,
    },
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };
}

function buildActivity(
  actor: AuthUser,
  meta: RequestMeta,
  action: string,
  entityType: string,
  entityId: number | string,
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
 * Productos del catálogo global. El stock y el stock mínimo son por local
 * (`StockLevel`): las operaciones se hacen sobre el local de la petición.
 * Los cambios de precio/costo se registran en `ProductPriceHistory` y toda
 * escritura en `ActivityLog`, dentro de la misma transacción.
 */
@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async list(actor: AuthUser, query: ListProductsQuery): Promise<ProductListResponse> {
    const where: Prisma.ProductWhereInput = {};
    if (query.categoryId !== undefined) where.categoryId = query.categoryId;
    if (query.brandId !== undefined) where.brandId = query.brandId;
    if (query.areaId !== undefined) where.areaId = query.areaId;
    if (query.isActive !== undefined) where.isActive = query.isActive;
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { sku: { contains: query.search, mode: 'insensitive' } },
        { barcode: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const [total, products] = await this.prisma.$transaction([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        include: productInclude,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: products.map((product) => toProductResponse(product, actor.branchId)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async getById(actor: AuthUser, id: number): Promise<ProductResponse> {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: productInclude,
    });
    if (!product) throw new NotFoundException('El producto no existe.');
    return toProductResponse(product, actor.branchId);
  }

  async create(
    input: CreateProductInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<ProductResponse> {
    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertCategoryUsable(tx, input.categoryId);
      await this.assertAreaUsable(tx, input.areaId);
      if (input.brandId !== null && input.brandId !== undefined) {
        await this.assertBrandUsable(tx, input.brandId);
      }
      if (input.sku) {
        await lockCatalogName(tx, 'product-sku', input.sku);
        const duplicate = await tx.product.findUnique({ where: { sku: input.sku } });
        if (duplicate) throw new ConflictException('Ya existe un producto con ese SKU.');
      }
      const settings = await tx.localSettings.findUnique({
        where: { branchId: actor.branchId },
        select: { taxRate: true },
      });
      const taxRate =
        input.taxRate !== undefined
          ? dec(input.taxRate)
          : (settings?.taxRate ?? new Prisma.Decimal(18));

      let product: ProductWithRelations;
      try {
        product = await tx.product.create({
          data: {
            categoryId: input.categoryId,
            brandId: input.brandId ?? null,
            name: input.name,
            sku: input.sku ?? null,
            barcode: input.barcode ?? null,
            description: input.description ?? null,
            areaId: input.areaId,
            salePrice: dec(input.salePrice),
            priceIncludesIgv: input.priceIncludesIgv,
            taxRate,
            cost: dec(input.cost),
            unit: input.unit,
            isActive: true,
          },
          include: productInclude,
        });
      } catch (error: unknown) {
        if (isPrismaUniqueError(error)) {
          throw new ConflictException('Ya existe un producto con ese SKU.');
        }
        throw error;
      }

      const initialStock = dec(input.initialStock);
      await lockStockProduct(tx, actor.branchId, product.id);
      await tx.stockLevel.upsert({
        where: { productId_branchId: { productId: product.id, branchId: actor.branchId } },
        update: { minStock: dec(input.minStock), quantity: initialStock },
        create: {
          productId: product.id,
          branchId: actor.branchId,
          quantity: initialStock,
          minStock: dec(input.minStock),
        },
      });

      await this.activity.record(
        buildActivity(actor, meta, 'product.created', 'Product', product.id, {
          name: product.name,
          categoryId: product.categoryId,
          brandId: product.brandId,
          areaId: product.areaId,
          areaName: product.area.name,
          salePrice: formatMoney(product.salePrice),
          priceIncludesIgv: product.priceIncludesIgv,
          taxRate: formatRate(product.taxRate),
          cost: formatMoney(product.cost),
          unit: product.unit,
          minStock: formatQuantity(dec(input.minStock)),
          initialStock: formatQuantity(initialStock),
        }),
        tx,
      );

      if (initialStock.greaterThan(0)) {
        const reason = input.initialStockReason ?? 'Stock inicial';
        const movement = await tx.inventoryMovement.create({
          data: {
            branchId: actor.branchId,
            productId: product.id,
            type: 'AJUSTE',
            quantity: initialStock,
            unitCost: dec(input.cost),
            reason,
            createdById: actor.id,
          },
        });
        await this.activity.record(
          buildActivity(actor, meta, 'stock.adjusted', 'InventoryMovement', movement.id, {
            movementType: 'AJUSTE',
            productId: product.id,
            productName: product.name,
            quantity: formatQuantity(initialStock),
            previousQuantity: formatQuantity(new Prisma.Decimal(0)),
            newQuantity: formatQuantity(initialStock),
            reason,
          }),
          tx,
        );
      }

      return tx.product.findUniqueOrThrow({ where: { id: product.id }, include: productInclude });
    });
    return toProductResponse(created, actor.branchId);
  }

  async update(
    id: number,
    input: UpdateProductInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<ProductResponse> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const locked = await lockProductRow(tx, id);
      if (!locked) throw new NotFoundException('El producto no existe.');
      const existing = await tx.product.findUnique({ where: { id }, include: productInclude });
      if (!existing) throw new NotFoundException('El producto no existe.');

      if (input.categoryId !== undefined && input.categoryId !== existing.categoryId) {
        await this.assertCategoryUsable(tx, input.categoryId);
      }
      if (
        input.brandId !== undefined &&
        input.brandId !== null &&
        input.brandId !== existing.brandId
      ) {
        await this.assertBrandUsable(tx, input.brandId);
      }
      if (input.areaId !== undefined && input.areaId !== existing.areaId) {
        await this.assertAreaUsable(tx, input.areaId);
      }

      const nextSku = input.sku !== undefined ? input.sku : existing.sku;
      if (nextSku !== existing.sku && nextSku !== null) {
        await lockCatalogName(tx, 'product-sku', nextSku);
        const duplicate = await tx.product.findFirst({
          where: { sku: nextSku, id: { not: id } },
          select: { id: true },
        });
        if (duplicate) throw new ConflictException('Ya existe un producto con ese SKU.');
      }

      const next = {
        categoryId: input.categoryId ?? existing.categoryId,
        brandId: input.brandId !== undefined ? input.brandId : existing.brandId,
        name: input.name ?? existing.name,
        sku: nextSku,
        barcode: input.barcode !== undefined ? input.barcode : existing.barcode,
        description: input.description !== undefined ? input.description : existing.description,
        areaId: input.areaId ?? existing.areaId,
        salePrice: input.salePrice !== undefined ? dec(input.salePrice) : existing.salePrice,
        priceIncludesIgv: input.priceIncludesIgv ?? existing.priceIncludesIgv,
        taxRate: input.taxRate !== undefined ? dec(input.taxRate) : existing.taxRate,
        cost: input.cost !== undefined ? dec(input.cost) : existing.cost,
        unit: input.unit ?? existing.unit,
        isActive: input.isActive ?? existing.isActive,
      };

      const changedFields: string[] = [];
      if (next.categoryId !== existing.categoryId) changedFields.push('categoryId');
      if (next.brandId !== existing.brandId) changedFields.push('brandId');
      if (next.name !== existing.name) changedFields.push('name');
      if (next.sku !== existing.sku) changedFields.push('sku');
      if (next.barcode !== existing.barcode) changedFields.push('barcode');
      if (next.description !== existing.description) changedFields.push('description');
      if (next.areaId !== existing.areaId) changedFields.push('areaId');
      if (!next.salePrice.equals(existing.salePrice)) changedFields.push('salePrice');
      if (next.priceIncludesIgv !== existing.priceIncludesIgv) changedFields.push('priceIncludesIgv');
      if (!next.taxRate.equals(existing.taxRate)) changedFields.push('taxRate');
      if (!next.cost.equals(existing.cost)) changedFields.push('cost');
      if (next.unit !== existing.unit) changedFields.push('unit');
      if (next.isActive !== existing.isActive) changedFields.push('isActive');

      const currentLevel = existing.stockLevels.find((level) => level.branchId === actor.branchId);
      const currentMinStock = currentLevel?.minStock ?? new Prisma.Decimal(0);
      const nextMinStock = input.minStock !== undefined ? dec(input.minStock) : currentMinStock;
      if (!nextMinStock.equals(currentMinStock)) changedFields.push('minStock');

      if (changedFields.length === 0) return existing;

      const priceChanged =
        !next.salePrice.equals(existing.salePrice) || !next.cost.equals(existing.cost);
      let product: ProductWithRelations;
      try {
        product = await tx.product.update({
          where: { id },
          data: {
            categoryId: next.categoryId,
            brandId: next.brandId,
            name: next.name,
            sku: next.sku,
            barcode: next.barcode,
            description: next.description,
            areaId: next.areaId,
            salePrice: next.salePrice,
            priceIncludesIgv: next.priceIncludesIgv,
            taxRate: next.taxRate,
            cost: next.cost,
            unit: next.unit,
            isActive: next.isActive,
          },
          include: productInclude,
        });
      } catch (error: unknown) {
        if (isPrismaUniqueError(error)) {
          throw new ConflictException('Ya existe un producto con ese SKU.');
        }
        throw error;
      }

      if (priceChanged) {
        await tx.productPriceHistory.create({
          data: {
            productId: id,
            previousPrice: existing.salePrice,
            newPrice: next.salePrice,
            previousCost: existing.cost,
            newCost: next.cost,
            reason: input.priceChangeReason ?? null,
            changedById: actor.id,
          },
        });
      }

      if (input.minStock !== undefined) {
        await lockStockProduct(tx, actor.branchId, id);
        await tx.stockLevel.upsert({
          where: { productId_branchId: { productId: id, branchId: actor.branchId } },
          update: { minStock: nextMinStock },
          create: {
            productId: id,
            branchId: actor.branchId,
            quantity: new Prisma.Decimal(0),
            minStock: nextMinStock,
          },
        });
      }

      const statusOnly =
        changedFields.length === 1 && changedFields[0] === 'isActive';
      const action = statusOnly
        ? next.isActive
          ? 'product.reactivated'
          : 'product.deactivated'
        : 'product.updated';
      await this.activity.record(
        buildActivity(actor, meta, action, 'Product', id, {
          changedFields,
          priceChanged,
          priceChangeReason: priceChanged ? input.priceChangeReason ?? null : null,
          before: {
            name: existing.name,
            salePrice: formatMoney(existing.salePrice),
            cost: formatMoney(existing.cost),
            taxRate: formatRate(existing.taxRate),
            isActive: existing.isActive,
            areaId: existing.areaId,
            minStock: formatQuantity(currentMinStock),
          },
          name: product.name,
          salePrice: formatMoney(next.salePrice),
          cost: formatMoney(next.cost),
          taxRate: formatRate(next.taxRate),
          priceIncludesIgv: next.priceIncludesIgv,
          areaId: next.areaId,
          areaName: changedFields.includes('areaId') ? product.area.name : undefined,
          isActive: next.isActive,
          minStock: formatQuantity(nextMinStock),
        }),
        tx,
      );

      return tx.product.findUniqueOrThrow({ where: { id }, include: productInclude });
    });
    return toProductResponse(updated, actor.branchId);
  }

  async remove(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockProductRow(tx, id);
      if (!locked) throw new NotFoundException('El producto no existe.');
      const existing = await tx.product.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('El producto no existe.');
      if (!existing.isActive) return;
      await tx.product.update({ where: { id }, data: { isActive: false } });
      await this.activity.record(
        buildActivity(actor, meta, 'product.deactivated', 'Product', id, {
          name: existing.name,
        }),
        tx,
      );
    });
    return { success: true, id };
  }

  private async assertCategoryUsable(
    tx: Prisma.TransactionClient,
    categoryId: number,
  ): Promise<void> {
    const category = await tx.category.findUnique({ where: { id: categoryId } });
    if (!category) throw new BadRequestException('La categoría indicada no existe.');
    if (!category.isActive) throw new BadRequestException('La categoría indicada está inactiva.');
  }

  private async assertAreaUsable(
    tx: Prisma.TransactionClient,
    areaId: number,
  ): Promise<void> {
    const area = await tx.area.findUnique({ where: { id: areaId } });
    if (!area) throw new BadRequestException('El área indicada no existe.');
    if (!area.isActive) throw new BadRequestException('El área indicada está inactiva.');
  }

  private async assertBrandUsable(
    tx: Prisma.TransactionClient,
    brandId: number,
  ): Promise<void> {
    const brand = await tx.brand.findUnique({ where: { id: brandId } });
    if (!brand) throw new BadRequestException('La marca indicada no existe.');
    if (!brand.isActive) throw new BadRequestException('La marca indicada está inactiva.');
  }
}
