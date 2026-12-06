import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../../core/audit/audit.service';
import { AppConfig } from '../../core/config/app-config';
import { Db } from '../../core/database/db';
import { DomainError, Errors } from '../../core/http/errors';
import { Actor } from '../../core/security/actor';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { AccessService, isUuid } from '../memberships/access.service';
import { AiTextProvider } from './ai-text-provider';
import { buildDraftPrompt, ProductFacts } from './draft-prompt';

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
