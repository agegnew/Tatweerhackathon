import { Module } from '@nestjs/common';
import { MembershipsModule } from '../memberships/memberships.module';
import { MerchantReportsController, RegionalAnalyticsController } from './analytics.controller';
import { AnalyticsQueries } from './analytics.queries';
import { AnalyticsService } from './analytics.service';

/**
 * Internal business and community reporting (BE-034). Owns no tables and publishes no events; it only reads
 * aggregates (see AnalyticsQueries). Merchant report: analytics.read. Regional report: region.analytics.read.
 */
@Module({
  imports: [MembershipsModule],
  controllers: [MerchantReportsController, RegionalAnalyticsController],
  providers: [AnalyticsService, AnalyticsQueries],
})
export class AnalyticsModule {}
