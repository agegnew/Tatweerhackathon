import { Module } from '@nestjs/common';
import { MembershipsModule } from '../memberships/memberships.module';
import { MerchantReportsController, RegionalAnalyticsController, RegionalImpactController } from './analytics.controller';
import { AnalyticsQueries } from './analytics.queries';
import { AnalyticsService } from './analytics.service';
import { ImpactQueries } from './impact.queries';

/**
 * Internal business and community reporting (BE-034). Owns no tables and publishes no events; it only reads
 * aggregates (see AnalyticsQueries and ImpactQueries). Merchant report: analytics.read. Regional report and regional
 * impact: region.analytics.read.
 */
@Module({
  imports: [MembershipsModule],
  controllers: [MerchantReportsController, RegionalAnalyticsController, RegionalImpactController],
  providers: [AnalyticsService, AnalyticsQueries, ImpactQueries],
})
export class AnalyticsModule {}
