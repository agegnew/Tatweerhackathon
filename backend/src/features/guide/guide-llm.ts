import type Anthropic from '@anthropic-ai/sdk';
import { Errors } from '../../core/http/errors';

/** One model request of the guide loop: a stable system prompt and tool list, the turn history and the answer schema. */
export interface GuideLlmRequest {
  system: string;
  tools: Anthropic.Beta.BetaTool[];
  messages: Anthropic.Beta.BetaMessageParam[];
  /** JSON schema the final (non-tool) answer must follow. */
  answerSchema: Record<string, unknown>;
  /** `none` on the last allowed call: the model must answer (tools stay declared because the history uses them). */
  toolChoice: 'auto' | 'none';
  /** Epoch ms by which this call must have finished (the whole guide request shares one deadline). */
  deadlineAt: number;
  /** Overrides the adapter's model for this call (voice turns use a faster one). */
  model?: string;
}

/** The model's turn, as returned by the provider (content is echoed back unchanged on the next request). */
export interface GuideLlmTurn {
  stopReason: string | null;
  content: Anthropic.Beta.BetaContentBlock[];
  /** Model that actually answered (a server-side fallback can differ from the configured one). */
  model: string;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number };
}

/**
 * Port for the Liwa Guide's model. Implementations throw 503 AI_GUIDE_UNAVAILABLE for provider failures; refusals
 * come back as `stopReason: 'refusal'` and are mapped by the service. The rest of the product never depends on it.
 */
export abstract class GuideLlm {
  abstract readonly name: string;
  abstract complete(request: GuideLlmRequest): Promise<GuideLlmTurn>;
}

/** Default: the guide is off (AI_GUIDE_PROVIDER=disabled); clients fall back to the manual route form and search. */
export class DisabledGuideLlm extends GuideLlm {
  readonly name = 'disabled';
  complete(): Promise<GuideLlmTurn> {
    return Promise.reject(Errors.unavailable('AI_GUIDE_UNAVAILABLE', 'The Liwa Guide is not available right now; use search and the route planner'));
  }
}
