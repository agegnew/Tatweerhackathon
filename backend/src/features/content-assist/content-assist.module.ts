import { Module } from '@nestjs/common';
import { AppConfig } from '../../core/config/app-config';
import { StorageModule } from '../../core/storage/storage.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { AiTextProvider, DisabledAiTextProvider } from './ai-text-provider';
import { AnthropicTextProvider } from './anthropic-text-provider';
import { ContentAssistController } from './content-assist.controller';
import { ContentAssistService } from './content-assist.service';

/**
 * BE-040 (P2 optional): merchant listing and EN/AR translation drafts through an approved text provider.
 * AI_DRAFT_PROVIDER=disabled (default) answers 503 AI_DRAFTS_UNAVAILABLE; manual editing never depends on it.
 */
@Module({
  imports: [MembershipsModule, StorageModule],
  controllers: [ContentAssistController],
  providers: [
    ContentAssistService,
    {
      provide: AiTextProvider,
      inject: [AppConfig],
      useFactory: (config: AppConfig): AiTextProvider =>
        config.env.AI_DRAFT_PROVIDER === 'anthropic'
          ? new AnthropicTextProvider(config.env.AI_DRAFT_MODEL, config.env.AI_DRAFT_TIMEOUT_SECONDS * 1000)
          : new DisabledAiTextProvider(),
    },
  ],
})
export class ContentAssistModule {}
