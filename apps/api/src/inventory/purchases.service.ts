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
import { baseQuantityFor, resolvePresentation } from '../common/presentations';
import { lockPurchaseDocument, lockPurchaseRow, lockStockProducts } from '../common/prisma-locks';
import { PrismaService } from '../prisma/prisma.service';

const purchaseInclude = {
  supplier: { select: { id: true, name: true, taxId: true, isActive: true } },
  createdBy: { select: { id: true, name: true } },
  annulledBy: { select: { id: true, name: true } },
  items: {
    include: {
      product: {
        select: { id: true, name: true, sku: true, unit: { select: { abbreviation: true } } },
      },
    },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.PurchaseInclude;

type PurchaseWithRelations = Prisma.PurchaseGetPayload<{ include: typeof purchaseInclude }>;

export interface PurchaseItemResponse {
  id: number;
  productId: number;
  product: { id: number; name: string; sku: string | null; unit: string };
  presentationId: number | null;
  presentationName: string | null;
  factor: string;
  quantity: string;
  baseQuantity: string;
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
      product: { ...item.product, unit: item.product.unit.abbreviation },
      presentationId: item.presentationId,
      presentationName: item.presentationName,
      factor: formatQuantity(item.factor),
      quantity: formatQuantity(item.quantity),
      baseQuantity: formatQuantity(item.baseQuantity),
      unitCost: formatMoney(item.unitCost),
      subtotal: formatMoney(item.subtotal),
    })),
  };
}

function normalizeDocumentNumber(value: string | null | undefined): string | null {
  if (!value) return null;
  const normalized = value
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\s*-\s*/g, '-')
    .toUpperCase();
  return normalized.length > 0 ? normalized : null;
}

function mergeNotes(existing: string | null, incoming: string | null | undefined): string | null {
  const parts = [existing, incoming?.trim()].filter(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );
  const unique = Array.from(new Set(parts));
  return unique.length > 0 ? unique.join(' · ').slice(0, 500) : null;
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

      const documentNumber = normalizeDocumentNumber(input.documentNumber);
      let existingPurchase: Prisma.PurchaseGetPayload<{ include: { items: true } }> | null = null;
      if (documentNumber) {
        await lockPurchaseDocument(tx, actor.branchId, supplier.id, documentNumber);
        existingPurchase = await tx.purchase.findFirst({
          where: {
            branchId: actor.branchId,
            supplierId: supplier.id,
            documentNumber,
            status: 'RECIBIDA',
          },
          orderBy: { id: 'desc' },
          include: { items: true },
        });
        if (existingPurchase) await lockPurchaseRow(tx, existingPurchase.id);
      }

      const productIds = input.items.map((item) => item.productId);
      const products = await tx.product.findMany({
        where: { id: { in: productIds } },
        include: {
          presentations: {
            select: { id: true, name: true, factor: true, salePrice: true, isActive: true },
          },
        },
      });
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
        if (!product) {
          throw new BadRequestException(`El producto ${item.productId} no existe.`);
        }
        const presentation = resolvePresentation(product, item.presentationId);
        const quantity = dec(item.quantity);
        const baseQuantity = baseQuantityFor(quantity, presentation.factor);
        const unitCost = dec(item.unitCost);
        const baseUnitCost = roundMoney(unitCost.div(presentation.factor));
        const subtotal = roundMoney(quantity.times(unitCost));
        return {
          productId: item.productId,
          productName: product.name,
          presentationId: presentation.presentationId,
          presentationName: presentation.presentationName,
          factor: presentation.factor,
          quantity,
          baseQuantity,
          unitCost,
          baseUnitCost,
          subtotal,
        };
      });
      const total = sumMoney(lines.map((line) => line.subtotal));

      const purchase = existingPurchase
        ? existingPurchase
        : await tx.purchase.create({
            data: {
              branchId: actor.branchId,
              supplierId: supplier.id,
              documentNumber,
              status: 'RECIBIDA',
              total,
              notes: input.notes ?? null,
              createdById: actor.id,
            },
          });

      for (const line of lines) {
        const matchingItem = existingPurchase?.items.find(
          (item) =>
            item.productId === line.productId &&
            item.presentationId === line.presentationId &&
            roundMoney(item.unitCost).equals(roundMoney(line.unitCost)),
        );
        const purchaseItem = matchingItem
          ? await tx.purchaseItem.update({
              where: { id: matchingItem.id },
              data: {
                quantity: matchingItem.quantity.plus(line.quantity),
                baseQuantity: matchingItem.baseQuantity.plus(line.baseQuantity),
                subtotal: roundMoney(
                  matchingItem.quantity.plus(line.quantity).times(matchingItem.unitCost),
                ),
              },
              select: { id: true },
            })
          : await tx.purchaseItem.create({
              data: {
                purchaseId: purchase.id,
                productId: line.productId,
                presentationId: line.presentationId,
                presentationName: line.presentationName,
                factor: line.factor,
                quantity: line.quantity,
                baseQuantity: line.baseQuantity,
                unitCost: line.unitCost,
                subtotal: line.subtotal,
              },
              select: { id: true },
            });
        await tx.stockLevel.upsert({
          where: {
            productId_branchId: { productId: line.productId, branchId: actor.branchId },
          },
          update: { quantity: { increment: line.baseQuantity } },
          create: {
            productId: line.productId,
            branchId: actor.branchId,
            quantity: line.baseQuantity,
            minStock: new Prisma.Decimal(0),
          },
        });
        await tx.inventoryMovement.create({
          data: {
            branchId: actor.branchId,
            productId: line.productId,
            type: 'COMPRA',
            quantity: line.baseQuantity,
            unitCost: line.baseUnitCost,
            reason: `Compra #${purchase.id}`,
            purchaseId: purchase.id,
            purchaseItemId: purchaseItem.id,
            createdById: actor.id,
          },
        });
      }

      let finalTotal = total;
      let finalNotes = input.notes ?? null;
      if (existingPurchase) {
        const itemSubtotals = await tx.purchaseItem.findMany({
          where: { purchaseId: purchase.id },
          select: { subtotal: true },
        });
        finalTotal = sumMoney(itemSubtotals.map((item) => item.subtotal));
        finalNotes = mergeNotes(existingPurchase.notes, input.notes);
        await tx.purchase.update({
          where: { id: purchase.id },
          data: {
            total: finalTotal,
            notes: finalNotes,
            documentNumber,
          },
        });
      }

      await this.activity.record(
        buildActivity(
          actor,
          meta,
          existingPurchase ? 'purchase.updated' : 'purchase.created',
          'Purchase',
          purchase.id,
          {
            supplierId: supplier.id,
            supplierName: supplier.name,
            documentNumber,
            total: formatMoney(finalTotal),
            ...(existingPurchase ? { addedTotal: formatMoney(total) } : {}),
            notes: finalNotes,
            items: lines.map((line) => ({
              productId: line.productId,
              productName: line.productName,
              presentationId: line.presentationId,
              presentationName: line.presentationName,
              factor: formatQuantity(line.factor),
              quantity: formatQuantity(line.quantity),
              baseQuantity: formatQuantity(line.baseQuantity),
              unitCost: formatMoney(line.unitCost),
              subtotal: formatMoney(line.subtotal),
            })),
          },
        ),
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
        if (available.lessThan(item.baseQuantity)) {
          throw new ConflictException(
            `No hay stock suficiente para revertir la compra de "${item.product.name}" (disponible: ${formatQuantity(available)}).`,
          );
        }
        levels.set(item.productId, available);
      }

      for (const item of purchase.items) {
        const available = levels.get(item.productId) ?? new Prisma.Decimal(0);
        const next = available.minus(item.baseQuantity);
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
            quantity: item.baseQuantity.negated(),
            unitCost: roundMoney(item.unitCost.div(item.factor)),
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
            presentationId: item.presentationId,
            presentationName: item.presentationName,
            factor: formatQuantity(item.factor),
            quantity: formatQuantity(item.quantity),
            baseQuantity: formatQuantity(item.baseQuantity),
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
