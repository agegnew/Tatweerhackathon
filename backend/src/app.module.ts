import { Module } from '@nestjs/common';
import { CoreModule } from './core/core.module';
import { AuthModule } from './features/auth/auth.module';
import { InventoryModule } from './features/inventory/inventory.module';
import { MediaModule } from './features/media/media.module';
import { MembershipsModule } from './features/memberships/memberships.module';
import { ProductsModule } from './features/products/products.module';
import { RegionsModule } from './features/regions/regions.module';
import { UsersModule } from './features/users/users.module';

/**
 * Modular monolith root. Each feature module owns its tables and exposes application services;
 * features never import another feature's repository (10-REPOSITORY-STRUCTURE §4).
 * FEATURE MODULES: keep this list alphabetical within each milestone block to ease merges.
 */
@Module({
  imports: [
    CoreModule,
    // M0 — identity and access
    AuthModule,
    MembershipsModule,
    RegionsModule,
    UsersModule,
    // M1 — catalog, inventory and media (BE-006/BE-007/BE-008)
    InventoryModule,
    MediaModule,
    ProductsModule,
  ],
})
export class AppModule {}
