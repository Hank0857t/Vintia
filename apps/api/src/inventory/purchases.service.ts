import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  AnnulPurchaseInput,
  CreatePurchaseInput,
  ListPurchasesQuery,
  PurchaseStatus,
} from '@vintia/shared';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import {
  addDaysDateOnly,
  localDateTimeToUtc,
} from '../attendance/time.utils';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import {
  dec,
  formatMoney,
  formatQuantity,
  roundMoney,
  sumMoney,
} from '../common/money';
import { lockPurchaseRow, lockStockProducts } from '../common/prisma-locks';
import { PrismaService } from '../prisma/prisma.service';

const purchaseInclude = {
  supplier: { select: { id: true, name: true, taxId: true, isActive: true } },
  createdBy: { select: { id: true, name: true } },
  annulledBy: { select: { id: true, name: true } },
  items: {
    include: { product: { select: { id: true, name: true, sku: true, unit: true } } },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.PurchaseInclude;

type PurchaseWithRelations = Prisma.PurchaseGetPayload<{ include: typeof purchaseInclude }>;

export interface PurchaseItemResponse {
  id: number;
  productId: number;
  product: { id: number; name: string; sku: string | null; unit: string };
  quantity: string;
  unitCost: string;
  subtotal: string;
}

export interface PurchaseResponse {
  id: number;
  branchId: number;
  supplierId: number;
  supplier: { id: number; name: string; taxId: string | null; isActive: boolean };
  documentNumber: string | null;
  status: PurchaseStatus;
  total: string;
  notes: string | null;
  receivedAt: Date;
  createdById: number;
  createdBy: { id: number; name: string };
  annulledAt: Date | null;
  annulledById: number | null;
  annulledBy: { id: number; name: string } | null;
  annulReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  items: PurchaseItemResponse[];
}

export interface PurchaseListResponse {
  items: PurchaseResponse[];
  total: number;
  page: number;
  pageSize: number;
}

function toPurchaseResponse(purchase: PurchaseWithRelations): PurchaseResponse {
  return {
    id: purchase.id,
    branchId: purchase.branchId,
    supplierId: purchase.supplierId,
    supplier: purchase.supplier,
    documentNumber: purchase.documentNumber,
    status: purchase.status,
    total: formatMoney(purchase.total),
    notes: purchase.notes,
    receivedAt: purchase.receivedAt,
    createdById: purchase.createdById,
    createdBy: purchase.createdBy,
    annulledAt: purchase.annulledAt,
    annulledById: purchase.annulledById,
    annulledBy: purchase.annulledBy,
    annulReason: purchase.annulReason,
    createdAt: purchase.createdAt,
    updatedAt: purchase.updatedAt,
    items: purchase.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      product: item.product,
      quantity: formatQuantity(item.quantity),
      unitCost: formatMoney(item.unitCost),
      subtotal: formatMoney(item.subtotal),
    })),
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
 * Compras a proveedores. Al registrarse se crea la compra, se incrementa el
 * stock del local y se emite un `InventoryMovement` tipo `COMPRA` por ítem,
 * todo en una transacción. La anulación genera movimientos `REVERSA` (nunca
 * borra los originales) y exige stock suficiente para deshacer la entrada.
 */
@Injectable()
export class PurchasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async list(actor: AuthUser, query: ListPurchasesQuery): Promise<PurchaseListResponse> {
    const where: Prisma.PurchaseWhereInput = { branchId: actor.branchId };
    if (query.supplierId !== undefined) where.supplierId = query.supplierId;
    if (query.status !== undefined) where.status = query.status;
    if (query.from !== undefined || query.to !== undefined) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: actor.branchId },
        select: { timezone: true },
      });
      const timezone = branch?.timezone ?? 'America/Lima';
      const receivedAt: Prisma.DateTimeFilter = {};
      if (query.from !== undefined) {
        receivedAt.gte = localDateTimeToUtc(query.from, '00:00', timezone);
      }
      if (query.to !== undefined) {
        receivedAt.lt = localDateTimeToUtc(
          addDaysDateOnly(query.to, 1),
          '00:00',
          timezone,
        );
      }
      where.receivedAt = receivedAt;
    }

    const [total, purchases] = await this.prisma.$transaction([
      this.prisma.purchase.count({ where }),
      this.prisma.purchase.findMany({
        where,
        include: purchaseInclude,
        orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: purchases.map(toPurchaseResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async getById(actor: AuthUser, id: number): Promise<PurchaseResponse> {
    const purchase = await this.prisma.purchase.findFirst({
      where: { id, branchId: actor.branchId },
      include: purchaseInclude,
    });
    if (!purchase) throw new NotFoundException('La compra no existe.');
    return toPurchaseResponse(purchase);
  }

  async create(
    input: CreatePurchaseInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<PurchaseResponse> {
    const created = await this.prisma.$transaction(async (tx) => {
      const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId } });
      if (!supplier || !supplier.isActive) {
        throw new BadRequestException('El proveedor indicado no existe o está inactivo.');
      }

      const productIds = input.items.map((item) => item.productId);
      const products = await tx.product.findMany({ where: { id: { in: productIds } } });
      const productById = new Map(products.map((product) => [product.id, product]));
      for (const item of input.items) {
        const product = productById.get(item.productId);
        if (!product) {
          throw new BadRequestException(`El producto ${item.productId} no existe.`);
        }
        if (!product.isActive) {
          throw new BadRequestException(`El producto "${product.name}" está inactivo.`);
        }
      }

      await lockStockProducts(tx, actor.branchId, productIds);

      const lines = input.items.map((item) => {
        const product = productById.get(item.productId);
        const quantity = dec(item.quantity);
        const unitCost = dec(item.unitCost);
        const subtotal = roundMoney(quantity.times(unitCost));
        return {
          productId: item.productId,
          productName: product?.name ?? `#${item.productId}`,
          quantity,
          unitCost,
          subtotal,
        };
      });
      const total = sumMoney(lines.map((line) => line.subtotal));

      const purchase = await tx.purchase.create({
        data: {
          branchId: actor.branchId,
          supplierId: supplier.id,
          documentNumber: input.documentNumber ?? null,
          status: 'RECIBIDA',
          total,
          notes: input.notes ?? null,
          createdById: actor.id,
        },
      });

      for (const line of lines) {
        const purchaseItem = await tx.purchaseItem.create({
          data: {
            purchaseId: purchase.id,
            productId: line.productId,
            quantity: line.quantity,
            unitCost: line.unitCost,
            subtotal: line.subtotal,
          },
        });
        await tx.stockLevel.upsert({
          where: {
            productId_branchId: { productId: line.productId, branchId: actor.branchId },
          },
          update: { quantity: { increment: line.quantity } },
          create: {
            productId: line.productId,
            branchId: actor.branchId,
            quantity: line.quantity,
            minStock: new Prisma.Decimal(0),
          },
        });
        await tx.inventoryMovement.create({
          data: {
            branchId: actor.branchId,
            productId: line.productId,
            type: 'COMPRA',
            quantity: line.quantity,
            unitCost: line.unitCost,
            reason: `Compra #${purchase.id}`,
            purchaseId: purchase.id,
            purchaseItemId: purchaseItem.id,
            createdById: actor.id,
          },
        });
      }

      await this.activity.record(
        buildActivity(actor, meta, 'purchase.created', 'Purchase', purchase.id, {
          supplierId: supplier.id,
          supplierName: supplier.name,
          documentNumber: input.documentNumber ?? null,
          total: formatMoney(total),
          notes: input.notes ?? null,
          items: lines.map((line) => ({
            productId: line.productId,
            productName: line.productName,
            quantity: formatQuantity(line.quantity),
            unitCost: formatMoney(line.unitCost),
            subtotal: formatMoney(line.subtotal),
          })),
        }),
        tx,
      );

      return tx.purchase.findUniqueOrThrow({
        where: { id: purchase.id },
        include: purchaseInclude,
      });
    });
    return toPurchaseResponse(created);
  }

  async annul(
    id: number,
    input: AnnulPurchaseInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<PurchaseResponse> {
    const annulled = await this.prisma.$transaction(async (tx) => {
      const locked = await lockPurchaseRow(tx, id);
      if (!locked) throw new NotFoundException('La compra no existe.');
      const purchase = await tx.purchase.findFirst({
        where: { id, branchId: actor.branchId },
        include: purchaseInclude,
      });
      if (!purchase) throw new NotFoundException('La compra no existe.');
      if (purchase.status === 'ANULADA') {
        throw new ConflictException('La compra ya fue anulada.');
      }

      const productIds = purchase.items.map((item) => item.productId);
      await lockStockProducts(tx, actor.branchId, productIds);

      const levels = new Map<number, Prisma.Decimal>();
      for (const item of purchase.items) {
        const level = await tx.stockLevel.findUnique({
          where: {
            productId_branchId: { productId: item.productId, branchId: actor.branchId },
          },
        });
        const available = level?.quantity ?? new Prisma.Decimal(0);
        if (available.lessThan(item.quantity)) {
          throw new ConflictException(
            `No hay stock suficiente para revertir la compra de "${item.product.name}" (disponible: ${formatQuantity(available)}).`,
          );
        }
        levels.set(item.productId, available);
      }

      for (const item of purchase.items) {
        const available = levels.get(item.productId) ?? new Prisma.Decimal(0);
        const next = available.minus(item.quantity);
        await tx.stockLevel.update({
          where: {
            productId_branchId: { productId: item.productId, branchId: actor.branchId },
          },
          data: { quantity: next },
        });
        levels.set(item.productId, next);

        await tx.inventoryMovement.create({
          data: {
            branchId: actor.branchId,
            productId: item.productId,
            type: 'REVERSA',
            quantity: item.quantity.negated(),
            unitCost: item.unitCost,
            reason: `Anulación de compra: ${input.reason}`,
            purchaseId: purchase.id,
            purchaseItemId: item.id,
            createdById: actor.id,
          },
        });
      }

      await tx.purchase.update({
        where: { id: purchase.id },
        data: {
          status: 'ANULADA',
          annulledAt: new Date(),
          annulledById: actor.id,
          annulReason: input.reason,
        },
      });

      await this.activity.record(
        buildActivity(actor, meta, 'purchase.annulled', 'Purchase', purchase.id, {
          reason: input.reason,
          supplierId: purchase.supplierId,
          supplierName: purchase.supplier.name,
          total: formatMoney(purchase.total),
          items: purchase.items.map((item) => ({
            productId: item.productId,
            productName: item.product.name,
            quantity: formatQuantity(item.quantity),
            unitCost: formatMoney(item.unitCost),
            subtotal: formatMoney(item.subtotal),
          })),
        }),
        tx,
      );

      return tx.purchase.findUniqueOrThrow({
        where: { id: purchase.id },
        include: purchaseInclude,
      });
    });
    return toPurchaseResponse(annulled);
  }
}
