import { Module } from '@nestjs/common';
import { MembershipsModule } from '../memberships/memberships.module';
import { CampaignEconomicsService } from './campaign-economics.service';
import { CampaignStore } from './campaign-store';
import { CampaignsAdminController, ParticipationsController, PublicCampaignsController } from './campaigns.controller';
import { CampaignsJobs } from './campaigns.jobs';
import { CampaignsPrivacyContributor } from './campaigns.privacy';
import { CampaignsService } from './campaigns.service';
import { ParticipationsService } from './participations.service';

/**
 * BE-029 community campaign proposals and merchant consent. Owns campaigns, campaign_versions,
 * campaign_participations, campaign_products, campaign_funding, campaign_operator_grants and campaign_capacity.
 *
 * Exports:
 *  - CampaignEconomicsService — the BE-030 seam (canonical economics inputs, `economicsInputsHash`,
 *    `recordEconomicsValidation`, `refreshReadiness`); see its class comment.
 *  - CampaignsService — campaign reads for box checkout (BE-031).
 * Publishes campaign.participation.invited (rendered as an in-app notice by notifications), campaign.version_created,
 * campaign.published / paused / ended and campaign.participation.accepted / declined / withdrawn / allocation_reduced.
 * Job: campaigns.end-expired.
 */
@Module({
  imports: [MembershipsModule],
  controllers: [CampaignsAdminController, ParticipationsController, PublicCampaignsController],
  providers: [CampaignStore, CampaignEconomicsService, CampaignsService, ParticipationsService, CampaignsJobs, CampaignsPrivacyContributor],
  exports: [CampaignEconomicsService, CampaignsService],
})
export class CampaignsModule {}
