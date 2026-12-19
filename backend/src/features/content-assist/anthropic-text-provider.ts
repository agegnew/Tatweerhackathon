import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { Logger } from '@nestjs/common';
import { Errors } from '../../core/http/errors';
import { AiDraftPrompt, AiDraftResult, AiTextProvider, PhotoInput, PhotoReadResult } from './ai-text-provider';
import { PHOTO_DRAFT_SYSTEM_PROMPT, PHOTO_DRAFT_USER_TEXT, PhotoDraftOutput } from './photo-draft';

/** The subset of the SDK client this adapter uses (lets tests pass a fake). */
export type AnthropicMessagesClient = Pick<Anthropic, 'beta'>;

const MAX_DRAFT_CHARS = 10_000;

/**
 * Claude adapter (BE-040, opt-in with AI_DRAFT_PROVIDER=anthropic). Credentials come from the environment
 * (ANTHROPIC_API_KEY or an `ant auth login` profile); the client is created on first use so a missing key
 * never blocks startup. Refusals fall back server-side ("default" routing) before being reported as declined.
 */
export class AnthropicTextProvider extends AiTextProvider {
  readonly name = 'anthropic';
  private readonly logger = new Logger(AnthropicTextProvider.name);
  private client: AnthropicMessagesClient | null;

  constructor(
    private readonly model: string,
    private readonly timeoutMs: number,
    client?: AnthropicMessagesClient,
  ) {
    super();
    this.client = client ?? null;
  }

  async draft(prompt: AiDraftPrompt): Promise<AiDraftResult> {
    let response: Anthropic.Beta.BetaMessage;
    try {
      this.client ??= new Anthropic({ maxRetries: 1, timeout: this.timeoutMs });
      response = await this.client.beta.messages.create({
        model: this.model,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low' },
        system: prompt.system,
        messages: [{ role: 'user', content: prompt.user }],
      });
    } catch (err) {
      throw this.unavailable(err);
    }

    if (response.stop_reason === 'refusal') {
      this.logger.warn(`draft declined by provider (category=${response.stop_details?.category ?? 'none'})`);
      throw Errors.unprocessable('AI_DRAFT_DECLINED', 'The assistant could not draft this listing; edit it manually');
    }
    if (response.stop_reason !== 'end_turn') {
      this.logger.warn(`draft ended with stop_reason=${response.stop_reason}`);
      throw Errors.unavailable('AI_DRAFT_UNAVAILABLE', 'The draft could not be completed; try again or edit manually');
    }
    const text = response.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('')
      .trim();
    if (!text || text.length > MAX_DRAFT_CHARS) {
      throw Errors.unavailable('AI_DRAFT_UNAVAILABLE', 'The draft could not be completed; try again or edit manually');
    }
    return { text, model: response.model };
  }

  /**
   * Vision + structured output: the reply is validated against PhotoDraftOutput by the SDK (`parsed_output`).
   * The photo itself is never logged.
   */
  async readPhoto(photo: PhotoInput): Promise<PhotoReadResult> {
    let response;
    try {
      this.client ??= new Anthropic({ maxRetries: 1, timeout: this.timeoutMs });
      response = await this.client.beta.messages.parse({
        model: this.model,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low', format: betaZodOutputFormat(PhotoDraftOutput) },
        system: PHOTO_DRAFT_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: photo.mediaType, data: photo.data.toString('base64') } },
              { type: 'text', text: PHOTO_DRAFT_USER_TEXT },
            ],
          },
        ],
      });
    } catch (err) {
      throw this.unavailable(err);
    }

    if (response.stop_reason === 'refusal') {
      this.logger.warn(`photo read declined by provider (category=${response.stop_details?.category ?? 'none'})`);
      throw Errors.unprocessable('AI_DRAFT_DECLINED', 'The assistant could not read this photo; fill in the product manually');
    }
    if (response.stop_reason !== 'end_turn' || !response.parsed_output) {
      this.logger.warn(`photo read ended with stop_reason=${response.stop_reason} parsed=${response.parsed_output ? 'yes' : 'no'}`);
      throw Errors.unavailable('AI_DRAFT_UNAVAILABLE', 'The photo could not be read; try again or fill in the product manually');
    }
    return { draft: response.parsed_output, model: response.model };
  }

  /** Logs the failure class (never the prompt) and maps every provider failure to one retryable 503. */
  private unavailable(err: unknown) {
    if (err instanceof Anthropic.RateLimitError) {
      this.logger.warn('provider rate limited the draft request');
    } else if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      this.logger.error('provider rejected the credentials; check ANTHROPIC_API_KEY');
    } else if (err instanceof Anthropic.BadRequestError) {
      this.logger.error(`provider rejected the request: ${err.message}`);
    } else if (err instanceof Anthropic.APIConnectionTimeoutError) {
      this.logger.warn('provider timed out');
    } else if (err instanceof Anthropic.APIError) {
      this.logger.warn(`provider error status=${String(err.status)}`);
    } else {
      this.logger.error(`draft request failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    return Errors.unavailable('AI_DRAFT_UNAVAILABLE', 'Draft assistance is temporarily unavailable; edit the listing manually');
  }
}
