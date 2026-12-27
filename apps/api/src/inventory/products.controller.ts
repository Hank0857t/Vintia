import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  PERMISSIONS,
  createProductPresentationSchema,
  createProductSchema,
  listProductsQuerySchema,
  updateProductPresentationSchema,
  updateProductSchema,
  uploadProductImageSchema,
  type CreateProductInput,
  type CreateProductPresentationInput,
  type ListProductsQuery,
  type UpdateProductInput,
  type UpdateProductPresentationInput,
  type UploadProductImageInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { Public } from '../common/decorators/public.decorator';
import { RequestMetaParam } from '../common/decorators/request-meta.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  ProductsService,
  type ProductListResponse,
  type ProductPresentationResponse,
  type ProductResponse,
} from './products.service';

@Controller('productos')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.inventario.productos.ver)
  list(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(listProductsQuerySchema)) query: ListProductsQuery,
  ): Promise<ProductListResponse> {
    return this.products.list(actor, query);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.inventario.productos.ver)
  getById(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ProductResponse> {
    return this.products.getById(actor, id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.inventario.productos.crear)
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(createProductSchema)) body: CreateProductInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<ProductResponse> {
    return this.products.create(body, actor, meta);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.inventario.productos.editar)
  @Idempotent()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateProductSchema)) body: UpdateProductInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<ProductResponse> {
    return this.products.update(id, body, actor, meta);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.inventario.productos.eliminar)
  @Idempotent()
  remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    return this.products.remove(id, actor, meta);
  }

  @Post(':id/imagen')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.inventario.productos.editar)
  @Idempotent()
  uploadImage(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(uploadProductImageSchema)) body: UploadProductImageInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<ProductResponse> {
    return this.products.uploadImage(id, body, actor, meta);
  }

  @Post(':id/presentaciones')
  @RequirePermissions(PERMISSIONS.inventario.productos.editar)
  @Idempotent()
  createPresentation(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(createProductPresentationSchema))
    body: CreateProductPresentationInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<ProductPresentationResponse> {
    return this.products.createPresentation(id, body, actor, meta);
  }

  @Patch(':id/presentaciones/:presentationId')
  @RequirePermissions(PERMISSIONS.inventario.productos.editar)
  @Idempotent()
  updatePresentation(
    @Param('id', ParseIntPipe) id: number,
    @Param('presentationId', ParseIntPipe) presentationId: number,
    @Body(new ZodValidationPipe(updateProductPresentationSchema))
    body: UpdateProductPresentationInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<ProductPresentationResponse> {
    return this.products.updatePresentation(id, presentationId, body, actor, meta);
  }

  @Delete(':id/presentaciones/:presentationId')
  @RequirePermissions(PERMISSIONS.inventario.productos.editar)
  @Idempotent()
  removePresentation(
    @Param('id', ParseIntPipe) id: number,
    @Param('presentationId', ParseIntPipe) presentationId: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    return this.products.removePresentation(id, presentationId, actor, meta);
  }

  @Delete(':id/imagen')
  @RequirePermissions(PERMISSIONS.inventario.productos.editar)
  @Idempotent()
  removeImage(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<ProductResponse> {
    return this.products.removeImage(id, actor, meta);
  }
}

@Controller('uploads/products')
@Public()
export class ProductImagesController {
  constructor(private readonly products: ProductsService) {}

  @Get(':filename')
  async getImage(
    @Param('filename') filename: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.products.readImageFile(filename);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    return new StreamableFile(file.data);
  }
}
