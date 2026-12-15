import { buildReconciliationReport } from '../../src/core/ops/reconciliation-report';
import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { CHECKOUT_EXPIRY_JOB } from '../../src/features/airpay/checkouts.service';
import { allocateBoxMerchandise, boxLinePricing, boxSelectionHash } from '../../src/features/liwa-box/box-quote.contract';
import { LiwaBoxPrivacyContributor } from '../../src/features/liwa-box/liwa-box.privacy';
import { SaleFinalizationService } from '../../src/features/payments/sale-finalization.service';
import { PrivacyRequestsService } from '../../src/features/users/privacy/privacy-requests.service';
import { TestClient } from '../support/client';
import { contractProblems } from '../support/contract';
import { campaignInput } from '../support/factories/campaigns';
import { addRegionMember, createRegion, createUser } from '../support/factories/identity';
import {
  acceptedBoxQuote,
  BoxWorld,
  boxCounters,
  boxWorld,
  heldUnits,
  payBox,
  prepareBox,
  productsOf,
  threeShopSelection,
} from '../support/factories/liwa-box';
import { createPassportProgram } from '../support/factories/orders-fixtures';
import { deliverRefundOutcome, orderLinesOf, refundRow, requestRefund } from '../support/factories/refunds';
import { ageCheckout, deliverProviderOutcome, eventsOf, newCustomer, newGuest, startProviderPayment } from '../support/factories/sale';
import { createTestApp, TestApp } from '../support/harness';

const ADDRESS = 'Villa 7, Hamim Road, Liwa Oasis (synthetic)';
const PHONE = '+971501112233';

/**
 * BE-031 Liwa Box checkout and merchant child orders against real PostgreSQL. BE-029 campaigns are created through the
 * real API; the BE-030 accepted quote is simulated by inserting the documented `quotes` row (factories/liwa-box.ts).
 * Covers T-039 (atomic caps under races: allocation, capacity, sponsor budget) and T-040 (exact allocations).
 */
describe('BE-031 Liwa Box checkout and merchant child orders', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.app.get(RateLimiter).reset());

  async function count(sql: string, params: unknown[] = []) {
    return (await t.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM (${sql}) x`, params)).n;
  }

  async function preparedBox(b: BoxWorld, buyer: TestClient, over: Record<string, unknown> = {}, items = threeShopSelection(b)) {
    const q = await acceptedBoxQuote(b, buyer, items);
    const res = await prepareBox(buyer, b, q, over);
    if (res.status !== 201) throw new Error(`prepareBoxOrder failed: ${res.status} ${JSON.stringify(res.body)}`);
    return { q, checkout: res.body.data.checkout as { id: string; version: number } };
  }

  async function paidBox(b: BoxWorld, buyer: TestClient, over: Record<string, unknown> = {}, items = threeShopSelection(b)) {
    const { checkout, q } = await preparedBox(b, buyer, over, items);
    const paid = await payBox(t, buyer, checkout);
    if (!paid.group) throw new Error('no order group created');
    const children = await t.db.query(`SELECT * FROM orders WHERE order_group_id = $1 ORDER BY business_id`, [paid.group.id]);
    return { checkout, q, group: paid.group, attemptId: paid.attemptId, children };
  }

  function childOf(children: Array<Record<string, unknown>>, businessId: string) {
    return children.find((c) => c.business_id === businessId)! as { id: string; version: number; business_id: string; total_minor: number };
  }

  async function merchantAdvance(b: BoxWorld, i: number, orderId: string, body: Record<string, unknown>) {
    const m = b.merchants[i];
    const current = await m.client.get(`/v1/orders/${orderId}`);
    return m.client.post(`/v1/businesses/${m.businessId}/orders/${orderId}/fulfillment`, body, { idempotencyKey: true, ifMatch: current.body.data.version });
  }

  function advanceGroup(b: BoxWorld, groupId: string, body: Record<string, unknown>, client: TestClient = b.operator, key: string | true = true) {
    return client.post(`/v1/admin/regions/${b.regionId}/order-groups/${groupId}/fulfillment`, body, { idempotencyKey: key });
  }

  // ============================================================================================== allocation (T-040)
  describe('buyer allocation and selection hash', () => {
    it('allocates indivisible fils deterministically by largest remainder with a stable id tie-break, summing exactly', () => {
      const lines = [
        { campaignProductId: 'cccccccc-0000-4000-8000-000000000003', referencePriceMinor: 1000, quantity: 1 },
        { campaignProductId: 'aaaaaaaa-0000-4000-8000-000000000001', referencePriceMinor: 1000, quantity: 1 },
        { campaignProductId: 'bbbbbbbb-0000-4000-8000-000000000002', referencePriceMinor: 1000, quantity: 1 },
      ];
      const a = allocateBoxMerchandise(10, lines);
      expect([...a.values()].reduce((s, x) => s + x, 0)).toBe(10);
      // 10 / 3 = 3 r 1: the extra fil goes to the smallest id on a tie.
      expect(a.get('aaaaaaaa-0000-4000-8000-000000000001')).toBe(4);
      expect(a.get('bbbbbbbb-0000-4000-8000-000000000002')).toBe(3);
      expect(a.get('cccccccc-0000-4000-8000-000000000003')).toBe(3);
      expect(allocateBoxMerchandise(10, [...lines].reverse())).toEqual(a);

      const mixed = allocateBoxMerchandise(20001, [
        { campaignProductId: 'aaaaaaaa-0000-4000-8000-000000000001', referencePriceMinor: 3000, quantity: 2 },
        { campaignProductId: 'bbbbbbbb-0000-4000-8000-000000000002', referencePriceMinor: 3500, quantity: 1 },
        { campaignProductId: 'cccccccc-0000-4000-8000-000000000003', referencePriceMinor: 3000, quantity: 1 },
      ]);
      expect([...mixed.values()].reduce((s, x) => s + x, 0)).toBe(20001);
      // Weights 6000/3500/3000 of 12500: floors 9600/5600/4800 (remainders .48/.28/.24) → the spare fil goes to the first.
      expect(mixed.get('aaaaaaaa-0000-4000-8000-000000000001')).toBe(9601);
      expect(mixed.get('bbbbbbbb-0000-4000-8000-000000000002')).toBe(5600);
      expect(mixed.get('cccccccc-0000-4000-8000-000000000003')).toBe(4800);

      const p = boxLinePricing({ referencePriceMinor: 3000, quantity: 2, paidAllocationMinor: 9601 });
      expect(p.unitPriceMinor * 2 - p.discountMinor).toBe(9601);
      expect(p.discountMinor).toBeGreaterThanOrEqual(0);

      const items = [
        { campaignProductId: 'bbbbbbbb-0000-4000-8000-000000000002', quantity: 1 },
        { campaignProductId: 'aaaaaaaa-0000-4000-8000-000000000001', quantity: 2 },
      ];
      expect(boxSelectionHash({ version: 1, fulfillmentMode: 'HUB_PICKUP', items })).toBe(
        boxSelectionHash({ version: 1, fulfillmentMode: 'HUB_PICKUP', items: [...items].reverse() }),
      );
      expect(boxSelectionHash({ version: 1, fulfillmentMode: 'HUB_PICKUP', items })).not.toBe(boxSelectionHash({ version: 2, fulfillmentMode: 'HUB_PICKUP', items }));
    });
  });

  // ============================================================================================== prepareBoxOrder
  describe('prepareBoxOrder', () => {
    let b: BoxWorld;
    beforeAll(async () => {
      b = await boxWorld(t, { merchants: 3 });
    });

    it('reserves the whole box atomically and returns a payer-bound BOX OrderIntent; replays are idempotent', async () => {
      const buyer = await newCustomer(t);
      const before = await boxCounters(t, b);
      const q = await acceptedBoxQuote(b, buyer);
      const res = await prepareBox(buyer, b, q, {}, { idempotencyKey: 'box-intent-key-0001' });
      expect(res.status).toBe(201);
      expect(res.headers.etag).toBe('"1"');
      expect(res.body.data.paymentRequired).toBe(true);
      expect(res.body.data.quoteId).toBe(q.quoteId);
      const checkout = res.body.data.checkout;
      expect(checkout).toMatchObject({ source: 'BOX', status: 'OPEN', campaignId: b.campaignId, allowedMethods: ['PROVIDER_CARD'], version: 1, isSimulated: true });
      expect(checkout.businessId).toBeUndefined();
      expect(checkout.branchId).toBeUndefined();
      expect(checkout.money).toMatchObject({ totalMinor: 20000, deliveryMinor: 0, feeMinor: 0 });
      expect(checkout.money.subtotalMinor - checkout.money.discountMinor).toBe(20000);
      expect(checkout.lines).toHaveLength(4);
      expect(checkout.lines.reduce((s: number, l: { paidAllocationMinor: number }) => s + l.paidAllocationMinor, 0)).toBe(20000);
      for (const l of checkout.lines) expect(l.unitPriceMinor * l.quantity - l.discountMinor).toBe(l.paidAllocationMinor);

      const row = await t.db.one(`SELECT * FROM checkouts WHERE id = $1`, [checkout.id]);
      expect(row).toMatchObject({ source: 'BOX', business_id: null, branch_id: null, campaign_version_id: b.versionId, quote_id: q.quoteId, payer_user_id: buyer.userId });
      const lines = await t.db.query(`SELECT * FROM checkout_lines WHERE checkout_id = $1 ORDER BY created_at`, [checkout.id]);
      expect(lines.map((l) => l.campaign_product_id).sort()).toEqual(q.snapshot.lines.map((l) => l.campaignProductId).sort());
      for (const l of lines) {
        const quoted = q.snapshot.lines.find((x) => x.campaignProductId === l.campaign_product_id)!;
        expect(Number(l.paid_allocation_minor)).toBe(quoted.paidAllocationMinor);
        expect(l.snapshot.box).toMatchObject({ payoutPerUnitMinor: 1500, payoutMinor: 1500 * l.quantity, referencePriceMinor: quoted.referencePriceMinor });
      }
      expect(await t.db.one(`SELECT status, fulfillment_mode FROM box_reservations WHERE checkout_id = $1`, [checkout.id])).toEqual({
        status: 'HELD',
        fulfillment_mode: 'HUB_PICKUP',
      });
      const after = await boxCounters(t, b);
      expect(after.reservedBoxes).toBe(before.reservedBoxes + 1);
      expect(after.reservedUnits).toBe(before.reservedUnits + 4);
      for (const l of q.snapshot.lines) expect(after.product(l.campaignProductId).reserved_quantity).toBe(before.product(l.campaignProductId).reserved_quantity + l.quantity);
      expect(await heldUnits(t, checkout.id)).toBe(4);

      // Same key, same body → the stored outcome; nothing is reserved twice.
      const replay = await prepareBox(buyer, b, q, {}, { idempotencyKey: 'box-intent-key-0001' });
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.checkout.id).toBe(checkout.id);
      // A new key for the same quote: the quote is already reserved.
      const again = await prepareBox(buyer, b, q);
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('QUOTE_ALREADY_USED');
      expect((await boxCounters(t, b)).reservedBoxes).toBe(after.reservedBoxes);
    });

    it('a guest can reserve a box bound to its guest session', async () => {
      const guest = await newGuest(t);
      const { checkout } = await preparedBox(b, guest);
      const row = await t.db.one(`SELECT payer_user_id, payer_guest_session_id FROM checkouts WHERE id = $1`, [checkout.id]);
      expect(row.payer_user_id).toBeNull();
      expect(row.payer_guest_session_id).not.toBeNull();
      expect((await guest.get(`/v1/checkouts/${checkout.id}`)).status).toBe(200);
    });

    it('rejects malformed selections: missing accepted quote, duplicates, client prices, address on hub pickup', async () => {
      const buyer = await newCustomer(t);
      const q = await acceptedBoxQuote(b, buyer);
      const cases: Array<Record<string, unknown>> = [
        { acceptedQuoteId: undefined },
        { items: [...q.snapshot.lines.map((l) => ({ campaignProductId: l.campaignProductId, quantity: l.quantity })), { campaignProductId: q.snapshot.lines[0].campaignProductId, quantity: 1 }] },
        { totalMinor: 1 },
        { address: ADDRESS, contactPhone: PHONE },
        { fulfillmentMode: 'PICKUP' },
      ];
      for (const over of cases) {
        const res = await prepareBox(buyer, b, q, over);
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
      expect(await count(`SELECT 1 FROM box_reservations WHERE quote_id = $1`, [q.quoteId])).toBe(0);
    });

    it('rejects stale, expired, foreign or mismatched quotes and selections outside the rules, reserving nothing', async () => {
      const buyer = await newCustomer(t);
      const other = await newCustomer(t);
      const before = await boxCounters(t, b);
      const expect4xx = async (res: { status: number; body: { error: { code: string } } }, status: number, code: string) => {
        expect({ status: res.status, code: res.body.error?.code }).toEqual({ status, code });
      };

      const expired = await acceptedBoxQuote(b, buyer, threeShopSelection(b), { expiresAt: new Date(Date.now() - 60_000) });
      await expect4xx(await prepareBox(buyer, b, expired), 410, 'QUOTE_EXPIRED');

      const foreign = await acceptedBoxQuote(b, other);
      await expect4xx(await prepareBox(buyer, b, foreign), 404, 'NOT_FOUND');

      const q = await acceptedBoxQuote(b, buyer);
      await expect4xx(await prepareBox(buyer, b, q, { campaignVersion: 2 }), 412, 'VERSION_CONFLICT');
      const otherItems = q.snapshot.lines.map((l, i) => ({ campaignProductId: l.campaignProductId, quantity: i === 0 ? 2 : l.quantity }));
      await expect4xx(await prepareBox(buyer, b, q, { items: otherItems }), 409, 'QUOTE_MISMATCH');
      await expect4xx(await prepareBox(buyer, b, q, { fulfillmentMode: 'HUB_DELIVERY', address: ADDRESS, contactPhone: PHONE }), 422, 'FULFILLMENT_UNAVAILABLE');
      const wrongCampaign = await buyer.post(`/v1/campaigns/${b.merchants[0].businessId}/orders`, {
        campaignVersion: 1,
        items: otherItems,
        fulfillmentMode: 'HUB_PICKUP',
        acceptedQuoteId: q.quoteId,
      }, { idempotencyKey: true });
      expect(wrongCampaign.status).toBe(404);

      // Terms frozen in the quote differ from the accepted campaign terms (e.g. a payout): QUOTE_STALE.
      const stale = await acceptedBoxQuote(b, buyer, threeShopSelection(b).map((i, n) => (n === 0 ? { ...i, product: { ...i.product, payoutPerUnitMinor: 1499 } } : i)));
      await expect4xx(await prepareBox(buyer, b, stale), 409, 'QUOTE_STALE');

      // 3 items for a 4-item box.
      const short = await acceptedBoxQuote(b, buyer, threeShopSelection(b).slice(1));
      await expect4xx(await prepareBox(buyer, b, short), 422, 'BOX_SELECTION_INVALID');

      // A quote snapshot that does not satisfy the seam (allocations do not sum to the price).
      const broken = await acceptedBoxQuote(b, buyer);
      await t.db.exec(`UPDATE quotes SET snapshot = jsonb_set(snapshot, '{lines,0,paidAllocationMinor}', '1') WHERE id = $1`, [broken.quoteId]);
      await expect4xx(await prepareBox(buyer, b, broken), 422, 'QUOTE_INVALID');

      const after = await boxCounters(t, b);
      expect(after.reservedBoxes).toBe(before.reservedBoxes);
      expect(after.reservedUnits).toBe(before.reservedUnits);
      expect(after.fundingReserved).toBe(before.fundingReserved);
    });

    it('a component that cannot be reserved (stock of one merchant, sponsor funding) rolls the whole box back', async () => {
      const buyer = await newCustomer(t);
      const before = await boxCounters(t, b);
      const checkoutsBefore = await count(`SELECT 1 FROM checkouts WHERE source = 'BOX'`);

      // Physical stock of merchant 2's item is gone (sold in store): the box is not partially reserved.
      const scarce = productsOf(b, 2)[0];
      const balance = await t.db.one(`SELECT id, on_hand, reserved FROM inventory_balances WHERE branch_id = $1 AND variant_id = $2`, [scarce.branchId, scarce.variantId]);
      await t.db.exec(`UPDATE inventory_balances SET on_hand = reserved WHERE id = $1`, [balance.id]);
      try {
        const q = await acceptedBoxQuote(b, buyer);
        const res = await prepareBox(buyer, b, q);
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('STOCK_CHANGED');
        expect(res.body.error.details).toEqual([{ variantId: scarce.variantId, branchId: scarce.branchId, available: 0 }]);
      } finally {
        await t.db.exec(`UPDATE inventory_balances SET on_hand = $2 WHERE id = $1`, [balance.id, balance.on_hand]);
      }

      // Sponsor subsidy beyond the remaining commitment.
      const commitment = await t.db.one(`SELECT id, committed_minor FROM campaign_funding WHERE id = $1`, [b.fundingIds[0]]);
      const overfunded = await acceptedBoxQuote(b, buyer, threeShopSelection(b), {
        subsidy: [{ campaignFundingId: commitment.id, amountMinor: Number(commitment.committed_minor) + 1 }],
      });
      const res = await prepareBox(buyer, b, overfunded);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('FUNDING_EXHAUSTED');

      const after = await boxCounters(t, b);
      expect(after).toMatchObject({ reservedBoxes: before.reservedBoxes, reservedUnits: before.reservedUnits, fundingReserved: before.fundingReserved });
      expect(await count(`SELECT 1 FROM checkouts WHERE source = 'BOX'`)).toBe(checkoutsBefore);
    });

    it('T-039: two buyers racing for the last allocated unit — exactly one box is reserved', async () => {
      const contested = productsOf(b, 1)[1];
      const cp = await t.db.one(`SELECT reserved_quantity, sold_quantity FROM campaign_products WHERE id = $1`, [contested.campaignProductId]);
      await t.db.exec(`UPDATE campaign_products SET allocated_quantity = $2 WHERE id = $1`, [contested.campaignProductId, cp.reserved_quantity + cp.sold_quantity + 1]);
      const items = (bb: BoxWorld) => [
        { product: productsOf(bb, 0)[0], quantity: 1 },
        { product: productsOf(bb, 0)[1], quantity: 1 },
        { product: contested, quantity: 1 },
        { product: productsOf(bb, 2)[1], quantity: 1 },
      ];
      const buyers = [await newCustomer(t), await newCustomer(t)];
      const quotes = await Promise.all(buyers.map((u) => acceptedBoxQuote(b, u, items(b))));
      const before = await boxCounters(t, b);
      const results = await Promise.all(buyers.map((u, i) => prepareBox(u, b, quotes[i])));
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)!.body.error.code).toBe('STOCK_CHANGED');
      const after = await boxCounters(t, b);
      expect(after.reservedBoxes).toBe(before.reservedBoxes + 1);
      const c = after.product(contested.campaignProductId);
      expect(c.reserved_quantity + c.sold_quantity).toBe(c.allocated_quantity);
    });

    it('T-039: two boxes racing for the remaining sponsor budget — funding is never oversubscribed', async () => {
      const f = await t.db.one(`SELECT id, committed_minor, reserved_minor, consumed_minor FROM campaign_funding WHERE id = $1`, [b.fundingIds[0]]);
      const remaining = Number(f.committed_minor) - Number(f.reserved_minor) - Number(f.consumed_minor);
      const each = Math.floor(remaining / 2) + 1;
      const buyers = [await newCustomer(t), await newCustomer(t)];
      const quotes = await Promise.all(buyers.map((u) => acceptedBoxQuote(b, u, threeShopSelection(b), { subsidy: [{ campaignFundingId: f.id, amountMinor: each }] })));
      const results = await Promise.all(buyers.map((u, i) => prepareBox(u, b, quotes[i])));
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)!.body.error.code).toBe('FUNDING_EXHAUSTED');
      const after = await t.db.one(`SELECT committed_minor, reserved_minor, consumed_minor FROM campaign_funding WHERE id = $1`, [f.id]);
      expect(Number(after.reserved_minor)).toBe(Number(f.reserved_minor) + each);
      expect(Number(after.reserved_minor) + Number(after.consumed_minor)).toBeLessThanOrEqual(Number(after.committed_minor));
    });

    it('T-039: capacity — when the last box is raced, exactly one buyer gets it (CAMPAIGN_SOLD_OUT)', async () => {
      const input = campaignInput();
      const small = await boxWorld(t, {
        merchants: 3,
        campaign: { rules: { ...(input.rules as Record<string, unknown>), maxBoxes: 1 } },
      });
      const publicRead = async () => (await t.client().get(`/v1/campaigns/${small.campaignId}`)).body.data;
      expect(await publicRead()).toMatchObject({ remainingBoxes: 1, soldOut: false });
      const buyers = [await newCustomer(t), await newCustomer(t)];
      const quotes = await Promise.all(buyers.map((u) => acceptedBoxQuote(small, u)));
      const results = await Promise.all(buyers.map((u, i) => prepareBox(u, small, quotes[i])));
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)!.body.error.code).toBe('CAMPAIGN_SOLD_OUT');
      expect((await boxCounters(t, small)).reservedBoxes).toBe(1);
      // G4: public reads say the box is gone (a reserved box holds its place).
      const soldOut = await publicRead();
      expect(soldOut).toMatchObject({ remainingBoxes: 0, soldOut: true });
      expect(contractProblems('PublicCampaign', soldOut)).toEqual([]);
      const listed = (await t.client().get(`/v1/campaigns?regionId=${small.regionId}`)).body.data.find((c: { id: string }) => c.id === small.campaignId);
      expect(listed).toMatchObject({ remainingBoxes: 0, soldOut: true });
    });
  });

  // ============================================================================================== payment → group
  describe('payment creates one order group and one child order per merchant', () => {
    let b: BoxWorld;
    beforeAll(async () => {
      b = await boxWorld(t, { merchants: 3 });
      await createPassportProgram(t.db, { regionId: b.regionId });
    });

    it('converts every reservation to sold exactly once and decomposes the box by merchant', async () => {
      const buyer = await newCustomer(t);
      const before = await boxCounters(t, b);
      const { checkout, q, group, attemptId, children } = await paidBox(b, buyer);

      expect(group).toMatchObject({
        campaign_id: b.campaignId,
        campaign_version_id: b.versionId,
        region_id: b.regionId,
        customer_user_id: buyer.userId,
        quote_id: q.quoteId,
        payment_attempt_id: attemptId,
      });
      expect(Number(group.total_minor)).toBe(20000);
      expect(Number(group.merchandise_minor)).toBe(20000);
      expect(children).toHaveLength(3);
      expect(children.map((c) => c.business_id).sort()).toEqual(b.merchants.map((m) => m.businessId).sort());
      for (const child of children) {
        expect(child).toMatchObject({ channel: 'BOX', status: 'CONFIRMED', order_group_id: group.id, checkout_id: checkout.id, customer_user_id: buyer.userId });
        const quoted = q.snapshot.lines.filter((l) => l.businessId === child.business_id);
        const lines = await t.db.query(`SELECT * FROM order_lines WHERE order_id = $1`, [child.id]);
        expect(lines).toHaveLength(quoted.length);
        expect(Number(child.total_minor)).toBe(quoted.reduce((s, l) => s + l.paidAllocationMinor, 0));
        for (const l of lines) expect(Number(l.merchant_payout_minor)).toBe(1500 * l.quantity);
        const alloc = await t.db.one(`SELECT amount_minor, payment_attempt_id FROM order_payment_allocations WHERE order_id = $1`, [child.id]);
        expect({ amount: Number(alloc.amount_minor), attempt: alloc.payment_attempt_id }).toEqual({ amount: Number(child.total_minor), attempt: attemptId });
        expect(child.terms_snapshot.campaign).toMatchObject({
          campaignId: b.campaignId,
          orderGroupId: group.id,
          payoutTotalMinor: quoted.reduce((s, l) => s + l.payoutPerUnitMinor * l.quantity, 0),
          fulfillmentMode: 'HUB_PICKUP',
          isSimulated: true,
        });
        const f = await t.db.one(`SELECT mode, status, address_encrypted FROM fulfillments WHERE order_id = $1`, [child.id]);
        expect(f).toEqual({ mode: 'HUB_PICKUP', status: 'PENDING', address_encrypted: null });
      }
      expect(children.reduce((s, c) => s + Number(c.total_minor), 0)).toBe(20000);

      const after = await boxCounters(t, b);
      expect(after.reservedBoxes).toBe(before.reservedBoxes);
      expect(after.soldBoxes).toBe(before.soldBoxes + 1);
      expect(after.reservedUnits).toBe(before.reservedUnits);
      expect(after.soldUnits).toBe(before.soldUnits + 4);
      expect(await t.db.one(`SELECT status FROM box_reservations WHERE checkout_id = $1`, [checkout.id])).toEqual({ status: 'SOLD' });
      expect(await count(`SELECT 1 FROM inventory_reservations WHERE checkout_id = $1 AND status = 'CONSUMED'`, [checkout.id])).toBe(4);
      expect(await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [checkout.id])).toEqual({ status: 'PAID' });
      expect(await t.db.one(`SELECT mode, status FROM fulfillments WHERE order_group_id = $1`, [group.id])).toEqual({ mode: 'HUB_PICKUP', status: 'PENDING' });

      const paidEvents = await eventsOf(t, 'box.order_group.paid', group.id);
      expect(paidEvents).toHaveLength(1);
      expect(paidEvents[0].payload).toMatchObject({ orderGroupId: group.id, checkoutId: checkout.id, campaignVersionId: b.versionId, merchandiseMinor: 20000 });
      expect((paidEvents[0].payload.children as unknown[]).length).toBe(3);
      expect(await count(`SELECT 1 FROM outbox_events WHERE event_type = 'order.confirmed' AND payload->>'checkoutId' = $1`, [checkout.id])).toBe(3);
      expect(await count(`SELECT 1 FROM outbox_events WHERE event_type = 'payment.succeeded' AND payload->>'checkoutId' = $1`, [checkout.id])).toBe(1);
      // Settlement allocations are BE-032's: the box only publishes the payout snapshot.
      expect(await count(`SELECT 1 FROM settlement_allocations sa JOIN orders o ON o.id = sa.order_id WHERE o.order_group_id = $1`, [group.id])).toBe(0);

      // The payer's checkout lists the three child orders; the buyer sees the whole group.
      const payerView = await buyer.get(`/v1/checkouts/${checkout.id}`);
      expect(payerView.body.data.orderIds.sort()).toEqual(children.map((c) => c.id).sort());
      const view = await buyer.get(`/v1/order-groups/${group.id}`);
      expect(view.status).toBe(200);
      expect(view.headers['cache-control']).toBe('no-store');
      expect(view.body.data).toMatchObject({
        id: group.id,
        reference: group.reference,
        campaignId: b.campaignId,
        isSimulated: true,
        money: { totalMinor: 20000, deliveryMinor: 0, feeMinor: 0 },
        fulfillment: { mode: 'HUB_PICKUP', status: 'PENDING', assignedOperatorDisplayName: 'Liwa festival hub (simulated)' },
      });
      expect(view.body.data.fulfillment.publicInstructions).toMatch(/Simulated consolidation/);
      expect(view.body.data.orders).toHaveLength(3);
      for (const o of view.body.data.orders) expect(o).toMatchObject({ channel: 'BOX', orderGroupId: group.id, status: 'CONFIRMED' });

      // Money/counter invariants of the reconciliation report hold.
      await t.drainOutbox();
      const report = await buildReconciliationReport(process.env.DATABASE_URL!);
      const boxChecks = report.checks.filter((c) => c.name.startsWith('box_') || c.name === 'order_group_children_sum');
      expect(boxChecks).toHaveLength(4);
      expect(report.checks.filter((c) => c.severity === 'invariant' && c.count > 0)).toEqual([]);
    });

    it('a duplicate success (webhook redelivery or a second finalization) creates no second group and sells nothing twice', async () => {
      const buyer = await newCustomer(t);
      const { checkout, group, attemptId } = await paidBox(b, buyer);
      const before = await boxCounters(t, b);
      const again = await deliverProviderOutcome(t, attemptId, 'SUCCEEDED');
      expect(again.status).toBe(200);
      const direct = await t.db.transaction(() => t.app.get(SaleFinalizationService).applySuccessfulAttempt({ checkoutId: checkout.id, attemptId }));
      expect(direct.outcome).toBe('ALREADY_APPLIED');
      expect(await count(`SELECT 1 FROM order_groups WHERE checkout_id = $1`, [checkout.id])).toBe(1);
      expect(await count(`SELECT 1 FROM orders WHERE checkout_id = $1`, [checkout.id])).toBe(3);
      expect(await eventsOf(t, 'box.order_group.paid', group.id)).toHaveLength(1);
      const after = await boxCounters(t, b);
      expect(after).toMatchObject({ soldBoxes: before.soldBoxes, soldUnits: before.soldUnits, fundingConsumed: before.fundingConsumed });
    });

    it('converts reserved sponsor funding to consumed on payment', async () => {
      const buyer = await newCustomer(t);
      const fundingId = b.fundingIds[0];
      const f0 = await t.db.one(`SELECT reserved_minor, consumed_minor FROM campaign_funding WHERE id = $1`, [fundingId]);
      const q = await acceptedBoxQuote(b, buyer, threeShopSelection(b), { subsidy: [{ campaignFundingId: fundingId, amountMinor: 1234 }] });
      const res = await prepareBox(buyer, b, q);
      expect(res.status).toBe(201);
      const f1 = await t.db.one(`SELECT reserved_minor, consumed_minor FROM campaign_funding WHERE id = $1`, [fundingId]);
      expect(Number(f1.reserved_minor)).toBe(Number(f0.reserved_minor) + 1234);
      const { group } = await payBox(t, buyer, res.body.data.checkout);
      const f2 = await t.db.one(`SELECT reserved_minor, consumed_minor FROM campaign_funding WHERE id = $1`, [fundingId]);
      expect(Number(f2.reserved_minor)).toBe(Number(f0.reserved_minor));
      expect(Number(f2.consumed_minor)).toBe(Number(f0.consumed_minor) + 1234);
      expect(Number(group!.subsidy_minor)).toBe(1234);
    });
  });

  // ============================================================================================== release
  describe('payment failure, expiry and cancellation release the box exactly once', () => {
    let b: BoxWorld;
    beforeAll(async () => {
      b = await boxWorld(t, { merchants: 3 });
    });

    it('a failed payment keeps the reservation until expiry; expiry releases capacity, allocations, funding and stock once', async () => {
      const buyer = await newCustomer(t);
      const before = await boxCounters(t, b);
      const q = await acceptedBoxQuote(b, buyer, threeShopSelection(b), { subsidy: [{ campaignFundingId: b.fundingIds[0], amountMinor: 500 }] });
      const res = await prepareBox(buyer, b, q);
      expect(res.status).toBe(201);
      const checkout = res.body.data.checkout;
      const started = await startProviderPayment(buyer, checkout.id, checkout.version);
      expect(started.status).toBe(201);
      expect((await deliverProviderOutcome(t, started.body.data.id, 'FAILED')).status).toBe(200);
      expect(await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [checkout.id])).toEqual({ status: 'OPEN' });
      expect((await boxCounters(t, b)).reservedBoxes).toBe(before.reservedBoxes + 1);

      await ageCheckout(t, checkout.id, 3600);
      await t.jobs.runNow(CHECKOUT_EXPIRY_JOB);
      await t.jobs.runNow(CHECKOUT_EXPIRY_JOB);
      expect(await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [checkout.id])).toEqual({ status: 'EXPIRED' });
      const r = await t.db.one(`SELECT status, release_reason, address_encrypted, contact_encrypted FROM box_reservations WHERE checkout_id = $1`, [checkout.id]);
      expect(r).toEqual({ status: 'RELEASED', release_reason: 'EXPIRED', address_encrypted: null, contact_encrypted: null });
      const after = await boxCounters(t, b);
      expect(after).toMatchObject({ reservedBoxes: before.reservedBoxes, reservedUnits: before.reservedUnits, fundingReserved: before.fundingReserved, soldBoxes: before.soldBoxes });
      expect(await heldUnits(t, checkout.id)).toBe(0);
      // A late cancel cannot release again.
      const cancel = await buyer.post(`/v1/checkouts/${checkout.id}/cancel`, { reason: 'Changed my mind' }, { idempotencyKey: true });
      expect(cancel.status).toBe(409);
      expect(await boxCounters(t, b)).toMatchObject({ reservedBoxes: before.reservedBoxes, reservedUnits: before.reservedUnits });
    });

    it('a payer cancellation releases everything once; the expiry job afterwards changes nothing', async () => {
      const buyer = await newCustomer(t);
      const before = await boxCounters(t, b);
      const { checkout } = await preparedBox(b, buyer);
      const cancel = await buyer.post(`/v1/checkouts/${checkout.id}/cancel`, { reason: 'Changed my mind' }, { idempotencyKey: true });
      expect(cancel.status).toBe(201);
      expect(cancel.body.data.status).toBe('CANCELLED');
      const again = await buyer.post(`/v1/checkouts/${checkout.id}/cancel`, { reason: 'Changed my mind' }, { idempotencyKey: true });
      expect(again.status).toBe(201);
      await t.jobs.runNow(CHECKOUT_EXPIRY_JOB);
      expect(await t.db.one(`SELECT status, release_reason FROM box_reservations WHERE checkout_id = $1`, [checkout.id])).toEqual({
        status: 'RELEASED',
        release_reason: 'CANCELLED',
      });
      expect(await boxCounters(t, b)).toMatchObject({ reservedBoxes: before.reservedBoxes, reservedUnits: before.reservedUnits, soldBoxes: before.soldBoxes });
      expect(await heldUnits(t, checkout.id)).toBe(0);
    });

    it('a success arriving after the box expired is not applied: no group, no sale, a reconciliation case instead', async () => {
      const buyer = await newCustomer(t);
      const before = await boxCounters(t, b);
      const { checkout } = await preparedBox(b, buyer);
      const started = await startProviderPayment(buyer, checkout.id, checkout.version);
      expect(started.status).toBe(201);
      await t.db.exec(`UPDATE checkouts SET status = 'OPEN' WHERE id = $1`, [checkout.id]);
      await ageCheckout(t, checkout.id, 3600);
      expect((await deliverProviderOutcome(t, started.body.data.id, 'SUCCEEDED')).status).toBe(200);
      expect(await count(`SELECT 1 FROM order_groups WHERE checkout_id = $1`, [checkout.id])).toBe(0);
      expect(await count(`SELECT 1 FROM reconciliation_cases WHERE checkout_id = $1 AND kind = 'LATE_PAYMENT'`, [checkout.id])).toBe(1);
      expect(await boxCounters(t, b)).toMatchObject({ reservedBoxes: before.reservedBoxes, soldBoxes: before.soldBoxes, reservedUnits: before.reservedUnits });
    });
  });

  // ============================================================================================== fulfillment
  describe('visibility, assigned fulfillment and stamps', () => {
    let b: BoxWorld;
    beforeAll(async () => {
      b = await boxWorld(t, { merchants: 3 });
      await createPassportProgram(t.db, { regionId: b.regionId });
    });

    it('merchants see only their own child order with hub instructions; nobody else sees the group', async () => {
      const buyer = await newCustomer(t);
      const { group, children } = await paidBox(b, buyer);
      const [a, bb] = [childOf(children, b.merchants[0].businessId), childOf(children, b.merchants[1].businessId)];
      const m0 = b.merchants[0];

      const own = await m0.client.get(`/v1/orders/${a.id}`);
      expect(own.status).toBe(200);
      expect(own.body.data.lines.every((l: { businessId: string }) => l.businessId === m0.businessId)).toBe(true);
      expect(own.body.data.money.totalMinor).toBe(Number(a.total_minor));
      expect(own.body.data.fulfillment.mode).toBe('HUB_PICKUP');
      expect(own.body.data.fulfillment.publicInstructions).toMatch(/hub/);
      expect(own.body.data.fulfillment.deliveryAddress).toBeUndefined();
      expect((await m0.client.get(`/v1/orders/${bb.id}`)).status).toBe(404);
      expect((await m0.client.get(`/v1/order-groups/${group.id}`)).status).toBe(404);
      const listed = await m0.client.get(`/v1/businesses/${m0.businessId}/orders`);
      expect(listed.body.data.map((o: { id: string }) => o.id)).toEqual([a.id]);
      expect((await (await newCustomer(t)).get(`/v1/order-groups/${group.id}`)).status).toBe(404);
      expect((await (await newGuest(t)).get(`/v1/order-groups/${group.id}`)).status).toBe(404);
    });

    it('only an operator assigned to the campaign version with region fulfillment permissions can list, read and advance', async () => {
      const buyer = await newCustomer(t);
      const { group } = await paidBox(b, buyer);
      const listed = await b.operator.get(`/v1/admin/regions/${b.regionId}/order-groups?limit=100`);
      expect(listed.status).toBe(200);
      expect(listed.body.data.map((g: { id: string }) => g.id)).toContain(group.id);
      expect(listed.body.page).toBeDefined();
      expect((await b.operator.get(`/v1/order-groups/${group.id}`)).status).toBe(200);

      // Region fulfillment member without an assignment for this campaign.
      const unassigned = await createUser(t.db, { displayName: 'Unassigned operator (synthetic)' });
      await addRegionMember(t.db, { regionId: b.regionId, userId: unassigned.id, role: 'SUPPORT', permissions: ['region.fulfillment.read', 'region.fulfillment.operate'] });
      const u = await t.client().actAs(unassigned.id);
      const none = await u.get(`/v1/admin/regions/${b.regionId}/order-groups`);
      expect(none.status).toBe(200);
      expect(none.body.data).toEqual([]);
      expect((await u.get(`/v1/order-groups/${group.id}`)).status).toBe(404);
      expect((await advanceGroup(b, group.id, { toStatus: 'PREPARING' }, u)).status).toBe(404);

      // Assigned but without the region permission.
      await t.db.exec(`UPDATE region_memberships SET permissions = '{}' WHERE region_id = $1 AND user_id = $2`, [b.regionId, b.operatorId]);
      try {
        expect((await b.operator.get(`/v1/admin/regions/${b.regionId}/order-groups`)).status).toBe(403);
        expect((await b.operator.get(`/v1/order-groups/${group.id}`)).status).toBe(404);
        expect((await advanceGroup(b, group.id, { toStatus: 'PREPARING' })).status).toBe(403);
      } finally {
        await t.db.exec(`UPDATE region_memberships SET permissions = '{region.fulfillment.read,region.fulfillment.operate}' WHERE region_id = $1 AND user_id = $2`, [
          b.regionId,
          b.operatorId,
        ]);
      }

      // An operator of another region cannot reach this region's groups.
      const otherRegion = await createRegion(t.db);
      const foreign = await createUser(t.db, { displayName: 'Other region operator (synthetic)' });
      await addRegionMember(t.db, { regionId: otherRegion.id, userId: foreign.id, role: 'SUPPORT', permissions: ['region.fulfillment.read', 'region.fulfillment.operate'] });
      const f = await t.client().actAs(foreign.id);
      expect((await f.get(`/v1/admin/regions/${b.regionId}/order-groups`)).status).toBe(404);
      expect((await f.get(`/v1/admin/regions/${otherRegion.id}/order-groups`)).body.data).toEqual([]);
      expect((await f.post(`/v1/admin/regions/${otherRegion.id}/order-groups/${group.id}/fulfillment`, { toStatus: 'PREPARING' }, { idempotencyKey: true })).status).toBe(404);
      expect((await f.get(`/v1/order-groups/${group.id}`)).status).toBe(404);
    });

    it('merchant READY is handed to the hub (never completion); the parent completion completes ready children once — exactly one stamp each', async () => {
      const buyer = await newCustomer(t);
      const { group, children } = await paidBox(b, buyer);
      const [a, bb, c] = b.merchants.map((m) => childOf(children, m.businessId));

      // Consolidated mode: a merchant cannot ship or complete its child; READY = handed to the hub.
      const early = await merchantAdvance(b, 0, a.id, { toStatus: 'COMPLETED', evidence: 'Delivered (synthetic)' });
      expect(early.status).toBe(422);
      expect(early.body.error.code).toBe('FULFILLMENT_UNAVAILABLE');
      expect((await merchantAdvance(b, 0, a.id, { toStatus: 'READY' })).status).toBe(201);
      expect((await merchantAdvance(b, 1, bb.id, { toStatus: 'PREPARING' })).status).toBe(201);
      expect((await merchantAdvance(b, 1, bb.id, { toStatus: 'READY' })).status).toBe(201);
      // Merchant C cannot supply its item: the child stays an exception (cancelled with a reason, no substitution).
      expect((await merchantAdvance(b, 2, c.id, { toStatus: 'CANCELLED', reason: 'Item damaged before handover (synthetic)' })).status).toBe(201);
      await t.drainOutbox();
      expect(await count(`SELECT 1 FROM stamps WHERE order_id IN (SELECT id FROM orders WHERE order_group_id = $1)`, [group.id])).toBe(0);

      // Operator validation: completion needs evidence; hub pickup boxes are not shipped; no skipping to completion.
      const noEvidence = await advanceGroup(b, group.id, { toStatus: 'COMPLETED' });
      expect(noEvidence.status).toBe(409);
      expect(noEvidence.body.error.code).toBe('INVALID_TRANSITION');
      expect((await advanceGroup(b, group.id, { toStatus: 'READY' })).status).toBe(201);
      const ship = await advanceGroup(b, group.id, { toStatus: 'SHIPPED', carrierReference: 'SIM-1' });
      expect(ship.status).toBe(422);
      expect(ship.body.error.code).toBe('FULFILLMENT_UNAVAILABLE');
      const missing = await advanceGroup(b, group.id, { toStatus: 'COMPLETED' });
      expect(missing.status).toBe(422);
      expect(missing.body.error.code).toBe('EVIDENCE_REQUIRED');

      const key = 'box-complete-key-0001';
      const done = await advanceGroup(b, group.id, { toStatus: 'COMPLETED', evidence: 'Collected at the hub, ID checked (synthetic)' }, b.operator, key);
      expect(done.status).toBe(201);
      expect(done.body.data.fulfillment).toMatchObject({ status: 'DELIVERED', mode: 'HUB_PICKUP' });
      const statusOf = (id: string) => done.body.data.orders.find((o: { id: string }) => o.id === id).status;
      expect([statusOf(a.id), statusOf(bb.id), statusOf(c.id)]).toEqual(['COMPLETED', 'COMPLETED', 'CANCELLED']);
      const replay = await advanceGroup(b, group.id, { toStatus: 'COMPLETED', evidence: 'Collected at the hub, ID checked (synthetic)' }, b.operator, key);
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');

      await t.drainOutbox();
      const completedEvents = await count(
        `SELECT 1 FROM outbox_events WHERE event_type = 'order.completed' AND aggregate_id IN (SELECT id FROM orders WHERE order_group_id = $1)`,
        [group.id],
      );
      expect(completedEvents).toBe(2);
      const stamps = await t.db.query(`SELECT order_id, business_id, channel FROM stamps WHERE status = 'ACTIVE' AND order_id IN (SELECT id FROM orders WHERE order_group_id = $1)`, [
        group.id,
      ]);
      expect(stamps.map((s) => s.order_id).sort()).toEqual([a.id, bb.id].sort());
      expect(stamps.every((s) => s.channel === 'BOX')).toBe(true);

      // Nothing else can be completed: no fabricated completion of the failed child.
      const nothing = await advanceGroup(b, group.id, { toStatus: 'COMPLETED', evidence: 'Again (synthetic)' });
      expect(nothing.status).toBe(409);
      expect(nothing.body.error.code).toBe('NOTHING_TO_COMPLETE');
      const audit = await t.db.one(`SELECT detail FROM audit_events WHERE action = 'box.fulfillment_advanced' AND resource_id = $1 AND detail->>'to' = 'DELIVERED'`, [group.id]);
      expect(audit.detail.completedOrderIds.sort()).toEqual([a.id, bb.id].sort());
      expect(audit.detail.unresolvedOrderIds).toEqual([]);
    });

    it('a late child completes on a follow-up completion; a failed box keeps its children unresolved', async () => {
      const buyer = await newCustomer(t);
      const { group, children } = await paidBox(b, buyer);
      const [a, bb, c] = b.merchants.map((m) => childOf(children, m.businessId));
      await merchantAdvance(b, 0, a.id, { toStatus: 'READY' });
      await merchantAdvance(b, 1, bb.id, { toStatus: 'READY' });
      expect((await advanceGroup(b, group.id, { toStatus: 'READY' })).status).toBe(201);
      const first = await advanceGroup(b, group.id, { toStatus: 'COMPLETED', evidence: 'Partial collection (synthetic)' });
      expect(first.status).toBe(201);
      expect(first.body.data.orders.find((o: { id: string }) => o.id === c.id).status).toBe('CONFIRMED');
      await merchantAdvance(b, 2, c.id, { toStatus: 'READY' });
      const second = await advanceGroup(b, group.id, { toStatus: 'COMPLETED', evidence: 'Remaining item collected (synthetic)' });
      expect(second.status).toBe(201);
      expect(second.body.data.orders.every((o: { status: string }) => o.status === 'COMPLETED')).toBe(true);
      expect(await count(`SELECT 1 FROM outbox_events WHERE event_type = 'order.completed' AND aggregate_id = $1`, [c.id])).toBe(1);

      const other = await paidBox(b, await newCustomer(t));
      const noReason = await advanceGroup(b, other.group.id, { toStatus: 'CANCELLED' });
      expect(noReason.status).toBe(422);
      const failed = await advanceGroup(b, other.group.id, { toStatus: 'CANCELLED', reason: 'Hub closed by weather (synthetic)' });
      expect(failed.status).toBe(201);
      expect(failed.body.data.fulfillment.status).toBe('FAILED');
      expect(failed.body.data.orders.every((o: { status: string }) => o.status === 'CONFIRMED')).toBe(true);
    });

    it('B5/B6: a merchant sees its child order with the campaign and its frozen payout, and can list BOX orders apart', async () => {
      const buyer = await newCustomer(t);
      const { children } = await paidBox(b, buyer);
      const m0 = b.merchants[0];
      const child = childOf(children, m0.businessId) as ReturnType<typeof childOf> & { terms_snapshot: { campaign: { payoutTotalMinor: number } } };
      const payout = Number(child.terms_snapshot.campaign.payoutTotalMinor);
      expect(payout).toBeGreaterThan(0);

      const own = await m0.client.get(`/v1/orders/${child.id}`);
      expect(own.status).toBe(200);
      expect(own.body.data).toMatchObject({ channel: 'BOX', box: { campaignId: b.campaignId, payoutMinor: payout } });
      // The buyer never sees a merchant payout.
      expect(JSON.stringify((await buyer.get(`/v1/orders/${child.id}`)).body)).not.toContain('payoutMinor');

      const base = `/v1/businesses/${m0.businessId}/orders`;
      const boxOrders = await m0.client.get(`${base}?channel=BOX`);
      expect(boxOrders.status).toBe(200);
      expect(boxOrders.body.data.map((o: { id: string }) => o.id)).toContain(child.id);
      expect(boxOrders.body.data.every((o: { channel: string; box?: unknown }) => o.channel === 'BOX' && o.box)).toBe(true);
      expect((await m0.client.get(`${base}?channel=IN_STORE`)).body.data.map((o: { id: string }) => o.id)).not.toContain(child.id);
    });
  });

  // ============================================================================================== consolidated delivery
  describe('consolidated hub delivery keeps the destination away from merchants', () => {
    let b: BoxWorld;
    beforeAll(async () => {
      const input = campaignInput();
      b = await boxWorld(t, {
        merchants: 3,
        campaign: { fulfillmentPlan: { ...(input.fulfillmentPlan as Record<string, unknown>), mode: 'HUB_DELIVERY', deliveryMinor: 1500 } },
      });
    });

    it('encrypts the address; the buyer and the assigned operator see it, merchants and logs never do', async () => {
      const buyer = await newCustomer(t);
      const noAddress = await acceptedBoxQuote(b, buyer);
      const missing = await prepareBox(buyer, b, noAddress);
      expect(missing.status).toBe(400);

      const { checkout, group, children } = await paidBox(b, buyer, { address: ADDRESS, contactPhone: PHONE });
      expect(Number(group.total_minor)).toBe(21500);
      expect(Number(group.delivery_minor)).toBe(1500);
      expect(children.reduce((s, c) => s + Number(c.total_minor), 0)).toBe(20000);

      const f = await t.db.one(`SELECT mode, address_encrypted, contact_encrypted FROM fulfillments WHERE order_group_id = $1`, [group.id]);
      expect(f.mode).toBe('HUB_DELIVERY');
      expect(Buffer.from(f.address_encrypted).toString('utf8')).not.toContain('Hamim');
      expect(await count(`SELECT 1 FROM fulfillments WHERE order_id IN (SELECT id FROM orders WHERE order_group_id = $1) AND address_encrypted IS NOT NULL`, [group.id])).toBe(0);
      expect(await t.db.one(`SELECT address_encrypted, contact_encrypted FROM box_reservations WHERE checkout_id = $1`, [checkout.id])).toEqual({
        address_encrypted: null,
        contact_encrypted: null,
      });

      const mine = await buyer.get(`/v1/order-groups/${group.id}`);
      expect(mine.body.data.fulfillment).toMatchObject({ mode: 'HUB_DELIVERY', deliveryAddress: ADDRESS, contactPhone: PHONE });
      expect(mine.body.data.money).toMatchObject({ deliveryMinor: 1500, totalMinor: 21500 });
      const ops = await b.operator.get(`/v1/order-groups/${group.id}`);
      expect(ops.body.data.fulfillment).toMatchObject({ deliveryAddress: ADDRESS, contactPhone: PHONE });
      for (const o of ops.body.data.orders) expect(o.fulfillment.deliveryAddress).toBeUndefined();

      const a = childOf(children, b.merchants[0].businessId);
      const merchantView = await b.merchants[0].client.get(`/v1/orders/${a.id}`);
      expect(merchantView.body.data.fulfillment.mode).toBe('HUB_DELIVERY');
      expect(merchantView.body.data.fulfillment.deliveryAddress).toBeUndefined();
      expect(merchantView.body.data.fulfillment.contactPhone).toBeUndefined();
      expect(JSON.stringify(merchantView.body)).not.toContain('Hamim');

      expect(await count(`SELECT 1 FROM outbox_events WHERE payload::text LIKE '%Hamim%'`)).toBe(0);
      expect(await count(`SELECT 1 FROM audit_events WHERE detail::text LIKE '%Hamim%'`)).toBe(0);
      expect(await count(`SELECT 1 FROM checkouts WHERE snapshot::text LIKE '%Hamim%'`)).toBe(0);
    });

    it('BE-036: the box destination is exported to its owner, blocks deletion while open, and is erased / swept after delivery', async () => {
      const privacy = t.app.get(LiwaBoxPrivacyContributor);
      const buyer = await newCustomer(t);
      const { group, children } = await paidBox(b, buyer, { address: ADDRESS, contactPhone: PHONE });

      const exported = await privacy.export(buyer.userId!);
      expect(exported).toHaveLength(1);
      expect(exported[0]).toMatchObject({
        id: group.id,
        totalMinor: 21500,
        fulfillment: { mode: 'HUB_DELIVERY', status: 'PENDING', deliveryAddress: ADDRESS, contactPhone: PHONE, isSimulated: true },
      });
      expect([...exported[0].orderIds].sort()).toEqual(children.map((c) => c.id).sort());
      expect(await privacy.deletionBlockers(buyer.userId!)).toEqual(['OPEN_BOX_ORDERS']);
      expect(await t.app.get(LiwaBoxPrivacyContributor).export((await newCustomer(t)).userId!)).toEqual([]);

      // Delivered long ago → the retention sweep destroys the destination; the transaction record stays.
      for (const [i, m] of b.merchants.entries()) await merchantAdvance(b, i, childOf(children, m.businessId).id, { toStatus: 'READY' });
      expect((await advanceGroup(b, group.id, { toStatus: 'READY' })).status).toBe(201);
      expect((await advanceGroup(b, group.id, { toStatus: 'SHIPPED', carrierReference: 'SIM-HUB-7' })).status).toBe(201);
      expect((await advanceGroup(b, group.id, { toStatus: 'COMPLETED', evidence: 'Left with the household (synthetic)' })).status).toBe(201);
      expect(await privacy.deletionBlockers(buyer.userId!)).toEqual([]);
      await t.db.exec(`UPDATE fulfillments SET delivered_at = now() - interval '400 days', updated_at = now() - interval '400 days' WHERE order_group_id = $1`, [group.id]);
      const counts = await t.app.get(PrivacyRequestsService).sweep();
      expect(counts['orderGroups.deliveryContactsExpired']).toBeGreaterThanOrEqual(1);
      expect(await t.db.one(`SELECT address_encrypted, contact_encrypted FROM fulfillments WHERE order_group_id = $1`, [group.id])).toEqual({
        address_encrypted: null,
        contact_encrypted: null,
      });
      expect(await count(`SELECT 1 FROM order_groups WHERE id = $1`, [group.id])).toBe(1);

      // Erasure of an open box's destination (and of a still-held reservation's sealed copy).
      const other = await newCustomer(t);
      const open = await paidBox(b, other, { address: ADDRESS, contactPhone: PHONE });
      const held = await preparedBox(b, other, { address: ADDRESS, contactPhone: PHONE });
      const erased = await privacy.erase(other.userId!);
      expect(erased).toEqual({ deliveryContactsDestroyed: 2, transactionRecordsRetained: 1 });
      expect(await count(`SELECT 1 FROM fulfillments WHERE order_group_id = $1 AND address_encrypted IS NULL AND contact_encrypted IS NULL`, [open.group.id])).toBe(1);
      expect(await count(`SELECT 1 FROM box_reservations WHERE checkout_id = $1 AND address_encrypted IS NULL AND contact_encrypted IS NULL`, [held.checkout.id])).toBe(1);
      expect((await other.get(`/v1/order-groups/${open.group.id}`)).body.data.fulfillment.deliveryAddress).toBeUndefined();
    });
  });

  // ============================================================================================== refunds
  describe('child refunds use the exact buyer allocation (T-040)', () => {
    let b: BoxWorld;
    beforeAll(async () => {
      b = await boxWorld(t, { merchants: 3, campaign: { priceMinor: 20001 } });
    });

    it('refunds one line of one child exactly; other children and the box stay paid', async () => {
      const buyer = await newCustomer(t);
      const items = [
        { product: productsOf(b, 0)[0], quantity: 2 },
        { product: productsOf(b, 1)[1], quantity: 1 },
        { product: productsOf(b, 2)[0], quantity: 1 },
      ];
      const { group, children, q, attemptId } = await paidBox(b, buyer, {}, items);
      const allocations = q.snapshot.lines.map((l) => l.paidAllocationMinor);
      expect(allocations.reduce((s, x) => s + x, 0)).toBe(20001);

      const m0 = b.merchants[0];
      const child = childOf(children, m0.businessId);
      const [line] = await orderLinesOf(t, child.id);
      expect(line.quantity).toBe(2);
      // One of two units: the per-unit share of the line allocation, rounded down (exact integers only).
      const unitShare = Math.floor(line.paid_minor / 2);
      const over = await requestRefund(m0.client, m0.businessId, child.id, {
        lines: [{ orderLineId: line.id, kind: 'MERCHANDISE', quantity: 2, amountMinor: line.paid_minor + 1 }],
        reason: 'Over-refund attempt (synthetic)',
        restockPolicy: 'NONE',
      });
      expect(over.status).toBe(409);
      const res = await requestRefund(m0.client, m0.businessId, child.id, {
        lines: [{ orderLineId: line.id, kind: 'MERCHANDISE', quantity: 1, amountMinor: unitShare }],
        reason: 'One jar arrived broken (synthetic)',
        restockPolicy: 'NONE',
      });
      expect(res.status).toBe(202);
      expect(res.body.data.amountMinor).toBe(unitShare);
      const settled = await deliverRefundOutcome(t, res.body.data.id, 'SUCCEEDED');
      expect(settled.status).toBe(200);
      expect((await refundRow(t, res.body.data.id)).status).toBe('SUCCEEDED');

      const after = await t.db.query(`SELECT id, financial_status FROM orders WHERE order_group_id = $1`, [group.id]);
      expect(after.find((o) => o.id === child.id)!.financial_status).toBe('PARTIALLY_REFUNDED');
      expect(after.filter((o) => o.id !== child.id).every((o) => o.financial_status === 'PAID')).toBe(true);
      expect(await t.db.one(`SELECT status FROM payment_attempts WHERE id = $1`, [attemptId])).toEqual({ status: 'PARTIALLY_REFUNDED' });

      // The rest of the line is refundable to the fil, never beyond the child's allocation.
      const rest = await requestRefund(m0.client, m0.businessId, child.id, {
        lines: [{ orderLineId: line.id, kind: 'MERCHANDISE', quantity: 1, amountMinor: line.paid_minor - unitShare }],
        reason: 'Second jar too (synthetic)',
        restockPolicy: 'NONE',
      });
      expect(rest.status).toBe(202);
      expect(rest.body.data.amountMinor).toBe(line.paid_minor - unitShare);
      const total = await t.db.one<{ n: number }>(`SELECT COALESCE(sum(amount_minor), 0)::bigint AS n FROM refunds WHERE order_id = $1`, [child.id]);
      expect(Number(total.n)).toBe(line.paid_minor);
      // Another merchant cannot refund this child.
      const m1 = b.merchants[1];
      expect((await requestRefund(m1.client, m1.businessId, child.id, { lines: [{ orderLineId: line.id, kind: 'MERCHANDISE', quantity: 1, amountMinor: 1 }], reason: 'x (synthetic)', restockPolicy: 'NONE' })).status).toBe(404);
    });
  });
});
