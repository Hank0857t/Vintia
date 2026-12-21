import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  PERMISSIONS,
  catalogListQuerySchema,
  createBrandSchema,
  createCategorySchema,
  createSupplierSchema,
  updateBrandSchema,
  updateCategorySchema,
  updateSupplierSchema,
  type CatalogListQuery,
  type CreateBrandInput,
  type CreateCategoryInput,
  type CreateSupplierInput,
  type UpdateBrandInput,
  type UpdateCategoryInput,
  type UpdateSupplierInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { RequestMetaParam } from '../common/decorators/request-meta.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  BrandsService,
  CategoriesService,
  SuppliersService,
  type BrandResponse,
  type CategoryResponse,
  type SupplierResponse,
} from './catalog.service';

@Controller('categorias')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.inventario.categorias.ver)
  list(
    @Query(new ZodValidationPipe(catalogListQuerySchema)) query: CatalogListQuery,
  ): Promise<CategoryResponse[]> {
    return this.categories.list(query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.inventario.categorias.gestionar)
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(createCategorySchema)) body: CreateCategoryInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<CategoryResponse> {
    return this.categories.create(body, actor, meta);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.inventario.categorias.gestionar)
  @Idempotent()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateCategorySchema)) body: UpdateCategoryInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<CategoryResponse> {
    return this.categories.update(id, body, actor, meta);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.inventario.categorias.gestionar)
  @Idempotent()
  remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    return this.categories.remove(id, actor, meta);
  }
}

@Controller('marcas')
export class BrandsController {
  constructor(private readonly brands: BrandsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.inventario.marcas.ver)
  list(
    @Query(new ZodValidationPipe(catalogListQuerySchema)) query: CatalogListQuery,
  ): Promise<BrandResponse[]> {
    return this.brands.list(query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.inventario.marcas.gestionar)
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(createBrandSchema)) body: CreateBrandInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<BrandResponse> {
    return this.brands.create(body, actor, meta);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.inventario.marcas.gestionar)
  @Idempotent()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateBrandSchema)) body: UpdateBrandInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<BrandResponse> {
    return this.brands.update(id, body, actor, meta);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.inventario.marcas.gestionar)
  @Idempotent()
  remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    return this.brands.remove(id, actor, meta);
  }
}

@Controller('proveedores')
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.inventario.proveedores.ver)
  list(
    @Query(new ZodValidationPipe(catalogListQuerySchema)) query: CatalogListQuery,
  ): Promise<SupplierResponse[]> {
    return this.suppliers.list(query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.inventario.proveedores.gestionar)
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(createSupplierSchema)) body: CreateSupplierInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<SupplierResponse> {
    return this.suppliers.create(body, actor, meta);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.inventario.proveedores.gestionar)
  @Idempotent()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateSupplierSchema)) body: UpdateSupplierInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<SupplierResponse> {
    return this.suppliers.update(id, body, actor, meta);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.inventario.proveedores.gestionar)
  @Idempotent()
  remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    return this.suppliers.remove(id, actor, meta);
  }
}
