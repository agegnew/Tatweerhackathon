import { TestClient } from '../client';
import type { TestApp } from '../harness';
import {
  accept,
  acceptAll,
  adminBase,
  assignOperator,
  CampaignMerchant,
  CampaignWorld,
  campaignInput,
  commitFunding,
  createCampaign,
  createCampaignWorld,
  invite,
  participationId,
  publish,
} from './campaigns';
import { BoxProduct, BoxWorld, QuoteItem } from './liwa-box';

/**
 * BE-030 helpers. Unlike the BE-029/BE-031 factories, nothing is simulated: campaigns are validated through the real
 * `validateCampaignEconomics` endpoint and box quotes come from the real `quoteBox` endpoint.
 *
 *   const w = await economicsWorld(t, { campaign: { priceMinor: 18750 } });
 *   const res = await quoteBox(buyer, w, threeShopSelection(w));        // POST /v1/campaigns/{id}/quote
 *   const prepared = await buyer.post(`/v1/campaigns/${w.campaignId}/orders`, orderBodyFor(w, res.body.data), { idempotencyKey: true });
 */

export const validatePath = (w: CampaignWorld, campaignId: string) => `${adminBase(w)}/${campaignId}/validate`;

export function validateCampaign(w: CampaignWorld, campaignId: string, client: TestClient = w.admin) {
  return client.post(validatePath(w, campaignId), {});
}

/** Per-merchant acceptance terms: payout per variant (in the merchant's variant order) and caps. */
export interface MerchantTerms {
  payouts?: number[];
  allocatedQuantity?: number;
  maxPerBox?: number;
}

export function acceptanceProducts(m: CampaignMerchant, terms: MerchantTerms = {}) {
  return m.variants.map((v, i) => ({
    variantId: v.variantId,
    branchId: m.branchId,
    allocatedQuantity: terms.allocatedQuantity ?? 10,
    payoutPerUnitMinor: terms.payouts?.[i] ?? 1500,
    maxPerBox: terms.maxPerBox ?? 2,
  }));
}

/** create → invite → accept (custom terms per merchant) → operator → optional funding. Not validated, not published. */
export async function proposedCampaign(
  w: CampaignWorld,
  opts: { campaign?: Record<string, unknown>; terms?: MerchantTerms[]; fundingMinor?: number | null } = {},
) {
  const c = await createCampaign(w, campaignInput(opts.campaign ?? {}));
  await invite(w, c.id);
  if (opts.terms) {
    for (const [i, m] of w.merchants.entries()) {
      const res = await accept(m, await participationId(w.t, c.id, m.businessId), { products: acceptanceProducts(m, opts.terms[i]) });
      if (res.status !== 201) throw new Error(`accept failed: ${res.status} ${JSON.stringify(res.body)}`);
    }
  } else {
    await acceptAll(w, c.id);
  }
  const op = await assignOperator(w, c.id);
  if (op.status !== 201) throw new Error(`assignOperator failed: ${op.status} ${JSON.stringify(op.body)}`);
  if (opts.fundingMinor !== null) {
    const f = await commitFunding(w, c.id, opts.fundingMinor ?? 50_000);
    if (f.status !== 201) throw new Error(`commitFunding failed: ${f.status} ${JSON.stringify(f.body)}`);
  }
  return c;
}

/**
 * A BOX campaign validated by the real BE-030 endpoint and published (version 1), shaped like the BE-031 BoxWorld so
 * its helpers (productsOf, threeShopSelection, payBox, boxCounters) apply.
 */
export async function economicsWorld(
  t: TestApp,
  opts: { merchants?: number; campaign?: Record<string, unknown>; terms?: MerchantTerms[]; fundingMinor?: number | null } = {},
): Promise<BoxWorld> {
  const w = await createCampaignWorld(t, { merchants: opts.merchants ?? 3 });
  await t.db.exec(`UPDATE region_memberships SET permissions = $3 WHERE region_id = $1 AND user_id = $2`, [
    w.regionId,
    w.operatorId,
    ['region.fulfillment.read', 'region.fulfillment.operate'],
  ]);
  const c = await proposedCampaign(w, opts);
  const proof = await validateCampaign(w, c.id);
  if (proof.status !== 200 || proof.body.data.valid !== true) throw new Error(`validate failed: ${proof.status} ${JSON.stringify(proof.body)}`);
  const res = await publish(w, c.id, 1);
  if (res.status !== 201) throw new Error(`publish failed: ${res.status} ${JSON.stringify(res.body)}`);
  const v = await t.db.one(`SELECT v.* FROM campaign_versions v JOIN campaigns c ON c.published_version_id = v.id WHERE c.id = $1`, [c.id]);
  const products = await t.db.query(
    `SELECT cp.id, cp.business_id, cp.branch_id, cp.variant_id, cp.reference_price_minor, cp.payout_per_unit_minor
       FROM campaign_products cp JOIN campaign_participations p ON p.id = cp.participation_id
      WHERE p.campaign_version_id = $1 ORDER BY cp.reference_price_minor, cp.id`,
    [v.id],
  );
  const order = new Map(w.merchants.map((m, i) => [m.businessId, i]));
  const fundingIds = (await t.db.query<{ id: string }>(`SELECT id FROM campaign_funding WHERE campaign_version_id = $1 ORDER BY id`, [v.id])).map((r) => r.id);
  return {
    ...w,
    campaignId: c.id,
    versionId: v.id,
    version: v.version,
    priceMinor: Number(v.price_minor),
    deliveryMinor: Number(v.fulfillment_plan.deliveryMinor ?? 0),
    fulfillmentMode: v.fulfillment_plan.mode,
    products: products
      .map(
        (p): BoxProduct => ({
          campaignProductId: p.id,
          businessId: p.business_id,
          branchId: p.branch_id,
          variantId: p.variant_id,
          referencePriceMinor: Number(p.reference_price_minor),
          payoutPerUnitMinor: Number(p.payout_per_unit_minor),
        }),
      )
      .sort((a, b) => order.get(a.businessId)! - order.get(b.businessId)! || a.referencePriceMinor - b.referencePriceMinor),
    fundingIds,
    operator: await t.client().actAs(w.operatorId),
  };
}

export function quoteBody(w: BoxWorld, picks: QuoteItem[], over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    campaignVersion: w.version,
    items: picks.map((p) => ({ campaignProductId: p.product.campaignProductId, quantity: p.quantity })),
    fulfillmentMode: w.fulfillmentMode,
    ...over,
  };
}

/** quoteBox. Returns the raw response. */
export function quoteBox(client: TestClient, w: BoxWorld, picks: QuoteItem[], over: Record<string, unknown> = {}) {
  return client.post(`/v1/campaigns/${w.campaignId}/quote`, quoteBody(w, picks, over));
}

/** prepareBoxOrder body that accepts a BoxQuote returned by quoteBox. */
export function orderBodyFor(w: BoxWorld, quote: { quoteId: string; campaignVersion: number; lines: Array<{ id: string; quantity: number }> }, over: Record<string, unknown> = {}) {
  return {
    campaignVersion: quote.campaignVersion,
    items: quote.lines.map((l) => ({ campaignProductId: l.id, quantity: l.quantity })),
    fulfillmentMode: w.fulfillmentMode,
    acceptedQuoteId: quote.quoteId,
    ...over,
  };
}

/** The stored quote row of a quote id. */
export async function quoteRow(t: TestApp, quoteId: string) {
  return t.db.one(`SELECT * FROM quotes WHERE id = $1`, [quoteId]);
}
