import { randomBytes } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, TaxAffectation } from '@prisma/client';
import type {
  AreaRef,
  CreateProductInput,
  CreateProductPresentationInput,
  ListProductsQuery,
  ProductOptionGroupInput,
  UpdateProductInput,
  UpdateProductPresentationInput,
  UploadProductImageInput,
} from '@vintia/shared';
import { ActivityService, type ActivityRecordInput } from '../activity/activity.service';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import {
  imageContentTypeForFilename,
  parseImageDataUrl,
} from '../common/image-data-url';
import { normalizeImage } from '../common/image-processor';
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
  unit: { select: { id: true, name: true, abbreviation: true } },
  presentations: { orderBy: [{ factor: 'asc' }, { id: 'asc' }] },
  optionGroups: {
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    include: {
      options: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
    },
  },
  stockLevels: {
    select: { branchId: true, quantity: true, minStock: true, updatedAt: true },
  },
} satisfies Prisma.ProductInclude;

export const PRODUCT_IMAGE_URL_PREFIX = '/api/uploads/products/';

function productsImageDir(): string {
  return join(process.cwd(), 'storage', 'products');
}

function imageFilenameFromUrl(url: string): string | null {
  if (!url.startsWith(PRODUCT_IMAGE_URL_PREFIX)) return null;
  const filename = url.slice(PRODUCT_IMAGE_URL_PREFIX.length);
  if (!/^[A-Za-z0-9._-]+$/.test(filename) || filename.includes('..')) return null;
  return filename;
}

type ProductWithRelations = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

export interface ProductStockResponse {
  quantity: string;
  minStock: string;
  lowStock: boolean;
  updatedAt: Date | null;
}

export interface ProductPresentationResponse {
  id: number;
  productId: number;
  name: string;
  factor: string;
  salePrice: string;
  takeawayPrice: string;
  volumeDiscountMinQuantity: string | null;
  volumeDiscountPercent: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProductOptionResponse {
  id: number;
  name: string;
  priceDelta: string;
}

export interface ProductOptionGroupResponse {
  id: number;
  name: string;
  required: boolean;
  multiple: boolean;
  options: ProductOptionResponse[];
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
  imageUrl: string | null;
  taxAffectation: TaxAffectation;
  area: AreaRef;
  salePrice: string;
  takeawayPrice: string;
  volumeDiscountMinQuantity: string | null;
  volumeDiscountPercent: string | null;
  priceIncludesIgv: boolean;
  taxRate: string;
  cost: string;
  unitId: number;
  unit: string;
  presentations: ProductPresentationResponse[];
  optionGroups: ProductOptionGroupResponse[];
  isActive: boolean;
  stock: ProductStockResponse;
  createdAt: Date;
  updatedAt: Date;
}

function toPresentationResponse(
  presentation: Prisma.ProductPresentationGetPayload<Record<string, never>>,
): ProductPresentationResponse {
  return {
    id: presentation.id,
    productId: presentation.productId,
    name: presentation.name,
    factor: formatQuantity(presentation.factor),
    salePrice: formatMoney(presentation.salePrice),
    takeawayPrice: formatMoney(presentation.takeawayPrice ?? presentation.salePrice),
    volumeDiscountMinQuantity:
      presentation.volumeDiscountMinQuantity === null
        ? null
        : formatQuantity(presentation.volumeDiscountMinQuantity),
    volumeDiscountPercent:
      presentation.volumeDiscountPercent === null
        ? null
        : formatRate(presentation.volumeDiscountPercent),
    isActive: presentation.isActive,
    createdAt: presentation.createdAt,
    updatedAt: presentation.updatedAt,
  };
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
    imageUrl: product.imageUrl,
    taxAffectation: product.taxAffectation,
    area: product.area,
    salePrice: formatMoney(product.salePrice),
    takeawayPrice: formatMoney(product.takeawayPrice ?? product.salePrice),
    volumeDiscountMinQuantity:
      product.volumeDiscountMinQuantity === null
        ? null
        : formatQuantity(product.volumeDiscountMinQuantity),
    volumeDiscountPercent:
      product.volumeDiscountPercent === null
        ? null
        : formatRate(product.volumeDiscountPercent),
    priceIncludesIgv: product.priceIncludesIgv,
    taxRate: formatRate(product.taxRate),
    cost: formatMoney(product.cost),
    unitId: product.unitId,
    unit: product.unit.abbreviation,
    presentations: product.presentations.map(toPresentationResponse),
    optionGroups: product.optionGroups.map((group) => ({
      id: group.id,
      name: group.name,
      required: group.required,
      multiple: group.multiple,
      options: group.options.map((option) => ({
        id: option.id,
        name: option.name,
        priceDelta: formatMoney(option.priceDelta),
      })),
    })),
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
        select: { taxRate: true, defaultTaxAffectation: true },
      });
      const taxAffectation =
        input.taxAffectation ?? settings?.defaultTaxAffectation ?? TaxAffectation.EXONERADO;
      const taxRate =
        taxAffectation === TaxAffectation.GRAVADO
          ? input.taxRate !== undefined
            ? dec(input.taxRate)
            : (settings?.taxRate ?? new Prisma.Decimal(18))
          : new Prisma.Decimal(0);
      const priceIncludesIgv =
        taxAffectation === TaxAffectation.GRAVADO ? input.priceIncludesIgv : false;
      const salePrice =
        taxAffectation === TaxAffectation.GRATUITO
          ? new Prisma.Decimal(0)
          : dec(input.salePrice);
      const takeawayPrice =
        taxAffectation === TaxAffectation.GRATUITO
          ? new Prisma.Decimal(0)
          : input.takeawayPrice !== undefined
            ? dec(input.takeawayPrice)
            : null;
      const volumeDiscount = this.resolveVolumeDiscountInput(
        input.volumeDiscountMinQuantity ?? null,
        input.volumeDiscountPercent ?? null,
        taxAffectation === TaxAffectation.GRATUITO,
      );
      const unitId =
        input.unitId !== undefined
          ? (await this.assertUnitUsable(tx, input.unitId)).id
          : await this.defaultUnitId(tx);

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
            taxAffectation,
            salePrice,
            takeawayPrice,
            volumeDiscountMinQuantity: volumeDiscount.minQuantity,
            volumeDiscountPercent: volumeDiscount.percent,
            priceIncludesIgv,
            taxRate,
            cost: dec(input.cost),
            unitId,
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

      if (input.optionGroups && input.optionGroups.length > 0) {
        await this.replaceOptionGroups(
          tx,
          product.id,
          product.name,
          input.optionGroups,
          product.taxAffectation === TaxAffectation.GRATUITO,
          actor,
          meta,
        );
      }

      const initialStock = dec(input.initialStock);
      // Presentaciones iniciales del producto en la misma transaccion.
      for (const presentationInput of input.presentations ?? []) {
        const presentationName = presentationInput.name.trim();
        await lockCatalogName(tx, `product-presentation:${product.id}`, presentationName);
        await this.assertPresentationNameAvailable(tx, product.id, presentationName);
        const presentationSalePrice =
          product.taxAffectation === TaxAffectation.GRATUITO
            ? new Prisma.Decimal(0)
            : dec(presentationInput.salePrice);
        const presentationTakeawayPrice =
          product.taxAffectation === TaxAffectation.GRATUITO
            ? new Prisma.Decimal(0)
            : presentationInput.takeawayPrice !== undefined
              ? dec(presentationInput.takeawayPrice)
              : null;
        const presentationVolume = this.resolveVolumeDiscountInput(
          presentationInput.volumeDiscountMinQuantity ?? null,
          presentationInput.volumeDiscountPercent ?? null,
          product.taxAffectation === TaxAffectation.GRATUITO,
        );
        const presentation = await tx.productPresentation.create({
          data: {
            productId: product.id,
            name: presentationName,
            factor: dec(presentationInput.factor),
            salePrice: presentationSalePrice,
            takeawayPrice: presentationTakeawayPrice,
            volumeDiscountMinQuantity: presentationVolume.minQuantity,
            volumeDiscountPercent: presentationVolume.percent,
          },
        });
        await this.activity.record(
          buildActivity(
            actor,
            meta,
            'product.presentation_created',
            'ProductPresentation',
            presentation.id,
            {
              productId: product.id,
              productName: product.name,
              name: presentationName,
              factor: formatQuantity(presentation.factor),
              salePrice: formatMoney(presentation.salePrice),
              takeawayPrice: formatMoney(
                presentation.takeawayPrice ?? presentation.salePrice,
              ),
              volumeDiscountMinQuantity:
                presentation.volumeDiscountMinQuantity === null
                  ? null
                  : formatQuantity(presentation.volumeDiscountMinQuantity),
              volumeDiscountPercent:
                presentation.volumeDiscountPercent === null
                  ? null
                  : formatRate(presentation.volumeDiscountPercent),
              isActive: presentation.isActive,
            },
          ),
          tx,
        );
      }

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
          taxAffectation: product.taxAffectation,
          salePrice: formatMoney(product.salePrice),
          takeawayPrice: formatMoney(product.takeawayPrice ?? product.salePrice),
          volumeDiscountMinQuantity:
            product.volumeDiscountMinQuantity === null
              ? null
              : formatQuantity(product.volumeDiscountMinQuantity),
          volumeDiscountPercent:
            product.volumeDiscountPercent === null
              ? null
              : formatRate(product.volumeDiscountPercent),
          priceIncludesIgv: product.priceIncludesIgv,
          taxRate: formatRate(product.taxRate),
          cost: formatMoney(product.cost),
          unitId: product.unitId,
          unit: product.unit.abbreviation,
          minStock: formatQuantity(dec(input.minStock)),
          initialStock: formatQuantity(initialStock),
          optionGroups: this.optionGroupsSnapshot(
            input.optionGroups ?? [],
            taxAffectation === TaxAffectation.GRATUITO,
          ),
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

      const settings = await tx.localSettings.findUnique({
        where: { branchId: actor.branchId },
        select: { taxRate: true },
      });
      const taxAffectation = input.taxAffectation ?? existing.taxAffectation;
      const nextSalePrice =
        taxAffectation === TaxAffectation.GRATUITO
          ? new Prisma.Decimal(0)
          : input.salePrice !== undefined
            ? dec(input.salePrice)
            : existing.salePrice;
      const nextTakeawayPrice =
        taxAffectation === TaxAffectation.GRATUITO
          ? new Prisma.Decimal(0)
          : input.takeawayPrice !== undefined
            ? dec(input.takeawayPrice)
            : existing.taxAffectation === TaxAffectation.GRATUITO
              ? null
              : existing.takeawayPrice;
      const nextTaxRate =
        taxAffectation === TaxAffectation.GRAVADO
          ? input.taxRate !== undefined
            ? dec(input.taxRate)
            : existing.taxAffectation === TaxAffectation.GRAVADO
              ? existing.taxRate
              : (settings?.taxRate ?? new Prisma.Decimal(18))
          : new Prisma.Decimal(0);
      const nextPriceIncludesIgv =
        taxAffectation === TaxAffectation.GRAVADO
          ? (input.priceIncludesIgv ?? existing.priceIncludesIgv)
          : false;
      const nextVolumeDiscount = this.resolveVolumeDiscountUpdateInput(
        input.volumeDiscountMinQuantity,
        input.volumeDiscountPercent,
        existing.volumeDiscountMinQuantity,
        existing.volumeDiscountPercent,
        taxAffectation === TaxAffectation.GRATUITO,
      );
      const nextUnitId =
        input.unitId !== undefined ? (await this.assertUnitUsable(tx, input.unitId)).id : existing.unitId;

      const next = {
        categoryId: input.categoryId ?? existing.categoryId,
        brandId: input.brandId !== undefined ? input.brandId : existing.brandId,
        name: input.name ?? existing.name,
        sku: nextSku,
        barcode: input.barcode !== undefined ? input.barcode : existing.barcode,
        description: input.description !== undefined ? input.description : existing.description,
        areaId: input.areaId ?? existing.areaId,
        taxAffectation,
        salePrice: nextSalePrice,
        takeawayPrice: nextTakeawayPrice,
        volumeDiscountMinQuantity: nextVolumeDiscount.minQuantity,
        volumeDiscountPercent: nextVolumeDiscount.percent,
        priceIncludesIgv: nextPriceIncludesIgv,
        taxRate: nextTaxRate,
        cost: input.cost !== undefined ? dec(input.cost) : existing.cost,
        unitId: nextUnitId,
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
      if (next.taxAffectation !== existing.taxAffectation) {
        changedFields.push('taxAffectation');
      }
      if (!next.salePrice.equals(existing.salePrice)) changedFields.push('salePrice');
      const existingTakeawayEffective = existing.takeawayPrice ?? existing.salePrice;
      const nextTakeawayEffective = next.takeawayPrice ?? next.salePrice;
      if (!nextTakeawayEffective.equals(existingTakeawayEffective)) {
        changedFields.push('takeawayPrice');
      }
      if (next.priceIncludesIgv !== existing.priceIncludesIgv) changedFields.push('priceIncludesIgv');
      if (!next.taxRate.equals(existing.taxRate)) changedFields.push('taxRate');
      if (!next.cost.equals(existing.cost)) changedFields.push('cost');
      const existingVolumeMin = existing.volumeDiscountMinQuantity;
      const existingVolumePercent = existing.volumeDiscountPercent;
      if (
        (next.volumeDiscountMinQuantity === null) !== (existingVolumeMin === null) ||
        (next.volumeDiscountMinQuantity !== null &&
          existingVolumeMin !== null &&
          !next.volumeDiscountMinQuantity.equals(existingVolumeMin))
      ) {
        changedFields.push('volumeDiscountMinQuantity');
      }
      if (
        (next.volumeDiscountPercent === null) !== (existingVolumePercent === null) ||
        (next.volumeDiscountPercent !== null &&
          existingVolumePercent !== null &&
          !next.volumeDiscountPercent.equals(existingVolumePercent))
      ) {
        changedFields.push('volumeDiscountPercent');
      }
      if (next.unitId !== existing.unitId) changedFields.push('unitId');
      if (next.isActive !== existing.isActive) changedFields.push('isActive');
      const optionsChanged =
        input.optionGroups !== undefined &&
        this.optionGroupsDiffer(
          existing.optionGroups,
          input.optionGroups,
          next.taxAffectation === TaxAffectation.GRATUITO,
        );
      if (optionsChanged) changedFields.push('optionGroups');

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
            taxAffectation: next.taxAffectation,
            salePrice: next.salePrice,
            takeawayPrice: next.takeawayPrice,
            volumeDiscountMinQuantity: next.volumeDiscountMinQuantity,
            volumeDiscountPercent: next.volumeDiscountPercent,
            priceIncludesIgv: next.priceIncludesIgv,
            taxRate: next.taxRate,
            cost: next.cost,
            unitId: next.unitId,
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

      if (optionsChanged && input.optionGroups !== undefined) {
        await this.replaceOptionGroups(
          tx,
          id,
          product.name,
          input.optionGroups,
          next.taxAffectation === TaxAffectation.GRATUITO,
          actor,
          meta,
        );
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
            takeawayPrice: formatMoney(existing.takeawayPrice ?? existing.salePrice),
            volumeDiscountMinQuantity:
              existing.volumeDiscountMinQuantity === null
                ? null
                : formatQuantity(existing.volumeDiscountMinQuantity),
            volumeDiscountPercent:
              existing.volumeDiscountPercent === null
                ? null
                : formatRate(existing.volumeDiscountPercent),
            cost: formatMoney(existing.cost),
            taxRate: formatRate(existing.taxRate),
            isActive: existing.isActive,
            areaId: existing.areaId,
            taxAffectation: existing.taxAffectation,
            unitId: existing.unitId,
            unit: existing.unit.abbreviation,
            minStock: formatQuantity(currentMinStock),
          },
          name: product.name,
          taxAffectation: next.taxAffectation,
          salePrice: formatMoney(next.salePrice),
          takeawayPrice: formatMoney(next.takeawayPrice ?? next.salePrice),
          volumeDiscountMinQuantity:
            next.volumeDiscountMinQuantity === null
              ? null
              : formatQuantity(next.volumeDiscountMinQuantity),
          volumeDiscountPercent:
            next.volumeDiscountPercent === null
              ? null
              : formatRate(next.volumeDiscountPercent),
          cost: formatMoney(next.cost),
          taxRate: formatRate(next.taxRate),
          priceIncludesIgv: next.priceIncludesIgv,
          areaId: next.areaId,
          areaName: changedFields.includes('areaId') ? product.area.name : undefined,
          unitId: next.unitId,
          unit: product.unit.abbreviation,
          isActive: next.isActive,
          minStock: formatQuantity(nextMinStock),
          optionGroups: optionsChanged
            ? this.optionGroupsSnapshot(
                input.optionGroups ?? [],
                next.taxAffectation === TaxAffectation.GRATUITO,
              )
            : undefined,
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

  async uploadImage(
    id: number,
    input: UploadProductImageInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<ProductResponse> {
    const parsed = parseImageDataUrl(input.dataUrl, 'imagen');
    const { extension } = parsed;
    const bytes = await normalizeImage(parsed.bytes, parsed.format, 'product', input.crop ?? null);
    const dir = productsImageDir();
    await mkdir(dir, { recursive: true });
    const filename = `${id}-${randomBytes(8).toString('hex')}.${extension}`;
    const target = join(dir, filename);
    await writeFile(target, bytes);
    let previousUrl: string | null = null;
    try {
      const product = await this.prisma.$transaction(async (tx) => {
        const locked = await lockProductRow(tx, id);
        if (!locked) throw new NotFoundException('El producto no existe.');
        const existing = await tx.product.findUnique({
          where: { id },
          select: { id: true, name: true, imageUrl: true },
        });
        if (!existing) throw new NotFoundException('El producto no existe.');
        previousUrl = existing.imageUrl;
        const imageUrl = `${PRODUCT_IMAGE_URL_PREFIX}${filename}`;
        await tx.product.update({ where: { id }, data: { imageUrl } });
        await this.activity.record(
          buildActivity(actor, meta, 'product.image_updated', 'Product', id, {
            productId: id,
            name: existing.name,
            imageUrl,
          }),
          tx,
        );
        return tx.product.findUniqueOrThrow({ where: { id }, include: productInclude });
      });
      if (previousUrl) await this.deleteImageFile(previousUrl);
      return toProductResponse(product, actor.branchId);
    } catch (error: unknown) {
      await unlink(target).catch(() => undefined);
      throw error;
    }
  }

  async removeImage(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<ProductResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await lockProductRow(tx, id);
      if (!locked) throw new NotFoundException('El producto no existe.');
      const existing = await tx.product.findUnique({
        where: { id },
        select: { id: true, name: true, imageUrl: true },
      });
      if (!existing) throw new NotFoundException('El producto no existe.');
      if (existing.imageUrl) {
        await tx.product.update({ where: { id }, data: { imageUrl: null } });
        await this.activity.record(
          buildActivity(actor, meta, 'product.image_removed', 'Product', id, {
            productId: id,
            name: existing.name,
          }),
          tx,
        );
      }
      const product = await tx.product.findUniqueOrThrow({
        where: { id },
        include: productInclude,
      });
      return { product, previousUrl: existing.imageUrl };
    });
    if (result.previousUrl) await this.deleteImageFile(result.previousUrl);
    return toProductResponse(result.product, actor.branchId);
  }

  async createPresentation(
    productId: number,
    input: CreateProductPresentationInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<ProductPresentationResponse> {
    const created = await this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findUnique({
        where: { id: productId },
        select: { id: true, name: true, isActive: true, taxAffectation: true },
      });
      if (!product) throw new NotFoundException('El producto no existe.');
      if (!product.isActive) throw new BadRequestException('El producto esta inactivo.');
      const name = input.name.trim();
      await lockCatalogName(tx, `product-presentation:${productId}`, name);
      await this.assertPresentationNameAvailable(tx, productId, name);
      const salePrice =
        product.taxAffectation === TaxAffectation.GRATUITO
          ? new Prisma.Decimal(0)
          : dec(input.salePrice);
      const takeawayPrice =
        product.taxAffectation === TaxAffectation.GRATUITO
          ? new Prisma.Decimal(0)
          : input.takeawayPrice !== undefined
            ? dec(input.takeawayPrice)
            : null;
      const volumeDiscount = this.resolveVolumeDiscountInput(
        input.volumeDiscountMinQuantity ?? null,
        input.volumeDiscountPercent ?? null,
        product.taxAffectation === TaxAffectation.GRATUITO,
      );
      const presentation = await tx.productPresentation.create({
        data: {
          productId,
          name,
          factor: dec(input.factor),
          salePrice,
          takeawayPrice,
          volumeDiscountMinQuantity: volumeDiscount.minQuantity,
          volumeDiscountPercent: volumeDiscount.percent,
        },
      });
      await this.activity.record(
        buildActivity(actor, meta, 'product.presentation_created', 'ProductPresentation', presentation.id, {
          productId,
          productName: product.name,
          name,
          factor: formatQuantity(presentation.factor),
          salePrice: formatMoney(presentation.salePrice),
          takeawayPrice: formatMoney(presentation.takeawayPrice ?? presentation.salePrice),
          volumeDiscountMinQuantity:
            presentation.volumeDiscountMinQuantity === null
              ? null
              : formatQuantity(presentation.volumeDiscountMinQuantity),
          volumeDiscountPercent:
            presentation.volumeDiscountPercent === null
              ? null
              : formatRate(presentation.volumeDiscountPercent),
          isActive: presentation.isActive,
        }),
        tx,
      );
      return presentation;
    });
    return toPresentationResponse(created);
  }

  async updatePresentation(
    productId: number,
    presentationId: number,
    input: UpdateProductPresentationInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<ProductPresentationResponse> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findUnique({
        where: { id: productId },
        select: { id: true, name: true, taxAffectation: true },
      });
      if (!product) throw new NotFoundException('El producto no existe.');
      const existing = await tx.productPresentation.findFirst({
        where: { id: presentationId, productId },
      });
      if (!existing) throw new NotFoundException('La presentacion no existe.');

      const name = input.name?.trim() ?? existing.name;
      const factor = input.factor !== undefined ? dec(input.factor) : existing.factor;
      const salePrice =
        product.taxAffectation === TaxAffectation.GRATUITO
          ? new Prisma.Decimal(0)
          : input.salePrice !== undefined
            ? dec(input.salePrice)
            : existing.salePrice;
      const takeawayPrice =
        product.taxAffectation === TaxAffectation.GRATUITO
          ? new Prisma.Decimal(0)
          : input.takeawayPrice !== undefined
            ? dec(input.takeawayPrice)
            : existing.takeawayPrice;
      const isActive = input.isActive ?? existing.isActive;
      const volumeDiscount = this.resolveVolumeDiscountUpdateInput(
        input.volumeDiscountMinQuantity,
        input.volumeDiscountPercent,
        existing.volumeDiscountMinQuantity,
        existing.volumeDiscountPercent,
        product.taxAffectation === TaxAffectation.GRATUITO,
      );

      const changedFields: string[] = [];
      if (name !== existing.name) changedFields.push('name');
      if (!factor.equals(existing.factor)) changedFields.push('factor');
      if (!salePrice.equals(existing.salePrice)) changedFields.push('salePrice');
      const existingTakeawayEffective = existing.takeawayPrice ?? existing.salePrice;
      const nextTakeawayEffective = takeawayPrice ?? salePrice;
      if (!nextTakeawayEffective.equals(existingTakeawayEffective)) {
        changedFields.push('takeawayPrice');
      }
      if (isActive !== existing.isActive) changedFields.push('isActive');
      const volumeChanged =
        (volumeDiscount.minQuantity === null) !==
          (existing.volumeDiscountMinQuantity === null) ||
        (volumeDiscount.minQuantity !== null &&
          existing.volumeDiscountMinQuantity !== null &&
          !volumeDiscount.minQuantity.equals(existing.volumeDiscountMinQuantity)) ||
        (volumeDiscount.percent === null) !== (existing.volumeDiscountPercent === null) ||
        (volumeDiscount.percent !== null &&
          existing.volumeDiscountPercent !== null &&
          !volumeDiscount.percent.equals(existing.volumeDiscountPercent));
      if (volumeChanged) changedFields.push('volumeDiscount');
      if (changedFields.length === 0) return existing;

      if (name !== existing.name) {
        await lockCatalogName(tx, `product-presentation:${productId}`, name);
        await this.assertPresentationNameAvailable(tx, productId, name, presentationId);
      }
      const presentation = await tx.productPresentation.update({
        where: { id: presentationId },
        data: {
          name,
          factor,
          salePrice,
          takeawayPrice,
          isActive,
          volumeDiscountMinQuantity: volumeDiscount.minQuantity,
          volumeDiscountPercent: volumeDiscount.percent,
        },
      });
      const contentChanged =
        name !== existing.name ||
        !factor.equals(existing.factor) ||
        !salePrice.equals(existing.salePrice) ||
        !nextTakeawayEffective.equals(existingTakeawayEffective) ||
        volumeChanged;
      const action = contentChanged
        ? 'product.presentation_updated'
        : isActive
          ? 'product.presentation_reactivated'
          : 'product.presentation_deactivated';
      await this.activity.record(
        buildActivity(actor, meta, action, 'ProductPresentation', presentationId, {
          productId,
          productName: product.name,
          name,
          factor: formatQuantity(factor),
          salePrice: formatMoney(salePrice),
          takeawayPrice: formatMoney(takeawayPrice ?? salePrice),
          volumeDiscountMinQuantity:
            volumeDiscount.minQuantity === null
              ? null
              : formatQuantity(volumeDiscount.minQuantity),
          volumeDiscountPercent:
            volumeDiscount.percent === null
              ? null
              : formatRate(volumeDiscount.percent),
          isActive,
          changedFields,
          before: {
            name: existing.name,
            factor: formatQuantity(existing.factor),
            salePrice: formatMoney(existing.salePrice),
            takeawayPrice: formatMoney(existing.takeawayPrice ?? existing.salePrice),
            volumeDiscountMinQuantity:
              existing.volumeDiscountMinQuantity === null
                ? null
                : formatQuantity(existing.volumeDiscountMinQuantity),
            volumeDiscountPercent:
              existing.volumeDiscountPercent === null
                ? null
                : formatRate(existing.volumeDiscountPercent),
            isActive: existing.isActive,
          },
        }),
        tx,
      );
      return presentation;
    });
    return toPresentationResponse(updated);
  }

  async removePresentation(
    productId: number,
    presentationId: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    await this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findUnique({
        where: { id: productId },
        select: { id: true, name: true },
      });
      if (!product) throw new NotFoundException('El producto no existe.');
      const existing = await tx.productPresentation.findFirst({
        where: { id: presentationId, productId },
      });
      if (!existing) throw new NotFoundException('La presentacion no existe.');
      if (!existing.isActive) return;
      await tx.productPresentation.update({
        where: { id: presentationId },
        data: { isActive: false },
      });
      await this.activity.record(
        buildActivity(actor, meta, 'product.presentation_deactivated', 'ProductPresentation', presentationId, {
          productId,
          productName: product.name,
          name: existing.name,
          factor: formatQuantity(existing.factor),
          salePrice: formatMoney(existing.salePrice),
          takeawayPrice: formatMoney(existing.takeawayPrice ?? existing.salePrice),
        }),
        tx,
      );
    });
    return { success: true, id: presentationId };
  }

  private optionGroupsSnapshot(
    groups: readonly ProductOptionGroupInput[],
    gratuitous: boolean,
  ): Array<{
    name: string;
    required: boolean;
    multiple: boolean;
    options: Array<{ name: string; priceDelta: string }>;
  }> {
    return groups.map((group) => ({
      name: group.name.trim(),
      required: group.required,
      multiple: group.multiple,
      options: group.options.map((option) => ({
        name: option.name.trim(),
        priceDelta: formatMoney(gratuitous ? new Prisma.Decimal(0) : dec(option.priceDelta)),
      })),
    }));
  }

  private optionGroupsDiffer(
    existing: ProductWithRelations['optionGroups'],
    input: readonly ProductOptionGroupInput[],
    gratuitous: boolean,
  ): boolean {
    const current = existing.map((group) => ({
      name: group.name,
      required: group.required,
      multiple: group.multiple,
      options: group.options.map((option) => ({
        name: option.name,
        priceDelta: formatMoney(option.priceDelta),
      })),
    }));
    return JSON.stringify(current) !== JSON.stringify(this.optionGroupsSnapshot(input, gratuitous));
  }

  private async replaceOptionGroups(
    tx: Prisma.TransactionClient,
    productId: number,
    productName: string,
    groups: readonly ProductOptionGroupInput[],
    gratuitous: boolean,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<void> {
    await tx.productOptionGroup.deleteMany({ where: { productId } });
    for (const [groupIndex, group] of groups.entries()) {
      const createdGroup = await tx.productOptionGroup.create({
        data: {
          productId,
          name: group.name.trim(),
          required: group.required,
          multiple: group.multiple,
          sortOrder: groupIndex,
        },
      });
      for (const [optionIndex, option] of group.options.entries()) {
        await tx.productOption.create({
          data: {
            groupId: createdGroup.id,
            name: option.name.trim(),
            priceDelta: gratuitous ? new Prisma.Decimal(0) : dec(option.priceDelta),
            sortOrder: optionIndex,
          },
        });
      }
    }
    await this.activity.record(
      buildActivity(actor, meta, 'product.options_updated', 'Product', productId, {
        productId,
        productName,
        optionGroups: this.optionGroupsSnapshot(groups, gratuitous),
      }),
      tx,
    );
  }

  private async assertPresentationNameAvailable(
    tx: Prisma.TransactionClient,
    productId: number,
    name: string,
    excludeId?: number,
  ): Promise<void> {
    const duplicate = await tx.productPresentation.findFirst({
      where: {
        productId,
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId !== undefined ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException(
        'Ya existe una presentacion con ese nombre en el producto.',
      );
    }
  }

  async readImageFile(filename: string): Promise<{ data: Buffer; contentType: string }> {
    if (!/^[A-Za-z0-9._-]+$/.test(filename) || filename.includes('..')) {
      throw new NotFoundException('La imagen no existe.');
    }
    const contentType = imageContentTypeForFilename(filename);
    if (!contentType) throw new NotFoundException('La imagen no existe.');
    try {
      const data = await readFile(join(productsImageDir(), filename));
      return { data, contentType };
    } catch {
      throw new NotFoundException('La imagen no existe.');
    }
  }

  private async deleteImageFile(imageUrl: string): Promise<void> {
    const filename = imageFilenameFromUrl(imageUrl);
    if (!filename) return;
    await unlink(join(productsImageDir(), filename)).catch(() => undefined);
  }

  private resolveVolumeDiscountInput(
    minQuantityInput: number | null,
    percentInput: number | null,
    gratuitous: boolean,
  ): { minQuantity: Prisma.Decimal | null; percent: Prisma.Decimal | null } {
    if (gratuitous) return { minQuantity: null, percent: null };
    if ((minQuantityInput === null) !== (percentInput === null)) {
      throw new BadRequestException(
        'Indica la cantidad minima y el porcentaje del descuento por volumen.',
      );
    }
    if (minQuantityInput === null || percentInput === null) {
      return { minQuantity: null, percent: null };
    }
    if (minQuantityInput <= 0 || percentInput <= 0) {
      throw new BadRequestException(
        'La cantidad minima y el porcentaje deben ser mayores a cero.',
      );
    }
    return {
      minQuantity: dec(minQuantityInput),
      percent: dec(percentInput),
    };
  }

  private resolveVolumeDiscountUpdateInput(
    minQuantityInput: number | null | undefined,
    percentInput: number | null | undefined,
    existingMin: Prisma.Decimal | null,
    existingPercent: Prisma.Decimal | null,
    gratuitous: boolean,
  ): { minQuantity: Prisma.Decimal | null; percent: Prisma.Decimal | null } {
    if (gratuitous) return { minQuantity: null, percent: null };
    const rawMin =
      minQuantityInput !== undefined
        ? minQuantityInput === null
          ? null
          : dec(minQuantityInput)
        : existingMin;
    const rawPercent =
      percentInput !== undefined
        ? percentInput === null
          ? null
          : dec(percentInput)
        : existingPercent;
    if ((rawMin === null) !== (rawPercent === null)) {
      throw new BadRequestException(
        'Indica la cantidad minima y el porcentaje del descuento por volumen.',
      );
    }
    if (rawMin === null || rawPercent === null) return { minQuantity: null, percent: null };
    if (rawMin.lessThanOrEqualTo(0) || rawPercent.lessThanOrEqualTo(0)) {
      throw new BadRequestException(
        'La cantidad minima y el porcentaje deben ser mayores a cero.',
      );
    }
    return { minQuantity: rawMin, percent: rawPercent };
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

  private async assertUnitUsable(
    tx: Prisma.TransactionClient,
    unitId: number,
  ): Promise<{ id: number }> {
    const unit = await tx.unit.findUnique({ where: { id: unitId } });
    if (!unit) throw new BadRequestException('La unidad de medida indicada no existe.');
    if (!unit.isActive) {
      throw new BadRequestException('La unidad de medida indicada está inactiva.');
    }
    return unit;
  }

  private async defaultUnitId(tx: Prisma.TransactionClient): Promise<number> {
    const preferred = await tx.unit.findFirst({
      where: { abbreviation: 'UND', isActive: true },
      select: { id: true },
    });
    if (preferred) return preferred.id;
    const first = await tx.unit.findFirst({
      where: { isActive: true },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    if (!first) {
      throw new BadRequestException(
        'No hay unidades de medida activas. Crea una en Catálogo → Unidades de medida.',
      );
    }
    return first.id;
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
