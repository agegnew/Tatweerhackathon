import { Module } from '@nestjs/common';
import { RewardsPrivacyContributor } from './rewards.privacy';
import { MembershipsModule } from '../memberships/memberships.module';
import { RewardsController } from './rewards.controller';
import { RewardsService } from './rewards.service';

/**
 * BE-018 funded rewards and atomic redemption. Owns reward_definitions, reward_grants, reward_grant_evidence,
 * reward_redemptions and reward_grant_exceptions. Publishes reward.granted / reward.redeemed / reward.revoked.
 * Job: rewards.expire-due. Exports RewardsService (issuance/revocation for the challenges feature).
 */
@Module({
  imports: [MembershipsModule],
  controllers: [RewardsController],
  providers: [RewardsService, RewardsPrivacyContributor],
  exports: [RewardsService],
})
export class RewardsModule {}
