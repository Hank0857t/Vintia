import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  AdjustStockInput,
  AreaRef,
  InventoryMovementType,
  ListAdjustmentsQuery,
  ListStockQuery,
} from '@vintia/shared';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { resolveDateRange } from '../common/date-range';
import { dec, formatMoney, formatQuantity } from '../common/money';
import { lockStockProduct } from '../common/prisma-locks';
import { PrismaService } from '../prisma/prisma.service';

export interface StockItemResponse {
  productId: number;
  product: {
    id: number;
    name: string;
    sku: string | null;
    unit: string;
    area: AreaRef;
    isActive: boolean;
    category: { id: number; name: string };
  };
  quantity: string;
  minStock: string;
  lowStock: boolean;
  updatedAt: Date;
}

export interface InventoryMovementResponse {
  id: number;
  branchId: number;
  productId: number;
  product: { id: number; name: string; sku: string | null; unit: string };
  type: InventoryMovementType;
  quantity: string;
  unitCost: string | null;
  reason: string | null;
  createdById: number | null;
  createdBy: { id: number; name: string } | null;
  createdAt: Date;
}

export interface AdjustmentListResponse {
  items: InventoryMovementResponse[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdjustStockResponse {
  movement: InventoryMovementResponse;
  stock: StockItemResponse;
}

const stockProductInclude = {
  category: { select: { id: true, name: true } },
  area: { select: { id: true, name: true, color: true } },
  unit: { select: { abbreviation: true } },
  stockLevels: {
    select: { branchId: true, quantity: true, minStock: true, updatedAt: true },
  },
} satisfies Prisma.ProductInclude;

type StockProduct = Prisma.ProductGetPayload<{ include: typeof stockProductInclude }>;

const movementInclude = {
  product: {
    select: { id: true, name: true, sku: true, unit: { select: { abbreviation: true } } },
  },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.InventoryMovementInclude;

type MovementWithRelations = Prisma.InventoryMovementGetPayload<{
  include: typeof movementInclude;
}>;

function toStockItem(product: StockProduct, branchId: number): StockItemResponse {
  const level = product.stockLevels.find((item) => item.branchId === branchId);
  const quantity = level?.quantity ?? new Prisma.Decimal(0);
  const minStock = level?.minStock ?? new Prisma.Decimal(0);
  return {
    productId: product.id,
    product: {
      id: product.id,
      name: product.name,
      sku: product.sku,
      unit: product.unit.abbreviation,
      area: product.area,
      isActive: product.isActive,
      category: product.category,
    },
    quantity: formatQuantity(quantity),
    minStock: formatQuantity(minStock),
    lowStock: quantity.lessThanOrEqualTo(minStock),
    updatedAt: level?.updatedAt ?? product.updatedAt,
  };
}

function toMovementResponse(movement: MovementWithRelations): InventoryMovementResponse {
  return {
    id: movement.id,
    branchId: movement.branchId,
    productId: movement.productId,
    product: { ...movement.product, unit: movement.product.unit.abbreviation },
    type: movement.type,
    quantity: formatQuantity(movement.quantity),
    unitCost: movement.unitCost ? formatMoney(movement.unitCost) : null,
    reason: movement.reason,
    createdById: movement.createdById,
    createdBy: movement.createdBy,
    createdAt: movement.createdAt,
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
 * Consulta de stock por local, alertas de stock mínimo y ajustes/mermas.
 * Los ajustes crean un `InventoryMovement` inmutable (nunca editan movimientos
 * anteriores) y actualizan `StockLevel` dentro de la misma transacción.
 */
@Injectable()
export class StockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async list(actor: AuthUser, query: ListStockQuery): Promise<StockItemResponse[]> {
    const items = await this.findStock(actor, query, false);
    return query.onlyLow ? items.filter((item) => item.lowStock) : items;
  }

  async alerts(actor: AuthUser, query: ListStockQuery): Promise<StockItemResponse[]> {
    const items = await this.findStock(actor, query, true);
    return items.filter((item) => item.lowStock);
  }

  async listAdjustments(
    actor: AuthUser,
    query: ListAdjustmentsQuery,
  ): Promise<AdjustmentListResponse> {
    const where: Prisma.InventoryMovementWhereInput = {
      branchId: actor.branchId,
      type: { in: ['AJUSTE', 'MERMA'] },
    };
    if (query.productId !== undefined) where.productId = query.productId;
    if (query.type !== undefined) where.type = query.type;
    if (query.from !== undefined || query.to !== undefined) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: actor.branchId },
        select: { timezone: true },
      });
      const range = resolveDateRange(
        branch?.timezone ?? 'America/Lima',
        query.from,
        query.to,
      );
      where.createdAt = { gte: range.startUtc, lt: range.endUtc };
    }

    const [total, movements] = await this.prisma.$transaction([
      this.prisma.inventoryMovement.count({ where }),
      this.prisma.inventoryMovement.findMany({
        where,
        include: movementInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: movements.map(toMovementResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async adjust(
    input: AdjustStockInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<AdjustStockResponse> {
    return this.prisma.$transaction(async (tx) => {
      await lockStockProduct(tx, actor.branchId, input.productId);
      const product = await tx.product.findUnique({
        where: { id: input.productId },
        include: stockProductInclude,
      });
      if (!product) throw new NotFoundException('El producto no existe.');

      const quantity = dec(input.quantity);
      const direction =
        input.movementType === 'MERMA' ? 'SALIDA' : (input.direction ?? 'ENTRADA');
      const delta = direction === 'SALIDA' ? quantity.negated() : quantity;

      const level = product.stockLevels.find((item) => item.branchId === actor.branchId);
      const previous = level?.quantity ?? new Prisma.Decimal(0);
      const minStock = level?.minStock ?? new Prisma.Decimal(0);
      const next = previous.plus(delta);
      if (next.lessThan(0)) {
        throw new ConflictException(
          `El ajuste dejaría el stock en negativo (disponible: ${formatQuantity(previous)}).`,
        );
      }

      const updatedLevel = await tx.stockLevel.upsert({
        where: {
          productId_branchId: { productId: input.productId, branchId: actor.branchId },
        },
        update: { quantity: next },
        create: {
          productId: input.productId,
          branchId: actor.branchId,
          quantity: next,
          minStock: new Prisma.Decimal(0),
        },
      });

      const movement = await tx.inventoryMovement.create({
        data: {
          branchId: actor.branchId,
          productId: input.productId,
          type: input.movementType,
          quantity: delta,
          reason: input.reason,
          createdById: actor.id,
        },
        include: movementInclude,
      });

      await this.activity.record(
        buildActivity(actor, meta, 'stock.adjusted', 'InventoryMovement', movement.id, {
          movementType: input.movementType,
          direction,
          productId: product.id,
          productName: product.name,
          quantity: formatQuantity(delta),
          previousQuantity: formatQuantity(previous),
          newQuantity: formatQuantity(next),
          reason: input.reason,
        }),
        tx,
      );

      const stock: StockItemResponse = {
        productId: product.id,
        product: {
          id: product.id,
          name: product.name,
          sku: product.sku,
          unit: product.unit.abbreviation,
          area: product.area,
          isActive: product.isActive,
          category: product.category,
        },
        quantity: formatQuantity(next),
        minStock: formatQuantity(minStock),
        lowStock: next.lessThanOrEqualTo(minStock),
        updatedAt: updatedLevel.updatedAt,
      };

      return { movement: toMovementResponse(movement), stock };
    });
  }

  private async findStock(
    actor: AuthUser,
    query: ListStockQuery,
    onlyActive: boolean,
  ): Promise<StockItemResponse[]> {
    const where: Prisma.ProductWhereInput = {};
    if (query.categoryId !== undefined) where.categoryId = query.categoryId;
    if (onlyActive) {
      where.isActive = true;
    } else if (query.isActive !== undefined) {
      where.isActive = query.isActive;
    }
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { sku: { contains: query.search, mode: 'insensitive' } },
        { barcode: { contains: query.search, mode: 'insensitive' } },
        { description: { contains: query.search, mode: 'insensitive' } },
        { category: { name: { contains: query.search, mode: 'insensitive' } } },
        { brand: { name: { contains: query.search, mode: 'insensitive' } } },
        { area: { name: { contains: query.search, mode: 'insensitive' } } },
        {
          presentations: {
            some: { name: { contains: query.search, mode: 'insensitive' } },
          },
        },
      ];
    }
    const products = await this.prisma.product.findMany({
      where,
      include: stockProductInclude,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return products.map((product) => toStockItem(product, actor.branchId));
  }
}
