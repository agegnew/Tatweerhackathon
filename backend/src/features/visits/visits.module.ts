import { Module } from '@nestjs/common';
import { DiscoveryModule } from '../discovery/discovery.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { PassportModule } from '../passport/passport.module';
import { VisitsController } from './visits.controller';
import { VisitsService } from './visits.service';

/**
 * BE-021 visit and experience verification. Owns visit_challenges, visitor_proofs, visit_checkins and
 * experience_attendances. Awards VISIT/EXPERIENCE stamps through PassportService (which publishes
 * passport.stamp.awarded); uses OpeningHoursService for the open-now rule.
 */
@Module({
  imports: [MembershipsModule, PassportModule, DiscoveryModule],
  controllers: [VisitsController],
  providers: [VisitsService],
  exports: [VisitsService],
})
export class VisitsModule {}
