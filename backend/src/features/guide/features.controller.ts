import { Controller, Get, Header } from '@nestjs/common';
import { AppConfig } from '../../core/config/app-config';
import { ok } from '../../core/http/pagination';
import { GuideService } from './guide.service';

/** OpenAPI `FeatureFlags` (A10): which optional AI features clients should offer. */
export interface FeatureFlagsDto {
  /** Liwa Guide chat and route assistant (POST /guide/messages, /routes/assistant). */
  aiGuide: boolean;
  /** Merchant AI draft assistance (content-assist). */
  aiDrafts: boolean;
}

/**
 * getFeatures — public. Lets clients hide AI entry points instead of showing a button that answers 503. Booleans only:
 * no provider, model or quota detail. A `true` is a hint, not a promise (per-caller rate limits still apply).
 */
@Controller('features')
export class FeaturesController {
  constructor(
    private readonly config: AppConfig,
    private readonly guide: GuideService,
  ) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=30')
  getFeatures(): { data: FeatureFlagsDto } {
    const env = this.config.env;
    return ok({
      aiGuide: this.guide.isAvailable(),
      aiDrafts: env.AI_DRAFT_PROVIDER === 'anthropic' && env.EXTERNAL_EFFECTS_ENABLED,
    });
  }
}
