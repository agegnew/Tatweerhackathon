import { Global, Module } from '@nestjs/common';
import { MembershipsModule } from '../memberships/memberships.module';
import { CHALLENGE_PROGRESS_READER } from '../passport/challenge-progress.port';
import { RewardsModule } from '../rewards/rewards.module';
import { ChallengeProgressService } from './challenge-progress.service';
import { ChallengeEventConsumers } from './challenges.consumers';
import { ChallengesController } from './challenges.controller';
import { ChallengesPrivacyContributor } from './challenges.privacy';
import { ChallengesService } from './challenges.service';

/**
 * BE-017 versioned challenges and eligibility. Owns challenges, challenge_progress and challenge_evidence.
 * Consumes passport.stamp.awarded / passport.stamp.reversed / refund.succeeded; issues and revokes funded grants
 * through RewardsService. Job: challenges.end-expired.
 *
 * Global only to provide CHALLENGE_PROGRESS_READER to the passport feature (GET /me/passport) without a module
 * import cycle; no other provider is meant to be injected implicitly.
 */
@Global()
@Module({
  imports: [MembershipsModule, RewardsModule],
  controllers: [ChallengesController],
  providers: [
    ChallengesService,
    ChallengeProgressService,
    ChallengeEventConsumers,
    ChallengesPrivacyContributor,
    { provide: CHALLENGE_PROGRESS_READER, useExisting: ChallengeProgressService },
  ],
  exports: [ChallengesService, ChallengeProgressService, CHALLENGE_PROGRESS_READER],
})
export class ChallengesModule {}
