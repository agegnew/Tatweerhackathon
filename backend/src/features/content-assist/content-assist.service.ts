import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../../core/audit/audit.service';
import { AppConfig } from '../../core/config/app-config';
import { Db } from '../../core/database/db';
import { DomainError, Errors } from '../../core/http/errors';
import { Actor } from '../../core/security/actor';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { ContentRejected, sanitizeImage, sniffContent } from '../../core/storage/inspection';
import { MediaStorage } from '../../core/storage/media-storage';
import { AccessService, isUuid } from '../memberships/access.service';
import { AiTextProvider } from './ai-text-provider';
import { buildDraftPrompt, ProductFacts } from './draft-prompt';
import { normalizePhotoDraft, PHOTO_DRAFT_MAX_BYTES, PHOTO_DRAFT_MEDIA_TYPES, PhotoDraft, PhotoMediaType } from './photo-draft';

/** OpenAPI AiDraftInput. */
export const AiDraftInput = z.strictObject({
  productId: z.uuid(),
  targetLocale: z.enum(['en', 'ar']),
  instructions: z.string().max(2000).optional(),
});
export type AiDraftInputDto = z.infer<typeof AiDraftInput>;

export interface AiDraftDto {
  text: string;
  locale: 'en' | 'ar';
  requiresOwnerApproval: true;
}

/** "Snap to add": the business's own uploaded product photo (status PROCESSING or APPROVED). */
export const PhotoDraftInput = z.strictObject({
  mediaId: z.uuid(),
});
export type PhotoDraftInputDto = z.infer<typeof PhotoDraftInput>;

export type PhotoDraftDto = PhotoDraft & { mediaId: string; requiresOwnerApproval: true };

/**
 * BE-040 optional listing/translation drafts. The result is returned to the merchant only: nothing is written
 * to the product, so publication still goes through the normal reviewed product edit (owner approval).
 */
@Injectable()
export class ContentAssistService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
    private readonly config: AppConfig,
    private readonly provider: AiTextProvider,
    private readonly storage: MediaStorage,
  ) {}

  async createDraft(actor: Actor, businessId: string, input: AiDraftInputDto): Promise<AiDraftDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'content.write');
    const facts = await this.loadFacts(access.businessId, input.productId);
    if (!this.config.env.EXTERNAL_EFFECTS_ENABLED) {
      throw Errors.unavailable('AI_DRAFTS_UNAVAILABLE', 'Draft assistance is paused in this environment; edit the listing manually');
    }
    // Abuse and cost controls, counted before the provider call so failures also count.
    this.limiter.consume('ai-draft-user', actor.user!.id, 20, 3600);
    this.limiter.consume('ai-draft-business', access.businessId, 60, 3600);

    const prompt = buildDraftPrompt(facts, input.targetLocale, input.instructions);
    let result;
    try {
      result = await this.provider.draft(prompt);
    } catch (err) {
      if (err instanceof DomainError) throw err;
      throw Errors.unavailable('AI_DRAFT_UNAVAILABLE', 'Draft assistance is temporarily unavailable; edit the listing manually');
    }

    await this.audit.record({
      action: 'content.ai_draft.created',
      resourceType: 'product',
      resourceId: input.productId,
      actorUserId: actor.user!.id,
      businessId: access.businessId,
      // Metadata only: the draft text is not stored.
      detail: { targetLocale: input.targetLocale, provider: this.provider.name, model: result.model, characters: result.text.length },
    });
    return { text: result.text, locale: input.targetLocale, requiresOwnerApproval: true };
  }

  /**
   * Reads one product photo into an editable draft (name EN/AR, description EN/AR, category, unit, suggested price).
   * Nothing is created: the business app fills its Add-product form and the owner saves it. The photo is sent to
   * the provider without its metadata (location, camera), and only metadata is audited.
   */
  async createPhotoDraft(actor: Actor, businessId: string, input: PhotoDraftInputDto): Promise<PhotoDraftDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'products.write');
    const photo = await this.loadPhoto(access.businessId, input.mediaId);
    if (!this.config.env.EXTERNAL_EFFECTS_ENABLED) {
      throw Errors.unavailable('AI_DRAFTS_UNAVAILABLE', 'Photo reading is paused in this environment; fill in the product manually');
    }
    this.limiter.consume('photo-draft-user', actor.user!.id, 20, 3600);
    this.limiter.consume('photo-draft-business', access.businessId, 60, 3600);

    let result;
    try {
      result = await this.provider.readPhoto(photo);
    } catch (err) {
      if (err instanceof DomainError) throw err;
      throw Errors.unavailable('AI_DRAFT_UNAVAILABLE', 'Photo reading is temporarily unavailable; fill in the product manually');
    }
    const draft = normalizePhotoDraft(result.draft);

    await this.audit.record({
      action: 'catalog.photo_draft.created',
      resourceType: 'media_asset',
      resourceId: input.mediaId,
      actorUserId: actor.user!.id,
      businessId: access.businessId,
      detail: { provider: this.provider.name, model: result.model, recognized: draft.recognized, priceSuggested: draft.priceMinor !== null },
    });
    return { ...draft, mediaId: input.mediaId, requiresOwnerApproval: true };
  }

  /** This business's uploaded image, as clean bytes: content-sniffed and stripped of metadata. */
  private async loadPhoto(businessId: string, mediaId: string): Promise<{ data: Buffer; mediaType: PhotoMediaType }> {
    const row = await this.db.maybeOne<{ object_key: string; kind: string; status: string; size_bytes: string | number | null }>(
      `SELECT object_key, kind, status, size_bytes FROM media_assets WHERE id = $1 AND business_id = $2`,
      [mediaId, businessId],
    );
    if (!row) throw Errors.notFound('Photo not found');
    if (row.kind !== 'IMAGE') throw Errors.unprocessable('PHOTO_NOT_IMAGE', 'Choose a photo of the product');
    if (row.status === 'PENDING_UPLOAD') throw Errors.conflict('UPLOAD_INCOMPLETE', 'The photo upload has not finished yet');
    if (row.status !== 'PROCESSING' && row.status !== 'APPROVED') throw Errors.unprocessable('PHOTO_REJECTED', 'This photo cannot be used');
    if (Number(row.size_bytes ?? 0) > PHOTO_DRAFT_MAX_BYTES) throw Errors.unprocessable('PHOTO_TOO_LARGE', 'Use a smaller photo');

    const bytes = await this.storage.read(row.object_key);
    if (bytes.length > PHOTO_DRAFT_MAX_BYTES) throw Errors.unprocessable('PHOTO_TOO_LARGE', 'Use a smaller photo');
    const mime = sniffContent(bytes.subarray(0, 64))?.mime;
    if (!mime || !(PHOTO_DRAFT_MEDIA_TYPES as readonly string[]).includes(mime)) {
      throw Errors.unprocessable('PHOTO_REJECTED', 'This photo cannot be used');
    }
    try {
      return { data: sanitizeImage(bytes, mime).data, mediaType: mime as PhotoMediaType };
    } catch (err) {
      if (err instanceof ContentRejected) throw Errors.unprocessable('PHOTO_REJECTED', 'This photo cannot be used');
      throw err;
    }
  }

  /** Approved product fields of this business only; prices, stock, orders and customer data are never read. */
  private async loadFacts(businessId: string, productId: string): Promise<ProductFacts> {
    if (!isUuid(productId)) throw Errors.notFound('Product not found');
    const row = await this.db.maybeOne<{
      name_en: string;
      name_ar: string | null;
      description_en: string;
      description_ar: string | null;
      category: string;
      attributes: Record<string, unknown>;
      business_name_en: string;
      business_name_ar: string | null;
    }>(
      `SELECT p.name_en, p.name_ar, p.description_en, p.description_ar, p.category, p.attributes,
              b.name_en AS business_name_en, b.name_ar AS business_name_ar
         FROM products p JOIN businesses b ON b.id = p.business_id
        WHERE p.id = $1 AND p.business_id = $2`,
      [productId, businessId],
    );
    if (!row) throw Errors.notFound('Product not found');
    const variants = await this.db.query<{ label: string; unit: string }>(
      `SELECT label, unit FROM product_variants WHERE product_id = $1 AND business_id = $2 AND active
        ORDER BY created_at, id LIMIT 20`,
      [productId, businessId],
    );
    return {
      businessName: { en: row.business_name_en, ar: row.business_name_ar },
      name: { en: row.name_en, ar: row.name_ar },
      description: { en: row.description_en, ar: row.description_ar },
      category: row.category,
      attributes: row.attributes ?? {},
      variants: variants.map((v) => ({ label: v.label, unit: v.unit })),
    };
  }
}
