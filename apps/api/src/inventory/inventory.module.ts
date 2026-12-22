import { Module } from '@nestjs/common';
import { AreasController } from './areas.controller';
import { AreasService } from './areas.service';
import {
  BrandsController,
  CategoriesController,
  SuppliersController,
} from './catalog.controller';
import { BrandsService, CategoriesService, SuppliersService } from './catalog.service';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';
import { PurchasesController } from './purchases.controller';
import { PurchasesService } from './purchases.service';
import { AdjustmentsController, StockController } from './stock.controller';
import { StockService } from './stock.service';

@Module({
  controllers: [
    AreasController,
    CategoriesController,
    BrandsController,
    SuppliersController,
    ProductsController,
    PurchasesController,
    StockController,
    AdjustmentsController,
  ],
  providers: [
    AreasService,
    CategoriesService,
    BrandsService,
    SuppliersService,
    ProductsService,
    PurchasesService,
    StockService,
  ],
})
export class InventoryModule {}
