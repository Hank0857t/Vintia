import { Module } from '@nestjs/common';
import { AreasController } from './areas.controller';
import { AreasService } from './areas.service';
import {
  BrandsController,
  CategoriesController,
  SuppliersController,
} from './catalog.controller';
import { BrandsService, CategoriesService, SuppliersService } from './catalog.service';
import { ProductsController, ProductImagesController } from './products.controller';
import { ProductsService } from './products.service';
import { PurchasesController } from './purchases.controller';
import { PurchasesService } from './purchases.service';
import { AdjustmentsController, StockController } from './stock.controller';
import { StockService } from './stock.service';
import { UnitsController } from './units.controller';
import { UnitsService } from './units.service';

@Module({
  controllers: [
    AreasController,
    CategoriesController,
    BrandsController,
    SuppliersController,
    ProductsController,
    ProductImagesController,
    UnitsController,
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
    UnitsService,
    PurchasesService,
    StockService,
  ],
})
export class InventoryModule {}
