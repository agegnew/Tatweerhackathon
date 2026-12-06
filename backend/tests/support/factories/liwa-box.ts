import { GUEST_COOKIE, SessionService } from '../../../src/core/security/session.service';
import {
  allocateBoxMerchandise,
  BOX_QUOTE_SCHEMA,
  BoxFulfillmentMode,
  BoxQuoteSnapshot,
  boxSelectionHash,
} from '../../../src/features/liwa-box/box-quote.contract';
import { TestClient } from '../client';
import type { TestApp } from '../harness';
import { CampaignWorld, campaignInput, createCampaignWorld, publishedCampaign } from './campaigns';
import { deliverProviderOutcome, startProviderPayment } from './sale';

/**
 * Liwa Box helpers (BE-031). Campaigns are created and published through the REAL BE-029 API; the accepted quote that
 * BE-030 (`quoteBox`) would persist is simulated by inserting a `quotes` row with a BoxQuoteSnapshot built from the
 * campaign's own data, exactly as the seam in `box-quote.contract.ts` documents:
 *
 *   const b = await boxWorld(t, { merchants: 3 });
 *   const buyer = await newCustomer(t);
 *   const quote = await acceptedBoxQuote(b, buyer, [{ product: b.products[0], quantity: 2 }, ...]);
 *   const res = await prepareBox(buyer, b, quote);                 // POST /v1/campaigns/{id}/orders
 *   const paid = await payBox(t, buyer, res.body.data.checkout);    // simulator payment + signed webhook
 */

export interface BoxProduct {
  campaignProductId: string;
  businessId: string;
  branchId: string;
  variantId: string;
  referencePriceMinor: number;
  payoutPerUnitMinor: number;
}

export interface BoxWorld extends CampaignWorld {
  campaignId: string;
  versionId: string;
  version: number;
  priceMinor: number;
  deliveryMinor: number;
  fulfillmentMode: BoxFulfillmentMode;
  /** Campaign products of the published version, ordered by merchant then variant price. */
  products: BoxProduct[];
  fundingIds: string[];
  /** The assigned hub operator (SUPPORT member granted region.fulfillment.read/operate + campaign assignment). */
  operator: TestClient;
}

export interface QuoteItem {
  product: BoxProduct;
  quantity: number;
}

/** A published BOX campaign with an assigned operator holding the region fulfillment permissions. */
export async function boxWorld(
  t: TestApp,
  opts: { merchants?: number; campaign?: Record<string, unknown>; operatorRegionPermissions?: string[] } = {},
): Promise<BoxWorld> {
  const w = await createCampaignWorld(t, { merchants: opts.merchants ?? 3 });
  await t.db.exec(`UPDATE region_memberships SET permissions = $3 WHERE region_id = $1 AND user_id = $2`, [
    w.regionId,
    w.operatorId,
    opts.operatorRegionPermissions ?? ['region.fulfillment.read', 'region.fulfillment.operate'],
  ]);
  const input = campaignInput(opts.campaign ?? {});
  const c = await publishedCampaign(w, input);
  const v = await t.db.one(
    `SELECT v.* FROM campaign_versions v JOIN campaigns c ON c.published_version_id = v.id WHERE c.id = $1`,
    [c.id],
  );
  const products = await t.db.query(
    `SELECT cp.id, cp.business_id, cp.branch_id, cp.variant_id, cp.reference_price_minor, cp.payout_per_unit_minor
       FROM campaign_products cp JOIN campaign_participations p ON p.id = cp.participation_id
      WHERE p.campaign_version_id = $1 ORDER BY cp.reference_price_minor, cp.id`,
    [v.id],
  );
  const order = new Map(w.merchants.map((m, i) => [m.businessId, i]));
  const fundingIds = (await t.db.query<{ id: string }>(`SELECT id FROM campaign_funding WHERE campaign_version_id = $1 ORDER BY id`, [v.id])).map(
    (r) => r.id,
  );
  return {
    ...w,
    campaignId: c.id,
    versionId: v.id,
    version: v.version,
    priceMinor: Number(v.price_minor),
    deliveryMinor: Number(v.fulfillment_plan.deliveryMinor ?? 0),
    fulfillmentMode: v.fulfillment_plan.mode,
    products: products
      .map((p) => ({
        campaignProductId: p.id as string,
        businessId: p.business_id as string,
        branchId: p.branch_id as string,
        variantId: p.variant_id as string,
        referencePriceMinor: Number(p.reference_price_minor),
        payoutPerUnitMinor: Number(p.payout_per_unit_minor),
      }))
      .sort((a, b) => order.get(a.businessId)! - order.get(b.businessId)! || a.referencePriceMinor - b.referencePriceMinor),
    fundingIds,
    operator: await t.client().actAs(w.operatorId),
  };
}

/** The products of merchant `i` (in world order). */
export function productsOf(b: BoxWorld, i: number): BoxProduct[] {
  return b.products.filter((p) => p.businessId === b.merchants[i].businessId);
}

/** A valid 4-item, 3-shop selection of the default campaign: merchant 0 ×2 (two SKUs), merchants 1 and 2 ×1. */
export function threeShopSelection(b: BoxWorld): QuoteItem[] {
  return [
    { product: productsOf(b, 0)[0], quantity: 1 },
    { product: productsOf(b, 0)[1], quantity: 1 },
    { product: productsOf(b, 1)[0], quantity: 1 },
    { product: productsOf(b, 2)[0], quantity: 1 },
  ];
}

/** What BE-030 would freeze for this selection: allocations by largest remainder, payout snapshot, selection hash. */
export function boxQuoteSnapshot(
  b: BoxWorld,
  items: QuoteItem[],
  opts: { fulfillmentMode?: BoxFulfillmentMode; subsidy?: Array<{ campaignFundingId: string; amountMinor: number }>; feeMinor?: number; version?: number } = {},
): BoxQuoteSnapshot {
  const mode = opts.fulfillmentMode ?? b.fulfillmentMode;
  const alloc = allocateBoxMerchandise(
    b.priceMinor,
    items.map((i) => ({ campaignProductId: i.product.campaignProductId, referencePriceMinor: i.product.referencePriceMinor, quantity: i.quantity })),
  );
  const lines = items.map((i) => ({
    campaignProductId: i.product.campaignProductId,
    businessId: i.product.businessId,
    branchId: i.product.branchId,
    variantId: i.product.variantId,
    quantity: i.quantity,
    referencePriceMinor: i.product.referencePriceMinor,
    payoutPerUnitMinor: i.product.payoutPerUnitMinor,
    paidAllocationMinor: alloc.get(i.product.campaignProductId)!,
  }));
  const commitments = opts.subsidy ?? [];
  const fee = opts.feeMinor ?? 0;
  const version = opts.version ?? b.version;
  return {
    schema: BOX_QUOTE_SCHEMA,
    campaignId: b.campaignId,
    campaignVersionId: b.versionId,
    version,
    fulfillmentMode: mode,
    lines,
    money: { merchandiseMinor: b.priceMinor, deliveryMinor: b.deliveryMinor, feeMinor: fee, totalMinor: b.priceMinor + b.deliveryMinor + fee },
    funding: { subsidyMinor: commitments.reduce((s, c) => s + c.amountMinor, 0), commitments },
    payoutTotalMinor: lines.reduce((s, l) => s + l.payoutPerUnitMinor * l.quantity, 0),
    selectionHash: boxSelectionHash({ version, fulfillmentMode: mode, items: lines }),
  };
}

/** Payer binding of a client: its user id, or its guest session id. */
export async function payerOf(t: TestApp, client: TestClient): Promise<{ userId: string | null; guestSessionId: string | null }> {
  if (client.userId) return { userId: client.userId, guestSessionId: null };
  const token = client.cookies.get(GUEST_COOKIE);
  const guest = token ? await t.app.get(SessionService).resolveGuestSession(token) : null;
  if (!guest) throw new Error('client has no guest session');
  return { userId: null, guestSessionId: guest.id };
}

/** Simulates BE-030 persisting an accepted quote (one `quotes` row, bound to the payer). Returns the quote id. */
export async function insertBoxQuote(
  t: TestApp,
  payer: TestClient,
  snapshot: BoxQuoteSnapshot,
  opts: { expiresAt?: Date; regionId?: string } = {},
): Promise<string> {
  const who = await payerOf(t, payer);
  const region = opts.regionId ?? (await t.db.one<{ region_id: string }>(`SELECT region_id FROM campaigns WHERE id = $1`, [snapshot.campaignId])).region_id;
  const row = await t.db.one<{ id: string }>(
    `INSERT INTO quotes(region_id, campaign_version_id, user_id, guest_session_id, subtotal_minor, discount_minor, delivery_minor, fee_minor,
                        tax_included_minor, total_minor, snapshot, expires_at)
     VALUES ($1,$2,$3,$4,$5,0,$6,$7,0,$8,$9,$10) RETURNING id`,
    [
      region,
      snapshot.campaignVersionId,
      who.userId,
      who.guestSessionId,
      snapshot.money.merchandiseMinor,
      snapshot.money.deliveryMinor,
      snapshot.money.feeMinor,
      snapshot.money.totalMinor,
      JSON.stringify(snapshot),
      opts.expiresAt ?? new Date(Date.now() + 15 * 60_000),
    ],
  );
  return row.id;
}

export interface AcceptedQuote {
  quoteId: string;
  snapshot: BoxQuoteSnapshot;
}

export async function acceptedBoxQuote(
  b: BoxWorld,
  payer: TestClient,
  items: QuoteItem[] = threeShopSelection(b),
  opts: Parameters<typeof boxQuoteSnapshot>[2] & { expiresAt?: Date } = {},
): Promise<AcceptedQuote> {
  const snapshot = boxQuoteSnapshot(b, items, opts);
  return { quoteId: await insertBoxQuote(b.t, payer, snapshot, { expiresAt: opts.expiresAt }), snapshot };
}

/** BoxSelection request body for an accepted quote (override any field). */
export function boxOrderBody(q: AcceptedQuote, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    campaignVersion: q.snapshot.version,
    items: q.snapshot.lines.map((l) => ({ campaignProductId: l.campaignProductId, quantity: l.quantity })),
    fulfillmentMode: q.snapshot.fulfillmentMode,
    acceptedQuoteId: q.quoteId,
    ...over,
  };
}

/** prepareBoxOrder. Returns the raw response. */
export function prepareBox(payer: TestClient, b: BoxWorld, q: AcceptedQuote, over: Record<string, unknown> = {}, opts: { idempotencyKey?: string } = {}) {
  return payer.post(`/v1/campaigns/${b.campaignId}/orders`, boxOrderBody(q, over), { idempotencyKey: opts.idempotencyKey ?? true });
}

/** Provider payment of a prepared box through the simulator and a signed webhook. Returns the order group row. */
export async function payBox(t: TestApp, payer: TestClient, checkout: { id: string; version: number }) {
  const started = await startProviderPayment(payer, checkout.id, checkout.version);
  if (started.status !== 201) throw new Error(`createPaymentAttempt failed: ${started.status} ${JSON.stringify(started.body)}`);
  const hook = await deliverProviderOutcome(t, started.body.data.id, 'SUCCEEDED');
  if (hook.status !== 200) throw new Error(`payment webhook failed: ${hook.status} ${JSON.stringify(hook.body)}`);
  const group = await t.db.maybeOne(`SELECT * FROM order_groups WHERE checkout_id = $1`, [checkout.id]);
  return { attemptId: started.body.data.id as string, group };
}

/** Box counters of the campaign version (capacity, per product, funding). */
export async function boxCounters(t: TestApp, b: BoxWorld) {
  const cap = await t.db.one<{ reserved_boxes: number; sold_boxes: number }>(
    `SELECT reserved_boxes, sold_boxes FROM campaign_capacity WHERE campaign_version_id = $1`,
    [b.versionId],
  );
  const products = await t.db.query<{ id: string; reserved_quantity: number; sold_quantity: number; allocated_quantity: number }>(
    `SELECT cp.id, cp.reserved_quantity, cp.sold_quantity, cp.allocated_quantity FROM campaign_products cp
       JOIN campaign_participations p ON p.id = cp.participation_id WHERE p.campaign_version_id = $1 ORDER BY cp.id`,
    [b.versionId],
  );
  const funding = await t.db.query<{ id: string; reserved_minor: number; consumed_minor: number; committed_minor: number }>(
    `SELECT id, reserved_minor, consumed_minor, committed_minor FROM campaign_funding WHERE campaign_version_id = $1 ORDER BY id`,
    [b.versionId],
  );
  const byProduct = new Map(products.map((p) => [p.id, p]));
  return {
    reservedBoxes: cap.reserved_boxes,
    soldBoxes: cap.sold_boxes,
    product: (id: string) => byProduct.get(id)!,
    reservedUnits: products.reduce((s, p) => s + p.reserved_quantity, 0),
    soldUnits: products.reduce((s, p) => s + p.sold_quantity, 0),
    fundingReserved: funding.reduce((s, f) => s + Number(f.reserved_minor), 0),
    fundingConsumed: funding.reduce((s, f) => s + Number(f.consumed_minor), 0),
  };
}

/** HELD inventory units of a checkout. */
export async function heldUnits(t: TestApp, checkoutId: string): Promise<number> {
  return (
    await t.db.one<{ n: number }>(`SELECT COALESCE(sum(quantity), 0)::int AS n FROM inventory_reservations WHERE checkout_id = $1 AND status = 'HELD'`, [
      checkoutId,
    ])
  ).n;
}
