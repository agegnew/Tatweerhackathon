import { Module } from '@nestjs/common';
import { MembershipsModule } from '../memberships/memberships.module';
import { AwardsService } from './awards.service';
import { BusinessSeasonsController, MySeasonBookingsController, PublicSeasonsController, RegionAwardsController } from './seasons.controller';
import { SeasonsPrivacyContributor } from './seasons.privacy';
import { SeasonsService } from './seasons.service';

/**
 * After Liwa (migration 0660; owns `season_offers`, `season_bookings`, `farm_awards`): book ahead with a deposit for
 * Bishara, Tanbeet kits, champion dates and Talli/Sadu made to order, plus verified competition awards. Publishes
 * `season.booking.*` events (the notifications feature renders the in-app notices). Exports both services for the
 * Liwa Guide's tools.
 */
@Module({
  imports: [MembershipsModule],
  controllers: [PublicSeasonsController, MySeasonBookingsController, BusinessSeasonsController, RegionAwardsController],
  providers: [SeasonsService, AwardsService, SeasonsPrivacyContributor],
  exports: [SeasonsService, AwardsService],
})
export class SeasonsModule {}
