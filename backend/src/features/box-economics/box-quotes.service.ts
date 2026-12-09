import { Injectable } from '@nestjs/common';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { Actor, actorScope } from '../../core/security/actor';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { CampaignEconomicsService } from '../campaigns/campaign-economics.service';
import { CampaignsService } from '../campaigns/campaigns.service';
import {
  allocateBoxMerchandise,
  BOX_QUOTE_SCHEMA,
  BoxQuoteSnapshot,
  BoxQuoteSnapshotSchema,
  boxLinePricing,
  boxSelectionHash,
} from '../liwa-box/box-quote.contract';
import { isUuid } from '../memberships/access.service';
import { lineName, MoneySummary, PricedLineDto } from '../orders/sale-snapshot';
import { ProductsService, SellableVariant } from '../products/products.service';
import { BoxQuoteDto, BoxQuoteInput } from './box-economics.schemas';
import { basketPayoutMinor, otherCostsUpperBound, selectionIssues, splitSubsidy, subsidyFor } from './box-economics';

/** A box quote is a price/terms promise for this long (never longer than the purchase cutoff or the campaign end). */
export const BOX_QUOTE_TTL_SECONDS = 15 * 60;

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * quoteBox (BE-030, 08 §6, BR-036): validates one box selection against the version customers are served, prices it
 * and persists ONE `quotes` row whose snapshot is the BE-030 → BE-031 seam (`liwa-box/box-quote.contract.ts`).
 * A quote reserves nothing; prepareBoxOrder re-checks everything under locks.
 *
 * Reads (no writes to campaign tables):
 *  - `campaigns` row `FOR SHARE` (as BE-031 does): publish/pause/withdrawal take the row lock, so the quote never
 *    mixes two versions;
 *  - `CampaignsService.getPublic` — served version, effective status, eligibility and availability
 *    (min(remaining allocation, usable branch stock));
 *  - `CampaignEconomicsService.economicsInputs` — accepted payouts, reference prices, caps, cost policy;
 *  - documented read-only SQL for the volatile counters BE-029 does not export: `campaign_capacity` box counters and
 *    `campaign_funding` reserved/consumed amounts;
 *  - `ProductsService.getSellableVariants` for line names.
 *
 * Money: the goods price is the version's configured `priceMinor` (the AED 200 example is only configuration), the
 * delivery charge is the plan's `deliveryMinor`, no fee and no separate tax (TAX_POLICY NOT_CONFIGURED). The exact
 * cost of THIS basket (payouts + per-box cost bounds) beyond what the customer pays is the sponsor subsidy, split over
 * the commitments in id order; it must fit what is left of them (BR-035/BR-036). The buyer allocation of the fixed
 * price (refund basis) and the merchant payout snapshot are separate fields of each line (BR-037).
 */
@Injectable()
export class BoxQuotesService {
  constructor(
    private readonly db: Db,
    private readonly limiter: RateLimiter,
    private readonly campaigns: CampaignsService,
    private readonly economics: CampaignEconomicsService,
    private readonly products: ProductsService,
  ) {}

  async quote(actor: Actor, campaignId: string, input: BoxQuoteInput): Promise<BoxQuoteDto> {
    const scope = actorScope(actor);
    if (!scope) throw Errors.sessionRequired();
    this.limiter.consume('box-quote', scope, 60, 60);
    if (!isUuid(campaignId)) throw Errors.notFound('Campaign not found');
    const payer = { userId: actor.user?.id ?? null, guestSessionId: actor.user ? null : (actor.guestSession?.id ?? null) };
    const items = input.items.map((i) => ({ campaignProductId: i.campaignProductId.toLowerCase(), quantity: i.quantity }));

    return this.db.transaction(async () => {
      // 1. A published BOX campaign (share-locked) and the version it serves; anything else is invisible.
      const c = await this.db.maybeOne(`SELECT id, kind, region_id, published_version_id FROM campaigns WHERE id = $1 FOR SHARE`, [campaignId]);
      if (!c || c.kind !== 'BOX' || !c.published_version_id) throw Errors.notFound('Campaign not found');
      const pub = await this.campaigns.getPublic(c.id);
      const accepted = input.acceptedQuoteId ? await this.acceptedQuote(input.acceptedQuoteId, c.id, payer) : null;

      // 2. Purchasable now.
      if (pub.status !== 'PUBLISHED') throw Errors.unprocessable('CAMPAIGN_UNAVAILABLE', 'This campaign is not accepting box orders', [{ status: pub.status }]);
      const now = Date.now();
      if (Date.parse(pub.startsAt) > now) throw Errors.unprocessable('CAMPAIGN_UNAVAILABLE', 'This campaign has not started yet', [{ reason: 'NOT_STARTED' }]);
      const cutoff = pub.fulfillmentPlan?.cutoffAt ? Date.parse(pub.fulfillmentPlan.cutoffAt) : null;
      if (cutoff !== null && cutoff <= now) {
        throw Errors.unprocessable('CAMPAIGN_UNAVAILABLE', 'The purchase cutoff of this campaign has passed', [{ reason: 'PURCHASE_CUTOFF' }]);
      }

      // 3. Exactly the served version.
      if (input.campaignVersion !== pub.version) throw Errors.versionConflict(pub.version);
      const { inputs } = await this.economics.economicsInputs(c.published_version_id);
      if (inputs.version !== pub.version) throw new Error(`Campaign ${c.id} served version changed during a share-locked quote`);
      const { rules, fulfillmentPlan: plan, costPolicy, priceMinor } = inputs;
      if (!rules || !plan || !costPolicy || priceMinor === null || priceMinor < 1) {
        throw Errors.unprocessable('CAMPAIGN_UNAVAILABLE', 'This campaign is not accepting box orders');
      }

      // 4. The published fulfillment plan.
      if (input.fulfillmentMode !== plan.mode) {
        throw Errors.unprocessable('FULFILLMENT_UNAVAILABLE', 'This campaign is fulfilled only through its published plan', [
          { field: 'fulfillmentMode', availableModes: [plan.mode] },
        ]);
      }

      // 5. Box rules against the eligible pool (accepted, active, sellable): every broken rule at once.
      const eligible = new Map(pub.eligibleProducts.map((e) => [e.campaignProductId, e]));
      const catalog = inputs.products.filter((p) => eligible.has(p.campaignProductId));
      const issues = selectionIssues(catalog, rules, items);
      if (issues.length) {
        throw Errors.unprocessable(
          'BOX_SELECTION_INVALID',
          'This selection does not meet the box rules',
          issues.map((i) => ({ field: 'items', ...i })),
        );
      }

      // 6. Box capacity, 7. remaining allocation and stock (volatile; re-checked under locks at reservation).
      const capacity = await this.db.maybeOne<{ reserved_boxes: number; sold_boxes: number }>(
        `SELECT reserved_boxes, sold_boxes FROM campaign_capacity WHERE campaign_version_id = $1`,
        [inputs.campaignVersionId],
      );
      if (!capacity) throw Errors.unprocessable('CAMPAIGN_UNAVAILABLE', 'This campaign is not accepting box orders');
      if (capacity.reserved_boxes + capacity.sold_boxes >= rules.maxBoxes) throw Errors.conflict('CAMPAIGN_SOLD_OUT', 'All boxes of this campaign are reserved or sold');
      const short = items
        .filter((i) => eligible.get(i.campaignProductId)!.availableQuantity < i.quantity)
        .map((i) => ({ campaignProductId: i.campaignProductId, available: eligible.get(i.campaignProductId)!.availableQuantity }));
      if (short.length) throw Errors.conflict('STOCK_CHANGED', 'Some selected items are no longer available for this box', short);

      // 8. Exact cost of this basket and the sponsor subsidy it needs (BR-035 for the actual basket).
      const payoutTotalMinor = basketPayoutMinor(catalog, items);
      const deliveryMinor = plan.deliveryMinor;
      const feeMinor = 0;
      const subsidyMinor = subsidyFor({
        payoutTotalMinor,
        otherCostsMinor: otherCostsUpperBound(costPolicy),
        revenueMinor: priceMinor + deliveryMinor + feeMinor,
      });
      const funding = await this.db.query<{ id: string; committed_minor: number; reserved_minor: number; consumed_minor: number }>(
        `SELECT id, committed_minor, reserved_minor, consumed_minor FROM campaign_funding WHERE campaign_version_id = $1 ORDER BY id`,
        [inputs.campaignVersionId],
      );
      const commitments = splitSubsidy(
        subsidyMinor,
        funding.map((f) => ({ campaignFundingId: f.id, remainingMinor: Number(f.committed_minor) - Number(f.reserved_minor) - Number(f.consumed_minor) })),
      );
      if (!commitments) {
        throw Errors.conflict('FUNDING_EXHAUSTED', 'The sponsor funding for this selection is no longer available; choose other items or try again later');
      }

      // 9. Frozen lines: catalog names, buyer allocation of the fixed price, merchant payout snapshot.
      const contract = new Map(catalog.map((p) => [p.campaignProductId, p]));
      const chosen = items
        .map((i) => ({ ...contract.get(i.campaignProductId)!, quantity: i.quantity }))
        .sort((a, b) => cmp(a.businessId, b.businessId) || cmp(a.campaignProductId, b.campaignProductId));
      const variants = await this.variants(chosen);
      const allocation = allocateBoxMerchandise(priceMinor, chosen);
      const lines = chosen.map((p) => ({
        campaignProductId: p.campaignProductId,
        businessId: p.businessId,
        branchId: p.branchId,
        variantId: p.variantId,
        quantity: p.quantity,
        referencePriceMinor: p.referencePriceMinor,
        payoutPerUnitMinor: p.payoutPerUnitMinor,
        paidAllocationMinor: allocation.get(p.campaignProductId)!,
      }));
      const snapshot: BoxQuoteSnapshot = BoxQuoteSnapshotSchema.parse({
        schema: BOX_QUOTE_SCHEMA,
        campaignId: c.id,
        campaignVersionId: inputs.campaignVersionId,
        version: inputs.version,
        fulfillmentMode: plan.mode,
        lines,
        money: { merchandiseMinor: priceMinor, deliveryMinor, feeMinor, totalMinor: priceMinor + deliveryMinor + feeMinor },
        funding: { subsidyMinor, commitments },
        payoutTotalMinor,
        selectionHash: boxSelectionHash({ version: inputs.version, fulfillmentMode: plan.mode, items: lines }),
      });

      // 10. One quote row bound to the payer (user or guest session), as the seam documents.
      const end = cutoff ?? Date.parse(pub.endsAt);
      const expiresAt = new Date(Math.min(now + BOX_QUOTE_TTL_SECONDS * 1000, end));
      const row = await this.db.one<{ id: string }>(
        `INSERT INTO quotes(region_id, campaign_version_id, business_id, user_id, guest_session_id, subtotal_minor, discount_minor,
                            delivery_minor, fee_minor, tax_included_minor, total_minor, snapshot, expires_at)
         VALUES ($1,$2,NULL,$3,$4,$5,0,$6,$7,0,$8,$9,$10) RETURNING id`,
        [
          c.region_id,
          inputs.campaignVersionId,
          payer.userId,
          payer.guestSessionId,
          snapshot.money.merchandiseMinor,
          snapshot.money.deliveryMinor,
          snapshot.money.feeMinor,
          snapshot.money.totalMinor,
          JSON.stringify(snapshot),
          expiresAt,
        ],
      );

      const locale = actor.user?.locale ?? 'en';
      const priced: PricedLineDto[] = snapshot.lines.map((l) => {
        const v = variants.get(l.variantId)!;
        return {
          id: l.campaignProductId,
          businessId: l.businessId,
          variantId: l.variantId,
          name: lineName({ productNameEn: v.productNameEn, productNameAr: v.productNameAr, label: v.label }, locale),
          quantity: l.quantity,
          ...boxLinePricing(l),
          paidAllocationMinor: l.paidAllocationMinor,
          taxIncludedMinor: 0,
        };
      });
      const money: MoneySummary = {
        currency: 'AED',
        subtotalMinor: priced.reduce((s, l) => s + l.unitPriceMinor * l.quantity, 0),
        discountMinor: priced.reduce((s, l) => s + l.discountMinor, 0),
        deliveryMinor,
        feeMinor,
        taxIncludedMinor: 0,
        totalMinor: snapshot.money.totalMinor,
      };
      return {
        quoteId: row.id,
        campaignId: c.id,
        campaignVersion: inputs.version,
        lines: priced,
        money,
        selectedCount: items.reduce((s, i) => s + i.quantity, 0),
        requiredCount: rules.itemCount,
        valid: true,
        issues: accepted ? changesSince(accepted, snapshot) : [],
        expiresAt: expiresAt.toISOString(),
      };
    });
  }

  /** An earlier box quote of the same payer for this campaign (404 otherwise, never another payer's quote). */
  private async acceptedQuote(quoteId: string, campaignId: string, payer: { userId: string | null; guestSessionId: string | null }): Promise<BoxQuoteSnapshot> {
    const row = await this.db.maybeOne<Row>(
      `SELECT snapshot FROM quotes WHERE id = $1 AND campaign_version_id IS NOT NULL AND (user_id = $2::uuid OR guest_session_id = $3::uuid)`,
      [quoteId, payer.userId, payer.guestSessionId],
    );
    const parsed = row ? BoxQuoteSnapshotSchema.safeParse(row.snapshot) : null;
    if (!parsed?.success || parsed.data.campaignId !== campaignId) throw Errors.notFound('Quote not found');
    return parsed.data;
  }

  /** Catalog identity of every chosen variant; a variant that stopped being sellable makes the selection invalid. */
  private async variants(chosen: Array<{ campaignProductId: string; businessId: string; variantId: string }>): Promise<Map<string, SellableVariant>> {
    const out = new Map<string, SellableVariant>();
    for (const businessId of [...new Set(chosen.map((p) => p.businessId))]) {
      const ids = chosen.filter((p) => p.businessId === businessId).map((p) => p.variantId);
      for (const v of await this.products.getSellableVariants(businessId, ids)) out.set(v.variantId, v);
    }
    const unavailable = chosen.filter((p) => {
      const v = out.get(p.variantId);
      return !v || !v.active || v.productStatus !== 'ACTIVE';
    });
    if (unavailable.length) {
      throw Errors.unprocessable(
        'BOX_SELECTION_INVALID',
        'Some selected items are not available in this box',
        unavailable.map((p) => ({ field: 'items', campaignProductId: p.campaignProductId, code: 'NOT_SELLABLE' })),
      );
    }
    return out;
  }
}

/** What changed since an accepted quote (shown to the customer before they accept the new one). */
function changesSince(accepted: BoxQuoteSnapshot, current: BoxQuoteSnapshot): string[] {
  const out: string[] = [];
  if (accepted.version !== current.version) {
    out.push(`TERMS_CHANGED: the campaign terms changed from version ${accepted.version} to ${current.version} since the accepted quote`);
  }
  if (accepted.money.totalMinor !== current.money.totalMinor) {
    out.push(`PRICE_CHANGED: the box total changed from ${accepted.money.totalMinor} to ${current.money.totalMinor} fils since the accepted quote`);
  }
  if (accepted.selectionHash !== current.selectionHash) out.push('SELECTION_CHANGED: this selection differs from the accepted quote');
  return out;
}
