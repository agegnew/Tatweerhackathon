import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { MediaModule } from '../media/media.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { BusinessProductsController, PublicProductsController } from './products.controller';
import { ProductsService } from './products.service';

/**
 * BE-006 catalog: products, variants, prices, publication state and media references.
 * Exports ProductsService.getSellableVariants for the checkout quote engine.
 */
@Module({
  imports: [MembershipsModule, MediaModule, InventoryModule],
  controllers: [BusinessProductsController, PublicProductsController],
  providers: [ProductsService],
  exports: [ProductsService],
})
export class ProductsModule {}
