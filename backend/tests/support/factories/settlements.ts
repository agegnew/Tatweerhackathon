import { TestClient } from '../client';
import type { TestApp } from '../harness';
import {
  accept,
  assignOperator,
  campaignInput,
  commitFunding,
  createCampaign,
  createCampaignWorld,
  invite,
  participationId,
  publish,
  simulateEconomicsValidation,
} from './campaigns';
import { acceptedBoxQuote, BoxWorld, payBox, prepareBox, QuoteItem, threeShopSelection } from './liwa-box';
import { deliverRefundOutcome, requestRefund } from './refunds';

/**
 * Settlement helpers (BE-032) over the real BE-029 / BE-031 / BE-020 APIs:
 *
 *   const b = await settlementBoxWorld(t, { payouts: [[1500, 2300], [900, 1100], [2750, 3000]] });
 *   const box = await paidSettledBox(t, b, buyer);           // pay + drain: one statement per child
 *   await completeBox(t, b, box);                             // merchants hand over, the hub operator completes
 *   await refundAndSettle(t, b, 0, childId, [{ orderLineId, quantity: 1, amountMinor }]);
 *   await releaseSettlement(b.admin, b.regionId, settlementId);
 */

/**
 * A published BOX campaign like `boxWorld`, but each merchant accepts its own payout per variant (`payouts[i][j]` =
 * merchant i, variant j), so per-item agreements differ between products and merchants.
 */
export async function settlementBoxWorld(
  t: TestApp,
  opts: { merchants?: number; payouts?: number[][]; campaign?: Record<string, unknown> } = {},
): Promise<BoxWorld> {
  const w = await createCampaignWorld(t, { merchants: opts.merchants ?? 3 });
  await t.db.exec(`UPDATE region_memberships SET permissions = $3 WHERE region_id = $1 AND user_id = $2`, [
    w.regionId,
    w.operatorId,
    ['region.fulfillment.read', 'region.fulfillment.operate'],
  ]);
  const c = await createCampaign(w, campaignInput(opts.campaign ?? {}));
  await invite(w, c.id);
  for (const [i, m] of w.merchants.entries()) {
    const products = m.variants.map((v, j) => ({
      variantId: v.variantId,
      branchId: m.branchId,
      allocatedQuantity: 20,
      payoutPerUnitMinor: opts.payouts?.[i]?.[j] ?? 1500,
      maxPerBox: 2,
    }));
    const res = await accept(m, await participationId(t, c.id, m.businessId), { products });
    if (res.status !== 201) throw new Error(`accept failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  await assignOperator(w, c.id);
  await commitFunding(w, c.id);
  await simulateEconomicsValidation(t, c.id);
  const published = await publish(w, c.id, 1);
  if (published.status !== 201) throw new Error(`publish failed: ${published.status} ${JSON.stringify(published.body)}`);
  const v = await t.db.one(`SELECT v.* FROM campaign_versions v JOIN campaigns c ON c.published_version_id = v.id WHERE c.id = $1`, [c.id]);
  const rows = await t.db.query(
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
    products: rows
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

export interface SettledBox {
  groupId: string;
  checkoutId: string;
  /** Child orders by business id. */
  childOf: (businessId: string) => { id: string; business_id: string; total_minor: number };
  children: Array<{ id: string; business_id: string; total_minor: number }>;
  quoteLines: Array<{ businessId: string; payoutPerUnitMinor: number; quantity: number; paidAllocationMinor: number }>;
}

/** Prepares and pays a box, then drains the outbox (the settlement consumer runs). */
export async function paidSettledBox(
  t: TestApp,
  b: BoxWorld,
  buyer: TestClient,
  items: QuoteItem[] = threeShopSelection(b),
  quote: Parameters<typeof acceptedBoxQuote>[3] = {},
): Promise<SettledBox> {
  const q = await acceptedBoxQuote(b, buyer, items, quote);
  const res = await prepareBox(buyer, b, q);
  if (res.status !== 201) throw new Error(`prepareBoxOrder failed: ${res.status} ${JSON.stringify(res.body)}`);
  const checkout = res.body.data.checkout as { id: string; version: number };
  const paid = await payBox(t, buyer, checkout);
  if (!paid.group) throw new Error('no order group created');
  await t.drainOutbox();
  const children = await t.db.query<{ id: string; business_id: string; total_minor: number }>(
    `SELECT id, business_id, total_minor FROM orders WHERE order_group_id = $1 ORDER BY business_id`,
    [paid.group.id],
  );
  return {
    groupId: paid.group.id,
    checkoutId: checkout.id,
    children,
    childOf: (businessId) => children.find((c) => c.business_id === businessId)!,
    quoteLines: q.snapshot.lines.map((l) => ({ businessId: l.businessId, payoutPerUnitMinor: l.payoutPerUnitMinor, quantity: l.quantity, paidAllocationMinor: l.paidAllocationMinor })),
  };
}

/** Hub completion: every listed merchant hands its child over (READY), then the operator completes the box. */
export async function completeBox(t: TestApp, b: BoxWorld, box: SettledBox, merchantIndexes = b.merchants.map((_, i) => i)) {
  for (const i of merchantIndexes) {
    const m = b.merchants[i];
    const child = box.childOf(m.businessId);
    const current = await m.client.get(`/v1/orders/${child.id}`);
    const res = await m.client.post(`/v1/businesses/${m.businessId}/orders/${child.id}/fulfillment`, { toStatus: 'READY' }, {
      idempotencyKey: true,
      ifMatch: current.body.data.version,
    });
    if (res.status !== 201) throw new Error(`merchant READY failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  const fulfillment = await t.db.one<{ status: string }>(`SELECT status FROM fulfillments WHERE order_group_id = $1`, [box.groupId]);
  const base = `/v1/admin/regions/${b.regionId}/order-groups/${box.groupId}/fulfillment`;
  if (fulfillment.status === 'PENDING' || fulfillment.status === 'PREPARING') {
    const ready = await b.operator.post(base, { toStatus: 'READY' }, { idempotencyKey: true });
    if (ready.status !== 201) throw new Error(`group READY failed: ${ready.status} ${JSON.stringify(ready.body)}`);
  }
  const done = await b.operator.post(base, { toStatus: 'COMPLETED', evidence: 'Collected at the hub (synthetic)' }, { idempotencyKey: true });
  if (done.status !== 201) throw new Error(`group COMPLETED failed: ${done.status} ${JSON.stringify(done.body)}`);
  await t.drainOutbox();
}

export interface RefundLineInput {
  orderLineId: string;
  quantity?: number;
  amountMinor: number;
}

/** Merchant `i` requests a provider refund of its child order (202). */
export function requestChildRefund(b: BoxWorld, i: number, orderId: string, lines: RefundLineInput[]) {
  const m = b.merchants[i];
  return requestRefund(m.client, m.businessId, orderId, {
    lines: lines.map((l) => ({ kind: 'MERCHANDISE' as const, ...l })),
    reason: 'Box item refund (synthetic)',
    restockPolicy: 'NONE',
  });
}

/** Requests, settles (signed provider webhook) and drains a child refund. Returns the refund id. */
export async function refundAndSettle(t: TestApp, b: BoxWorld, i: number, orderId: string, lines: RefundLineInput[]): Promise<string> {
  const res = await requestChildRefund(b, i, orderId, lines);
  if (res.status !== 202) throw new Error(`requestRefund failed: ${res.status} ${JSON.stringify(res.body)}`);
  await settleRefund(t, res.body.data.id);
  return res.body.data.id;
}

export async function settleRefund(t: TestApp, refundId: string) {
  const hook = await deliverRefundOutcome(t, refundId, 'SUCCEEDED');
  if (hook.status !== 200) throw new Error(`refund webhook failed: ${hook.status} ${JSON.stringify(hook.body)}`);
  await t.drainOutbox();
}

export const merchantSettlementsPath = (businessId: string) => `/v1/businesses/${businessId}/settlements`;
export const regionSettlementsPath = (regionId: string) => `/v1/admin/regions/${regionId}/settlements`;
export const releasePath = (regionId: string, settlementId: string) => `/v1/admin/regions/${regionId}/settlements/${settlementId}/simulate-release`;

export function releaseSettlement(client: TestClient, regionId: string, settlementId: string, opts: { idempotencyKey?: string } = {}) {
  return client.post(releasePath(regionId, settlementId), undefined, { idempotencyKey: opts.idempotencyKey ?? true });
}

/** The allocation row of a child order (null when no statement exists). */
export function allocationOf(t: TestApp, orderId: string) {
  return t.db.maybeOne(`SELECT * FROM settlement_allocations WHERE order_id = $1`, [orderId]);
}

/** Appended adjustments of a child's allocation, oldest first. */
export function adjustmentsOf(t: TestApp, orderId: string) {
  return t.db.query<{ id: string; refund_id: string | null; delta_minor: number; reason: string; source_key: string }>(
    `SELECT a.* FROM settlement_adjustments a JOIN settlement_allocations sa ON sa.id = a.settlement_allocation_id
      WHERE sa.order_id = $1 ORDER BY a.created_at, a.id`,
    [orderId],
  );
}

/** The merchant's view of one settlement through the API. */
export async function settlementViewOf(client: TestClient, businessId: string, orderId: string) {
  const res = await client.get(`${merchantSettlementsPath(businessId)}?limit=100`);
  if (res.status !== 200) throw new Error(`listMerchantSettlements failed: ${res.status} ${JSON.stringify(res.body)}`);
  return (res.body.data as Array<Record<string, unknown>>).find((s) => s.orderId === orderId);
}

/**
 * Order lines of a child (refund input), with the paid buyer allocation and the frozen payout, ordered by payout (lines
 * of one order share their creation time).
 */
export function childLines(t: TestApp, orderId: string) {
  return t.db.query<{ id: string; quantity: number; paid_minor: number; merchant_payout_minor: number }>(
    `SELECT id, quantity, paid_minor, merchant_payout_minor FROM order_lines WHERE order_id = $1 ORDER BY merchant_payout_minor, id`,
    [orderId],
  );
}
