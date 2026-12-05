import { Module } from '@nestjs/common';
import { CoreModule } from './core/core.module';
import { AuthModule } from './features/auth/auth.module';
import { DiscoveryModule } from './features/discovery/discovery.module';
import { MembershipsModule } from './features/memberships/memberships.module';
import { RegionsModule } from './features/regions/regions.module';
import { RoutesModule } from './features/routes/routes.module';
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
    // Discovery and routes (BE-009, BE-023)
    DiscoveryModule,
    RoutesModule,
  ],
})
export class AppModule {}
