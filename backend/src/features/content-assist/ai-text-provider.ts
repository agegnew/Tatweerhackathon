import { Errors } from '../../core/http/errors';
import type { PhotoDraftOutputDto, PhotoMediaType } from './photo-draft';

/** A provider-neutral drafting request. The prompt is built from approved product fields only (draft-prompt.ts). */
export interface AiDraftPrompt {
  system: string;
  user: string;
}

export interface AiDraftResult {
  text: string;
  /** Model that actually produced the text (a server-side fallback can differ from the configured one). */
  model: string;
}

/**
 * BE-040 port for an approved text provider. Implementations throw DomainErrors:
 * 503 AI_DRAFT_UNAVAILABLE (provider down, timeout, misconfigured, truncated output) or
 * 422 AI_DRAFT_DECLINED (the provider declined the content). Manual editing never depends on this.
 */
export abstract class AiTextProvider {
  abstract readonly name: string;
  abstract draft(prompt: AiDraftPrompt): Promise<AiDraftResult>;
  /** "Snap to add": reads one product photo (metadata already stripped) into raw draft fields. Same error codes. */
  abstract readPhoto(photo: PhotoInput): Promise<PhotoReadResult>;
}

export interface PhotoInput {
  data: Buffer;
  mediaType: PhotoMediaType;
}

export interface PhotoReadResult {
  draft: PhotoDraftOutputDto;
  model: string;
}

/** Default: no provider until usage cost and terms are approved for live activation (BE-040 acceptance). */
export class DisabledAiTextProvider extends AiTextProvider {
  readonly name = 'disabled';

  draft(): Promise<AiDraftResult> {
    return Promise.reject(Errors.unavailable('AI_DRAFTS_UNAVAILABLE', 'Draft assistance is not available here; edit the listing manually'));
  }

  readPhoto(): Promise<PhotoReadResult> {
    return Promise.reject(Errors.unavailable('AI_DRAFTS_UNAVAILABLE', 'Photo reading is not available here; fill in the product manually'));
  }
}
