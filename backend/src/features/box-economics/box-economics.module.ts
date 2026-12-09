import { Module } from '@nestjs/common';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { ProductsModule } from '../products/products.module';
import { BoxEconomicsController } from './box-economics.controller';
import { BoxQuotesService } from './box-quotes.service';
import { CampaignValidationService } from './campaign-validation.service';

/**
 * BE-030 Liwa Box economics and selection constraints: `POST /campaigns/{id}/quote` (quoteBox) and
 * `POST /admin/regions/{regionId}/campaigns/{id}/validate` (validateCampaignEconomics).
 *
 * Owns no table. Writes box quotes as `quotes` rows in the format of `liwa-box/box-quote.contract.ts` (consumed by
 * BE-031 prepareBoxOrder) and economics proofs only through `CampaignEconomicsService.recordEconomicsValidation`.
 * Reads campaign terms through CampaignsModule's exported services; the volatile box counters and funding balances it
 * needs are read-only SQL (see BoxQuotesService). The rules and the exact worst-case solver are pure functions in
 * `box-economics.ts`.
 */
@Module({
  imports: [CampaignsModule, MembershipsModule, ProductsModule],
  controllers: [BoxEconomicsController],
  providers: [BoxQuotesService, CampaignValidationService],
})
export class BoxEconomicsModule {}
