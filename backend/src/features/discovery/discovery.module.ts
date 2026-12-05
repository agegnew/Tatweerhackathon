import { Module } from '@nestjs/common';
import { BusinessDiscoveryController, MapController } from './discovery.controller';
import { DiscoveryService } from './discovery.service';
import { OpeningHoursService } from './opening-hours.service';

/**
 * Public map and discovery (BE-009). Exports OpeningHoursService for reuse (checkout, visits, events)
 * and DiscoveryService for route planning. Read-only over other features' published rows.
 */
@Module({
  controllers: [BusinessDiscoveryController, MapController],
  providers: [DiscoveryService, OpeningHoursService],
  exports: [DiscoveryService, OpeningHoursService],
})
export class DiscoveryModule {}
