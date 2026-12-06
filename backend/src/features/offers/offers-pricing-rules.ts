import { Injectable } from '@nestjs/common';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { CheckoutPricingRules, PricingAdjustments, PricingContext, PricingReservation } from '../airpay/pricing';
import { isUuid } from '../memberships/access.service';
import { AppliedOfferSnapshot } from '../orders/sale-snapshot';
import { computeOfferDiscount } from './offer-math';
import { OfferStore, PayerIdentity } from './offer-store';
import { OfferKind, OfferTerms, termsFromRow } from './offer-terms';

/** Frozen into checkout line snapshots, the checkout pricing snapshot and the order terms (receipts). */
export interface OfferSnapshot extends AppliedOfferSnapshot {
  termsVersion: number;
  kind: OfferKind;
  titleEn: string;
}

/** Machine-readable reasons of `422 INELIGIBLE` (details[].reason); the UI explains why an offer does not apply. */
export type OfferIneligibility =
  | 'OFFER_NOT_FOUND'
  | 'OFFER_NOT_PUBLISHED'
  | 'OFFER_PAUSED'
  | 'OFFER_ENDED'
  | 'OFFER_NOT_STARTED'
  | 'OFFER_EXPIRED'
  | 'OFFER_CHANGED'
  | 'OFFER_TERMS_INVALID'
  | 'CUSTOMER_IDENTITY_REQUIRED'
  | 'AUDIENCE_NOT_MET'
  | 'OFFER_CAP_REACHED'
  | 'PER_CUSTOMER_LIMIT_REACHED'
  | 'NO_ELIGIBLE_ITEMS'
  | 'MINIMUM_SPEND_NOT_MET'
  | 'QUANTITY_NOT_MET'
  | 'NO_DISCOUNT'
  | 'STACKING_NOT_ALLOWED'
  | 'REWARD_USE_REDEMPTION';

const MESSAGES: Record<OfferIneligibility, string> = {
  OFFER_NOT_FOUND: 'This offer does not exist for this merchant',
  OFFER_NOT_PUBLISHED: 'This offer is not published',
  OFFER_PAUSED: 'This offer is paused and accepts no new purchases',
  OFFER_ENDED: 'This offer has ended',
  OFFER_NOT_STARTED: 'This offer has not started yet',
  OFFER_EXPIRED: 'This offer has expired',
  OFFER_CHANGED: 'The offer terms changed; review the updated quote',
  OFFER_TERMS_INVALID: 'This offer cannot be applied',
  CUSTOMER_IDENTITY_REQUIRED: 'This offer is limited to identified customers; sign in to use it',
  AUDIENCE_NOT_MET: 'This offer is limited to a customer group you are not part of',
  OFFER_CAP_REACHED: 'This offer has been fully redeemed',
  PER_CUSTOMER_LIMIT_REACHED: 'You already used this offer the maximum number of times',
  NO_ELIGIBLE_ITEMS: 'No item in this basket is covered by the offer',
  MINIMUM_SPEND_NOT_MET: 'The basket does not reach the offer minimum spend',
  QUANTITY_NOT_MET: 'The basket does not contain enough eligible items for this offer',
  NO_DISCOUNT: 'The offer gives no discount on this basket',
  STACKING_NOT_ALLOWED: 'Only one promotion can apply to a purchase',
  REWARD_USE_REDEMPTION: 'Rewards are redeemed through the reward redemption flow, not inside a checkout',
};

export function ineligible(reason: OfferIneligibility, field: 'offerId' | 'rewardGrantId' = 'offerId', extra: Record<string, unknown> = {}) {
  return Errors.unprocessable('INELIGIBLE', MESSAGES[reason], [{ field, reason, ...extra }]);
}

/**
 * Real offer pricing (BE-022) bound as the AirPay `CheckoutPricingRules` (airpay.module.ts). Every discount is
 * computed on the server from the published terms and list prices (offer-math.ts) and snapshotted by the quote
 * engine with the offer id, terms version id and version number.
 *
 * Capacity (maxRedemptions, perCustomerLimit) is checked at quote time for early feedback and then enforced
 * atomically at reservation (`reserve`, inside the checkout open / online intent transaction): the offer row is locked
 * FOR UPDATE, so concurrent reservations of one offer serialize and the last unit cannot be double-sold. A usage
 * holds capacity while its checkout is OPEN (unexpired hold), PAYMENT_PENDING or PAID; cancelled/expired unpaid
 * checkouts free it (BR-016). An in-store sale opened by staff has no payer yet: identity-limited audiences are
 * rejected there, and the per-customer limit is enforced when a payer claims the checkout (`bindPayer`).
 *
 * Policy: one offer per checkout, never combined with a reward (rewards use their own redemption flow), so at most
 * one economic promotion applies per line (BR-015). Paused/ended/expired offers reject NEW quotes; an already opened
 * checkout keeps its frozen snapshot until it expires (pausing preserves accepted purchases).
 */
@Injectable()
export class OffersPricingRules extends CheckoutPricingRules {
  readonly name = 'merchant-offers';
  readonly version = 1;

  constructor(
    private readonly db: Db,
    private readonly store: OfferStore,
  ) {
    super();
  }

  async evaluate(ctx: PricingContext): Promise<PricingAdjustments> {
    if (ctx.rewardGrantId) throw ineligible(ctx.offerId ? 'STACKING_NOT_ALLOWED' : 'REWARD_USE_REDEMPTION', 'rewardGrantId');
    if (!ctx.offerId) return { lineDiscounts: [] };
    const offer = isUuid(ctx.offerId)
      ? await this.db.maybeOne(`SELECT * FROM offers WHERE id = $1 AND business_id = $2`, [ctx.offerId, ctx.businessId])
      : null;
    if (!offer) throw ineligible('OFFER_NOT_FOUND');
    const terms = await this.liveTerms(offer);
    const payer = ctx.payer ?? null;
    await this.checkAudience(terms, ctx.businessId, payer, ctx.channel);
    const counts = await this.store.usageCounts(offer.id, identified(payer));
    this.checkCaps(terms, counts, identified(payer));

    const outcome = computeOfferDiscount(terms.kind, terms.rules, ctx.lines);
    if (!outcome.ok) throw ineligible(outcome.reason, 'offerId', outcome.reason === 'MINIMUM_SPEND_NOT_MET' ? { minimumSpendMinor: terms.rules.minimumSpendMinor } : {});
    return {
      lineDiscounts: outcome.lineDiscounts.map((d) => {
        const snapshot: OfferSnapshot = {
          offerId: offer.id,
          offerVersionId: terms.offerVersionId,
          discountMinor: d.discountMinor,
          termsVersion: terms.termsVersion,
          kind: terms.kind,
          titleEn: offer.title_en,
        };
        return { index: d.index, discountMinor: d.discountMinor, offer: snapshot };
      }),
    };
  }

  /**
   * Atomic capacity reservation for an opening checkout (one usage row per offer version). Locks each offer row in id
   * order, re-validates that the evaluated terms are still the live published version and counts capacity across all
   * versions of the offer. Idempotent per (version, checkout).
   */
  override async reserve(r: PricingReservation): Promise<void> {
    if (!this.db.inTransaction()) throw new Error('reserve must run inside the checkout open transaction');
    const groups = new Map<string, { offerId: string; offerVersionId: string; discountMinor: number }>();
    for (const o of r.appliedOffers) {
      const g = groups.get(o.offerVersionId) ?? { offerId: o.offerId, offerVersionId: o.offerVersionId, discountMinor: 0 };
      g.discountMinor += o.discountMinor;
      groups.set(o.offerVersionId, g);
    }
    const payer = identified(r.payer);
    for (const g of [...groups.values()].sort((a, b) => a.offerId.localeCompare(b.offerId))) {
      const offer = await this.store.lockOffer(g.offerId, r.businessId);
      if (!offer) throw ineligible('OFFER_NOT_FOUND');
      const terms = await this.liveTerms(offer);
      if (terms.offerVersionId !== g.offerVersionId) throw ineligible('OFFER_CHANGED');
      const counts = await this.store.usageCounts(offer.id, payer, r.checkoutId);
      this.checkCaps(terms, counts, payer);
      await this.db.exec(
        `INSERT INTO offer_usages(offer_version_id, checkout_id, user_id, guest_session_id, status, discount_minor, expires_at)
         VALUES ($1,$2,$3,$4,'RESERVED',$5,$6) ON CONFLICT (offer_version_id, checkout_id) DO NOTHING`,
        [g.offerVersionId, r.checkoutId, payer?.userId ?? null, payer?.userId ? null : (payer?.guestSessionId ?? null), g.discountMinor, r.expiresAt],
      );
    }
  }

  /**
   * A payer claims an in-store checkout carrying a reserved offer: the usage is attributed to the payer and the
   * per-customer limit is enforced (other live usages of the same user / guest session). Audience-limited offers never
   * reach this point in-store (rejected at quote without an identified payer).
   */
  override async bindPayer(b: { checkoutId: string; payer: PayerIdentity }): Promise<void> {
    const payer = identified(b.payer);
    if (!payer) return;
    const usages = await this.db.query(
      `SELECT u.id, u.offer_version_id, v.offer_id FROM offer_usages u JOIN offer_versions v ON v.id = u.offer_version_id
        WHERE u.checkout_id = $1 AND u.status = 'RESERVED' ORDER BY v.offer_id`,
      [b.checkoutId],
    );
    for (const u of usages) {
      await this.store.lockOffer(u.offer_id);
      const version = await this.db.one(`SELECT * FROM offer_versions WHERE id = $1`, [u.offer_version_id]);
      const { terms } = termsFromRow(version);
      const businessId = (await this.db.one<{ business_id: string }>(`SELECT business_id FROM offers WHERE id = $1`, [u.offer_id])).business_id;
      if (!(await this.store.audienceMet(terms.rules.audience, businessId, payer.userId))) {
        throw ineligible(payer.userId ? 'AUDIENCE_NOT_MET' : 'CUSTOMER_IDENTITY_REQUIRED');
      }
      const counts = await this.store.usageCounts(u.offer_id, payer, b.checkoutId);
      if (counts.mine >= terms.rules.perCustomerLimit) throw ineligible('PER_CUSTOMER_LIMIT_REACHED');
      await this.db.exec(`UPDATE offer_usages SET user_id = $2, guest_session_id = $3, updated_at = now() WHERE id = $1`, [
        u.id,
        payer.userId,
        payer.userId ? null : payer.guestSessionId,
      ]);
    }
  }

  // ------------------------------------------------------------------------------------------ internals

  /** The offer's live terms: PUBLISHED status, latest version published, valid document, inside its window. */
  private async liveTerms(offer: Row): Promise<OfferTerms> {
    if (offer.status === 'DRAFT') throw ineligible('OFFER_NOT_PUBLISHED');
    if (offer.status === 'PAUSED') throw ineligible('OFFER_PAUSED');
    if (offer.status !== 'PUBLISHED') throw ineligible('OFFER_ENDED');
    const row = await this.store.latestVersion(offer.id);
    if (!row || !row.published_at) throw ineligible('OFFER_NOT_PUBLISHED');
    const { terms, valid } = termsFromRow(row);
    if (!valid) throw ineligible('OFFER_TERMS_INVALID');
    const now = Date.now();
    if (now < terms.startsAt.getTime()) throw ineligible('OFFER_NOT_STARTED', 'offerId', { startsAt: terms.startsAt.toISOString() });
    if (now >= terms.endsAt.getTime()) throw ineligible('OFFER_EXPIRED', 'offerId', { endsAt: terms.endsAt.toISOString() });
    return terms;
  }

  private async checkAudience(terms: OfferTerms, businessId: string, payer: PayerIdentity | null, channel: string): Promise<void> {
    if (terms.rules.audience === 'ALL') return;
    // Contract rule offer-caps: identity-limited offers require an authenticated user (a guest session is not one).
    if (!payer?.userId) throw ineligible('CUSTOMER_IDENTITY_REQUIRED', 'offerId', { channel });
    if (!(await this.store.audienceMet(terms.rules.audience, businessId, payer.userId))) throw ineligible('AUDIENCE_NOT_MET');
  }

  private checkCaps(terms: OfferTerms, counts: { total: number; mine: number }, payer: PayerIdentity | null): void {
    if (counts.total >= terms.rules.maxRedemptions) throw ineligible('OFFER_CAP_REACHED');
    if (payer && counts.mine >= terms.rules.perCustomerLimit) throw ineligible('PER_CUSTOMER_LIMIT_REACHED');
  }
}

/** A payer with an identity to count against (user, else guest session), or null when unknown. */
function identified(payer: PayerIdentity | null | undefined): PayerIdentity | null {
  if (!payer) return null;
  if (payer.userId) return { userId: payer.userId, guestSessionId: null };
  if (payer.guestSessionId) return { userId: null, guestSessionId: payer.guestSessionId };
  return null;
}
