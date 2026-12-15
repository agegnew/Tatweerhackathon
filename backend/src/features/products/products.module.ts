import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { MediaModule } from '../media/media.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { ProductEventConsumers } from './products.consumers';
import { BusinessProductsController, PublicProductsController } from './products.controller';
import { ProductsService } from './products.service';

/**
 * BE-006 catalog: products, variants, prices, publication state and media references.
 * Exports ProductsService.getSellableVariants for the checkout quote engine. Consumes `moderation.decided`
 * (resourceType PRODUCT) as a visibility overlay.
 */
@Module({
  imports: [MembershipsModule, MediaModule, InventoryModule],
  controllers: [BusinessProductsController, PublicProductsController],
  providers: [ProductsService, ProductEventConsumers],
  exports: [ProductsService],
})
export class ProductsModule {}
