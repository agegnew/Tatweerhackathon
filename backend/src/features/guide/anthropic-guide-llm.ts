import Anthropic from '@anthropic-ai/sdk';
import { Logger } from '@nestjs/common';
import { Errors } from '../../core/http/errors';
import { GuideLlm, GuideLlmRequest, GuideLlmTurn } from './guide-llm';

/** Below this, a model call cannot usefully start before the request deadline. */
const MIN_CALL_MS = 3000;
/** Shortest attempt worth splitting the remaining time for a retry. */
const MIN_RETRY_ATTEMPT_MS = 15_000;

class GuideDeadlineError extends Error {}

/** The subset of the SDK client this adapter uses (lets tests pass a fake). */
export type GuideMessagesClient = Pick<Anthropic, 'beta'>;

export type GuideEffort = 'low' | 'medium' | 'high';

/**
 * Claude adapter for the Liwa Guide (AI_GUIDE_PROVIDER=anthropic). Credentials come from the environment
 * (ANTHROPIC_API_KEY or an `ant auth login` profile); the client is created on first use so a missing key never
 * blocks startup. Thinking stays adaptive (the model default); `effort` bounds latency and cost. The system prompt
 * and tool list are stable across requests, so a cache breakpoint on the system block caches both. Refusals fall
 * back server-side ("default" routing) before reaching the service.
 */
export class AnthropicGuideLlm extends GuideLlm {
  readonly name = 'anthropic';
  private readonly logger = new Logger(AnthropicGuideLlm.name);
  private client: GuideMessagesClient | null;

  constructor(
    private readonly model: string,
    private readonly timeoutMs: number,
    private readonly effort: GuideEffort,
    client?: GuideMessagesClient,
  ) {
    super();
    this.client = client ?? null;
  }

  async complete(request: GuideLlmRequest): Promise<GuideLlmTurn> {
    // Two attempts (one retry for transient provider errors) share what is left of the request deadline; when too
    // little is left for two useful attempts, one attempt gets all of it.
    const remaining = request.deadlineAt - Date.now();
    if (remaining < MIN_CALL_MS) throw this.unavailable(new GuideDeadlineError());
    const half = Math.min(this.timeoutMs, Math.floor(remaining / 2));
    const [timeout, maxRetries] = half >= MIN_RETRY_ATTEMPT_MS ? [half, 1] : [Math.min(this.timeoutMs, remaining), 0];
    let response: Anthropic.Beta.BetaMessage;
    try {
      this.client ??= new Anthropic();
      response = await this.client.beta.messages.create({
        model: request.model ?? this.model,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: this.effort, format: { type: 'json_schema', schema: request.answerSchema } },
        system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
        tools: request.tools,
        tool_choice: { type: request.toolChoice },
        messages: request.messages,
      }, { timeout, maxRetries });
    } catch (err) {
      throw this.unavailable(err);
    }
    return {
      stopReason: response.stop_reason,
      content: response.content,
      model: response.model,
      usage: {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
      },
    };
  }

  /** Logs the failure class (never the conversation) and maps every provider failure to one retryable 503. */
  private unavailable(err: unknown) {
    if (err instanceof GuideDeadlineError) {
      this.logger.warn('guide request deadline reached before the next model call');
    } else if (err instanceof Anthropic.RateLimitError) {
      this.logger.warn('provider rate limited the guide request');
    } else if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      this.logger.error('provider rejected the credentials; check ANTHROPIC_API_KEY');
    } else if (err instanceof Anthropic.BadRequestError) {
      this.logger.error(`provider rejected the guide request: ${err.message}`);
    } else if (err instanceof Anthropic.APIConnectionTimeoutError) {
      this.logger.warn('provider timed out');
    } else if (err instanceof Anthropic.APIError) {
      this.logger.warn(`provider error status=${String(err.status)}`);
    } else {
      this.logger.error(`guide request failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    return Errors.unavailable('AI_GUIDE_UNAVAILABLE', 'The Liwa Guide is temporarily unavailable; try again or use search and the route planner');
  }
}
