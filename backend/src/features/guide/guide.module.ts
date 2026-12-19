import { Module } from '@nestjs/common';
import { AppConfig } from '../../core/config/app-config';
import { ChallengesModule } from '../challenges/challenges.module';
import { DiscoveryModule } from '../discovery/discovery.module';
import { EventsModule } from '../events/events.module';
import { OffersModule } from '../offers/offers.module';
import { RoutesModule } from '../routes/routes.module';
import { SeasonsModule } from '../seasons/seasons.module';
import { AnthropicGuideLlm } from './anthropic-guide-llm';
import { GuideCatalog } from './guide-catalog.service';
import { DisabledGuideLlm, GuideLlm } from './guide-llm';
import { FeaturesController } from './features.controller';
import { GuideController } from './guide.controller';
import { GuideService } from './guide.service';

/**
 * Liwa Guide: AI chat guide and AI route assistant over public data (Claude through AI_GUIDE_PROVIDER=anthropic).
 * Disabled by default; the deterministic route planner and discovery never depend on it.
 */
@Module({
  imports: [DiscoveryModule, RoutesModule, EventsModule, ChallengesModule, OffersModule, SeasonsModule],
  controllers: [GuideController, FeaturesController],
  providers: [
    GuideCatalog,
    GuideService,
    {
      provide: GuideLlm,
      inject: [AppConfig],
      useFactory: (config: AppConfig): GuideLlm =>
        config.env.AI_GUIDE_PROVIDER === 'anthropic'
          ? new AnthropicGuideLlm(config.env.AI_GUIDE_MODEL, config.env.AI_GUIDE_TIMEOUT_SECONDS * 1000, config.env.AI_GUIDE_EFFORT)
          : new DisabledGuideLlm(),
    },
  ],
})
export class GuideModule {}
