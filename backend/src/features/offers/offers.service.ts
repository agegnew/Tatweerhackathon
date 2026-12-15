import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { assertVersion } from '../../core/http/etag';
import { OutboxService } from '../../core/messaging/outbox.service';
import { Actor, requireUserId } from '../../core/security/actor';
import { AccessService, BusinessAccess, isUuid } from '../memberships/access.service';
import { cursorAtSql, pageOf, readCursor } from '../memberships/keyset';
import { OfferStore } from './offer-store';
import { OfferDto, OfferInput, OfferRules, OfferTerms, sameEconomics, termsFromRow, toOfferDto } from './offer-terms';

export const OFFERS_END_JOB = 'offers.end-expired';

type Page = { cursor?: string; limit: number };

/**
 * Merchant offers (BE-022, UF-011, BR-014..016). Owns `offers` (identity, title, status, ETag version),
 * `offer_versions` (immutable economics once published: never rewritten, economic edits insert a new version) and `offer_usages`.
 *
 * Lifecycle: DRAFT → PUBLISHED ⇄ PAUSED → ENDED (job `offers.end-expired`, reads already project ENDED).
 *  - DRAFT edits rewrite the single unpublished version in place.
 *  - PUBLISHED: a title edit is in place; an economic edit (kind/rules/window) is validated like a publication and
 *    creates and publishes version n+1 at once — opened/paid checkouts keep the version they snapshotted.
 *  - PAUSED: an economic edit creates (or rewrites) an unpublished revision that `publishOffer` validates and publishes.
 *  - ENDED/ARCHIVED offers are immutable.
 * Publishing requires a VERIFIED business (BR-008) and valid future terms ("invalid discount math … or expired dates
 * block publishing", UF-011). The merchant controls its offers: only `offers.manage` members of the business can
 * change them; there is no administrator price override (BR-014).
 *
 * Documented read-only cross-feature reads: `businesses` (public visibility), `product_variants` (eligible SKU scope
 * belongs to the business; bundle math against current prices).
 * Publishes `offer.published` / `offer.paused` { offerId, businessId, regionId, termsVersion }.
 */
@Injectable()
export class OffersService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly store: OfferStore,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------------------------------ reads

  /** listBusinessOffers (public): published offers running now, of a VERIFIED business only. */
  async listPublic(businessId: string, page: Page): Promise<{ items: OfferDto[]; nextCursor: string | null }> {
    const business = isUuid(businessId) ? await this.db.maybeOne(`SELECT id, status FROM businesses WHERE id = $1`, [businessId]) : null;
    if (!business || business.status !== 'VERIFIED') throw Errors.notFound('Business not found');
    const c = readCursor(page.cursor);
    const rows = await this.db.query<Row & { id: string; cursor_at: string }>(
      `SELECT o.*, to_jsonb(v) AS terms_row, ${cursorAtSql('o.created_at')} AS cursor_at
         FROM offers o
         JOIN LATERAL (SELECT * FROM offer_versions ov WHERE ov.offer_id = o.id ORDER BY ov.version DESC LIMIT 1) v ON true
        WHERE o.business_id = $1 AND o.status = 'PUBLISHED'
          AND v.published_at IS NOT NULL AND v.starts_at <= now() AND v.ends_at > now()
          AND ($2::timestamptz IS NULL OR (o.created_at, o.id) < ($2::timestamptz, $3::uuid))
        ORDER BY o.created_at DESC, o.id DESC LIMIT $4`,
      [business.id, c?.at ?? null, c?.id ?? null, page.limit + 1],
    );
    const p = pageOf(rows, page.limit);
    const now = Date.now();
    const items = p.rows
      .map((r) => ({ r, t: termsFromRow(r.terms_row) }))
      .filter(({ t }) => t.valid)
      .map(({ r, t }) => toOfferDto(r, t.terms, now));
    return { items, nextCursor: p.nextCursor };
  }

  /** listManagedOffers (offers.read): every offer of the business, latest terms (pending revisions included). */
  async listManaged(actor: Actor, businessId: string, page: Page): Promise<{ items: OfferDto[]; nextCursor: string | null }> {
    const access = await this.access.requireBusiness(actor, businessId, 'offers.read');
    const c = readCursor(page.cursor);
    const rows = await this.db.query<Row & { id: string; cursor_at: string }>(
      `SELECT o.*, to_jsonb(v) AS terms_row, ${cursorAtSql('o.created_at')} AS cursor_at
         FROM offers o
         JOIN LATERAL (SELECT * FROM offer_versions ov WHERE ov.offer_id = o.id ORDER BY ov.version DESC LIMIT 1) v ON true
        WHERE o.business_id = $1 AND ($2::timestamptz IS NULL OR (o.created_at, o.id) < ($2::timestamptz, $3::uuid))
        ORDER BY o.created_at DESC, o.id DESC LIMIT $4`,
      [access.businessId, c?.at ?? null, c?.id ?? null, page.limit + 1],
    );
    const p = pageOf(rows, page.limit);
    const now = Date.now();
    const items = await this.withUsage(p.rows.map((r) => toOfferDto(r, termsFromRow(r.terms_row).terms, now)));
    return { items, nextCursor: p.nextCursor };
  }

  // ------------------------------------------------------------------------------------------ commands

  /** createOffer (offers.manage, idempotent): always a DRAFT with terms version 1 (unpublished). */
  async create(actor: Actor, businessId: string, input: OfferInput): Promise<OfferDto> {
    requireUserId(actor);
    const access = await this.access.requireBusiness(actor, businessId, 'offers.manage');
    return this.db.transaction(async () => {
      await this.assertVariantScope(access.businessId, input.rules);
      const o = await this.db.one(
        `INSERT INTO offers(business_id, title_en, title_ar, status, version) VALUES ($1,$2,$3,'DRAFT',1) RETURNING *`,
        [access.businessId, input.title.en, input.title.ar?.trim() || null],
      );
      const v = await this.insertVersion(o.id, 1, input, false);
      // A new offer has no usage yet (managed view, B10).
      return { ...toOfferDto(o, termsFromRow(v).terms), usage: { applied: 0, reserved: 0 } };
    });
  }

  /** updateOffer (offers.manage, If-Match). See the class comment for the per-status behavior. */
  async update(actor: Actor, businessId: string, offerId: string, expectedVersion: number, input: OfferInput): Promise<OfferDto> {
    const userId = requireUserId(actor);
    const access = await this.access.requireBusiness(actor, businessId, 'offers.manage');
    const dto = await this.db.transaction(async () => {
      const o = await this.lockManaged(access, offerId);
      assertVersion(expectedVersion, o.version);
      const latestRow = (await this.store.latestVersion(o.id))!;
      const latest = termsFromRow(latestRow).terms;
      if (o.status === 'ENDED' || o.status === 'ARCHIVED' || (o.status !== 'DRAFT' && latest.endsAt.getTime() <= Date.now())) {
        throw Errors.conflict('OFFER_STATE_CONFLICT', 'An ended offer cannot be edited; create a new offer', [{ status: o.status }]);
      }
      await this.assertVariantScope(access.businessId, input.rules);
      const economic = !sameEconomics(latest, { kind: input.kind, rules: input.rules, startsAt: input.startsAt, endsAt: input.endsAt });
      const titleChanged = o.title_en !== input.title.en || (o.title_ar ?? null) !== (input.title.ar?.trim() || null);
      if (!economic && !titleChanged) return toOfferDto(o, latest);

      let current: Row = latestRow;
      if (economic) {
        if (!latestRow.published_at) {
          current = await this.rewriteUnpublished(latestRow.id, input);
        } else if (o.status === 'PUBLISHED') {
          // Live offer: the revision is validated like a publication and replaces the terms for NEW quotes only.
          this.access.requireOperational(access);
          await this.assertPublishable(access.businessId, { ...latest, kind: input.kind, rules: input.rules, startsAt: input.startsAt, endsAt: input.endsAt });
          current = await this.insertVersion(o.id, latest.termsVersion + 1, input, true);
        } else {
          current = await this.insertVersion(o.id, latest.termsVersion + 1, input, false);
        }
      }
      const updated = await this.db.one(
        `UPDATE offers SET title_en = $2, title_ar = $3, version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`,
        [o.id, input.title.en, input.title.ar?.trim() || null],
      );
      const terms = termsFromRow(current).terms;
      if (economic && current.published_at) await this.published(updated, terms, access, userId, 'offer.revised');
      return toOfferDto(updated, terms);
    });
    return (await this.withUsage([dto]))[0];
  }

  /** publishOffer (offers.manage, idempotent): DRAFT/PAUSED → PUBLISHED after validation; PUBLISHED is a no-op. */
  async publish(actor: Actor, businessId: string, offerId: string): Promise<OfferDto> {
    const userId = requireUserId(actor);
    const access = await this.access.requireBusiness(actor, businessId, 'offers.manage');
    const dto = await this.db.transaction(async () => {
      const o = await this.lockManaged(access, offerId);
      const latestRow = (await this.store.latestVersion(o.id))!;
      const latest = termsFromRow(latestRow).terms;
      if (o.status === 'PUBLISHED' && latest.endsAt.getTime() > Date.now()) return toOfferDto(o, latest);
      if (o.status !== 'DRAFT' && o.status !== 'PAUSED') {
        throw Errors.conflict('INVALID_TRANSITION', `An offer cannot move from ${o.status} to PUBLISHED`, [{ from: o.status, to: 'PUBLISHED' }]);
      }
      this.access.requireOperational(access);
      await this.assertPublishable(access.businessId, latest);
      const versionRow = latestRow.published_at
        ? latestRow
        : await this.db.one(`UPDATE offer_versions SET published_at = now(), updated_at = now() WHERE id = $1 RETURNING *`, [latestRow.id]);
      const updated = await this.db.one(`UPDATE offers SET status = 'PUBLISHED', version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`, [o.id]);
      const terms = termsFromRow(versionRow).terms;
      await this.published(updated, terms, access, userId, 'offer.published');
      return toOfferDto(updated, terms);
    });
    return (await this.withUsage([dto]))[0];
  }

  /** pauseOffer (offers.manage, idempotent): stops new use; opened/paid checkouts keep their frozen terms. */
  async pause(actor: Actor, businessId: string, offerId: string): Promise<OfferDto> {
    const userId = requireUserId(actor);
    const access = await this.access.requireBusiness(actor, businessId, 'offers.manage');
    const dto = await this.db.transaction(async () => {
      const o = await this.lockManaged(access, offerId);
      const latest = termsFromRow((await this.store.latestVersion(o.id))!).terms;
      if (o.status === 'PAUSED') return toOfferDto(o, latest);
      if (o.status !== 'PUBLISHED' || latest.endsAt.getTime() <= Date.now()) {
        throw Errors.conflict('INVALID_TRANSITION', `An offer cannot move from ${o.status} to PAUSED`, [{ from: o.status, to: 'PAUSED' }]);
      }
      const updated = await this.db.one(`UPDATE offers SET status = 'PAUSED', version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`, [o.id]);
      await this.outbox.publish({
        type: 'offer.paused',
        aggregateType: 'offer',
        aggregateId: o.id,
        aggregateVersion: updated.version,
        payload: { offerId: o.id, businessId: o.business_id, regionId: access.regionId, termsVersion: latest.termsVersion },
      });
      await this.audit.record({
        action: 'offer.paused',
        resourceType: 'offer',
        resourceId: o.id,
        actorUserId: userId,
        businessId: o.business_id,
        regionId: access.regionId,
        detail: { termsVersion: latest.termsVersion },
      });
      return toOfferDto(updated, latest);
    });
    return (await this.withUsage([dto]))[0];
  }

  /** Managed views (B10): adds how many checkouts applied or still hold each offer (counts only, never who). */
  private async withUsage(dtos: OfferDto[]): Promise<OfferDto[]> {
    const usage = await this.store.usageSummaries(dtos.map((d) => d.id));
    return dtos.map((d) => ({ ...d, usage: usage.get(d.id) ?? { applied: 0, reserved: 0 } }));
  }

  // ------------------------------------------------------------------------------------------ async inputs

  /** Job: persists ENDED for published/paused offers whose current terms ended (reads never depend on it). */
  async endExpiredOffers(): Promise<number> {
    const rows = await this.db.query(
      `UPDATE offers o SET status = 'ENDED', version = version + 1, updated_at = now()
        WHERE o.status IN ('PUBLISHED','PAUSED')
          AND (SELECT ov.ends_at FROM offer_versions ov WHERE ov.offer_id = o.id ORDER BY ov.version DESC LIMIT 1) <= now()
        RETURNING o.id`,
    );
    return rows.length;
  }

  /** checkout.expired / checkout.cancelled: RESERVED usages of an unpaid checkout are RELEASED (idempotent). */
  async releaseUsages(checkoutId: string): Promise<void> {
    if (!isUuid(checkoutId)) return;
    await this.db.exec(`UPDATE offer_usages SET status = 'RELEASED', updated_at = now() WHERE checkout_id = $1 AND status = 'RESERVED'`, [checkoutId]);
  }

  /** order.confirmed: the paid checkout's RESERVED usages become APPLIED (idempotent). */
  async applyUsages(checkoutId: string): Promise<void> {
    if (!isUuid(checkoutId)) return;
    await this.db.exec(`UPDATE offer_usages SET status = 'APPLIED', expires_at = NULL, updated_at = now() WHERE checkout_id = $1 AND status = 'RESERVED'`, [
      checkoutId,
    ]);
  }

  // ------------------------------------------------------------------------------------------ internals

  private async lockManaged(access: BusinessAccess, offerId: string): Promise<Row> {
    const o = await this.store.lockOffer(offerId, access.businessId);
    if (!o) throw Errors.notFound('Offer not found');
    return o;
  }

  private async insertVersion(offerId: string, version: number, input: OfferInput, publish: boolean): Promise<Row> {
    return this.db.one(
      `INSERT INTO offer_versions(offer_id, version, kind, rules, starts_at, ends_at, max_redemptions, per_customer_limit, published_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CASE WHEN $9::boolean THEN now() END) RETURNING *`,
      [
        offerId,
        version,
        input.kind,
        JSON.stringify(storedRules(input.rules)),
        input.startsAt,
        input.endsAt,
        input.rules.maxRedemptions,
        input.rules.perCustomerLimit,
        publish,
      ],
    );
  }

  private async rewriteUnpublished(versionId: string, input: OfferInput): Promise<Row> {
    return this.db.one(
      `UPDATE offer_versions SET kind = $2, rules = $3, starts_at = $4, ends_at = $5, max_redemptions = $6, per_customer_limit = $7,
              updated_at = now()
        WHERE id = $1 AND published_at IS NULL RETURNING *`,
      [versionId, input.kind, JSON.stringify(storedRules(input.rules)), input.startsAt, input.endsAt, input.rules.maxRedemptions, input.rules.perCustomerLimit],
    );
  }

  /** The SKU scope must name variants of this business only (tenant isolation of offers). */
  private async assertVariantScope(businessId: string, rules: OfferRules): Promise<void> {
    if (!rules.eligibleVariantIds.length) return;
    const found = await this.db.query<{ id: string }>(`SELECT id FROM product_variants WHERE business_id = $1 AND id = ANY($2::uuid[])`, [
      businessId,
      rules.eligibleVariantIds,
    ]);
    const known = new Set(found.map((r) => r.id));
    const foreign = rules.eligibleVariantIds.filter((id) => !known.has(id));
    if (foreign.length) {
      throw Errors.unprocessable('VARIANT_UNAVAILABLE', 'Offer products must be variants of this business', foreign.map((variantId) => ({ field: 'rules.eligibleVariantIds', variantId })));
    }
  }

  /** Publication checks: valid, unexpired terms and discount math that can actually reduce a price (UF-011). */
  private async assertPublishable(businessId: string, terms: Pick<OfferTerms, 'kind' | 'rules' | 'startsAt' | 'endsAt'>): Promise<void> {
    const problems: Array<{ field: string; reason: string }> = [];
    if (terms.endsAt.getTime() <= Date.now()) problems.push({ field: 'endsAt', reason: 'EXPIRED' });
    if (terms.kind === 'BUNDLE' || terms.kind === 'BOGO') {
      const scope = terms.rules.eligibleVariantIds;
      const best = await this.db.one<{ n: number; max_price: number | null }>(
        `SELECT count(*)::int AS n, max(v.price_minor) AS max_price
           FROM product_variants v JOIN products p ON p.id = v.product_id AND p.business_id = v.business_id
          WHERE v.business_id = $1 AND v.active AND p.status = 'ACTIVE' AND (cardinality($2::uuid[]) = 0 OR v.id = ANY($2::uuid[]))`,
        [businessId, scope],
      );
      if (!best.n) problems.push({ field: 'rules.eligibleVariantIds', reason: 'NO_SELLABLE_VARIANT' });
      else if (terms.kind === 'BUNDLE' && BigInt(terms.rules.bundlePriceMinor!) >= BigInt(terms.rules.buyQuantity!) * BigInt(best.max_price ?? 0)) {
        problems.push({ field: 'rules.bundlePriceMinor', reason: 'INVALID_DISCOUNT_MATH' });
      }
    }
    if (problems.length) throw Errors.unprocessable('OFFER_NOT_PUBLISHABLE', 'The offer terms cannot be published', problems);
  }

  private async published(o: Row, terms: OfferTerms, access: BusinessAccess, userId: string, action: string): Promise<void> {
    await this.outbox.publish({
      type: 'offer.published',
      aggregateType: 'offer',
      aggregateId: o.id,
      aggregateVersion: o.version,
      payload: { offerId: o.id, businessId: o.business_id, regionId: access.regionId, termsVersion: terms.termsVersion },
    });
    await this.audit.record({
      action,
      resourceType: 'offer',
      resourceId: o.id,
      actorUserId: userId,
      businessId: o.business_id,
      regionId: access.regionId,
      detail: { termsVersion: terms.termsVersion, kind: terms.kind, startsAt: terms.startsAt.toISOString(), endsAt: terms.endsAt.toISOString() },
    });
  }
}

/** Rules document as stored (undefined benefit fields dropped; caps duplicated in their columns). */
function storedRules(rules: OfferRules): Record<string, unknown> {
  return Object.fromEntries(Object.entries(rules).filter(([, v]) => v !== undefined));
}
