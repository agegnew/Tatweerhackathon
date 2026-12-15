import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { createBranch } from '../support/factories/identity';
import { publishOrderCompleted } from '../support/factories/orders-fixtures';
import {
  claimAs,
  completeCashSale,
  createSaleSetup,
  deliverProviderOutcome,
  eventsOf,
  newCustomer,
  newGuest,
  newStaff,
  openAndClaim,
  openCheckoutFor,
  payByCash,
  SaleSetup,
  startProviderPayment,
  tokenOf,
} from '../support/factories/sale';
import { TestClient } from '../support/client';
import { createTestApp, TestApp } from '../support/harness';

async function stampsFor(t: TestApp, orderId: string) {
  return t.db.query<{ status: string; user_id: string; assurance: string }>(`SELECT status, user_id, assurance FROM stamps WHERE order_id = $1`, [orderId]);
}

describe('BE-011/BE-015 orders, fulfillment and receipts', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.app.get(RateLimiter).reset());

  it('E2E: merchant opens, customer resolves + claims, cash with handover → COMPLETED order → exactly one passport stamp', async () => {
    const s = await createSaleSetup(t, { passportProgram: true, stock: 10 });
    const customer = await newCustomer(t);

    // Merchant composes and opens the sale.
    const o = await openCheckoutFor(t, s, { lines: [{ variantId: s.variantId, quantity: 2 }] });
    // Customer scans: resolve, then claim with explicit confirmation of merchant and total.
    const preview = await customer.get(`/v1/checkout-links/${o.token}`);
    expect(preview.body.data).toMatchObject({ claimState: 'UNCLAIMED', checkout: { money: { totalMinor: 9000 } } });
    const claimed = await claimAs(customer, o.token, preview.body.data.checkout.version);
    expect(claimed.status).toBe(201);
    // Cashier receives cash and hands over the goods in one command.
    const paid = await payByCash(s, claimed.body.data);
    expect(paid.status).toBe(201);
    const orderId = paid.body.data.checkout.orderIds[0];
    expect(paid.body.data.checkout.loyaltyStatus).toBe('PENDING_SYNC'); // passport updating

    const order = await customer.get(`/v1/orders/${orderId}`);
    expect(order.status).toBe(200);
    expect(order.body.data).toMatchObject({ status: 'COMPLETED', channel: 'IN_STORE', financialStatus: 'PAID', assurance: 'MERCHANT_CONFIRMED', stampStatus: 'PENDING_SYNC' });

    await t.drainOutbox();
    expect(await stampsFor(t, orderId)).toEqual([{ status: 'ACTIVE', user_id: customer.userId, assurance: 'MERCHANT_CONFIRMED' }]);
    // A replayed completion event (new event id) never mints another stamp.
    await publishOrderCompleted(t, orderId);
    await t.drainOutbox();
    expect(await stampsFor(t, orderId)).toHaveLength(1);

    const after = await customer.get(`/v1/orders/${orderId}`);
    expect(after.body.data).toMatchObject({ stampStatus: 'AWARDED', canReview: true });
    expect((await customer.get(`/v1/checkouts/${o.checkout.id}`)).body.data.loyaltyStatus).toBe('AWARDED');
    const mine = await customer.get('/v1/me/orders');
    expect(mine.body.data.map((x: { id: string }) => x.id)).toEqual([orderId]);
    // The order list carries when it was placed and how it was paid (from the sale snapshot), for the history rows.
    expect(mine.body.data[0]).toMatchObject({ paymentMethod: 'CASH', createdAt: expect.any(String) });
    expect(Date.parse(mine.body.data[0].createdAt)).toBeLessThanOrEqual(Date.parse(mine.body.data[0].completedAt));
    expect(after.body.data.paymentMethod).toBe('CASH');
  });

  describe('receipts and order access', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 50 });
    });

    it('renders an immutable receipt that survives catalog edits', async () => {
      const customer = await newCustomer(t);
      const sale = await completeCashSale(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 3 }] });
      await t.db.exec(`UPDATE product_variants SET price_minor = 99999, label = 'Changed label' WHERE id = $1`, [s.variantId]);
      await t.db.exec(`UPDATE products SET name_en = 'Renamed product' WHERE id = $1`, [s.productId]);
      await t.db.exec(`UPDATE businesses SET name_en = 'Renamed business' WHERE id = $1`, [s.businessId]);
      const res = await customer.get(`/v1/orders/${sale.orderId}/receipt`);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const r = res.body.data;
      expect(r).toMatchObject({ isDemo: true, refunds: [], seller: { id: s.businessId, name: { en: 'Synthetic Dates Stall (demo)' } } });
      expect(r.taxLabel).toContain('not configured');
      expect(r.order.lines).toEqual([
        expect.objectContaining({ unitPriceMinor: 4500, quantity: 3, paidAllocationMinor: 13500, name: expect.stringContaining('Khalas dates') }),
      ]);
      expect(r.order.lines[0].name).not.toContain('Renamed');
      expect(r.order.money).toEqual({ currency: 'AED', subtotalMinor: 13500, discountMinor: 0, deliveryMinor: 0, feeMinor: 0, taxIncludedMinor: 0, totalMinor: 13500 });
      expect(r.order.reference).toMatch(/^LW-[2-9A-HJ-NP-Z]{10}$/);
      await t.db.exec(`UPDATE businesses SET name_en = 'Synthetic Dates Stall (demo)' WHERE id = $1`, [s.businessId]);
      await t.db.exec(`UPDATE product_variants SET price_minor = 4500, label = '1 kg box' WHERE id = $1`, [s.variantId]);
    });

    it('limits order visibility to the owner and branch-scoped staff', async () => {
      const customer = await newCustomer(t);
      const sale = await completeCashSale(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      expect((await (await newCustomer(t)).get(`/v1/orders/${sale.orderId}`)).status).toBe(404);
      expect((await (await newCustomer(t)).get(`/v1/orders/${sale.orderId}/receipt`)).status).toBe(404);
      expect((await t.client().get(`/v1/orders/${sale.orderId}`)).status).toBe(401);
      const staff = await newStaff(t, s, { permissions: ['orders.read'] });
      const seen = await staff.get(`/v1/orders/${sale.orderId}`);
      expect(seen.status).toBe(200);
      expect(seen.body.data.canReview).toBeUndefined();
      const other = await createBranch(t.db, { businessId: s.businessId, regionId: s.regionId });
      const scoped = await newStaff(t, s, { permissions: ['orders.read'], branchIds: [other.id] });
      expect((await scoped.get(`/v1/orders/${sale.orderId}`)).status).toBe(404);
      expect((await (await newStaff(t, s)).get(`/v1/orders/${sale.orderId}`)).status).toBe(404); // no orders.read
    });

    it('lists merchant orders by status and branch scope with keyset pagination', async () => {
      const sales = [];
      for (let i = 0; i < 3; i++) sales.push(await completeCashSale(t, s, undefined, { lines: [{ variantId: s.variantId, quantity: 1 }] }));
      const page1 = await s.merchant.get(`/v1/businesses/${s.businessId}/orders?limit=2&status=COMPLETED`);
      expect(page1.status).toBe(200);
      expect(page1.body.data).toHaveLength(2);
      expect(page1.body.data.every((o: { status: string }) => o.status === 'COMPLETED')).toBe(true);
      const page2 = await s.merchant.get(`/v1/businesses/${s.businessId}/orders?limit=2&status=COMPLETED&cursor=${encodeURIComponent(page1.body.page.nextCursor)}`);
      const ids = [...page1.body.data, ...page2.body.data].map((o: { id: string }) => o.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).toEqual(expect.arrayContaining(sales.map((x) => x.orderId)));
      expect((await s.merchant.get(`/v1/businesses/${s.businessId}/orders?status=BOGUS`)).status).toBe(400);
      const other = await createBranch(t.db, { businessId: s.businessId, regionId: s.regionId });
      const scoped = await newStaff(t, s, { permissions: ['orders.read'], branchIds: [other.id] });
      expect((await scoped.get(`/v1/businesses/${s.businessId}/orders`)).body.data).toEqual([]);
      expect((await scoped.get(`/v1/businesses/${s.businessId}/orders?branchId=${s.branchId}`)).status).toBe(403);
      expect((await (await newCustomer(t)).get(`/v1/businesses/${s.businessId}/orders`)).status).toBe(404);
    });
  });

  describe('guest receipt claims', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { passportProgram: true, stock: 50 });
    });

    async function guestSale() {
      const guest = await newGuest(t);
      const o = await openAndClaim(t, s, guest, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      const paid = await payByCash(s, o.checkout);
      expect(paid.status).toBe(201);
      const proof = paid.body.data.receiptClaim;
      return { guest, orderId: paid.body.data.checkout.orderIds[0] as string, checkoutId: o.checkout.id, proof, token: tokenOf(proof.claimUrl) };
    }

    it('binds a guest-paid order to the guest session until claimed', async () => {
      const g = await guestSale();
      expect(g.proof).toMatchObject({ orderIds: [g.orderId], receiptReference: expect.stringMatching(/^LW-/) });
      expect(Date.parse(g.proof.claimExpiresAt) - Date.now()).toBeGreaterThan(29 * 86_400_000);
      const own = await g.guest.get(`/v1/orders/${g.orderId}`);
      expect(own.status).toBe(200);
      expect(own.body.data.stampStatus).toBe('UNCLAIMED');
      expect((await (await newGuest(t)).get(`/v1/orders/${g.orderId}`)).status).toBe(404);
      const stored = await t.db.query(`SELECT token_hash FROM receipt_claims WHERE checkout_id = $1`, [g.checkoutId]);
      expect(JSON.stringify(stored)).not.toContain(g.token);
      await t.drainOutbox();
      expect(await stampsFor(t, g.orderId)).toEqual([]);
    });

    it('previews, then claims with verified login + secret exactly once; order id alone never works', async () => {
      const g = await guestSale();
      const preview = await t.client().get(`/v1/receipt-claims/${g.token}`);
      expect(preview.status).toBe(200);
      expect(preview.body.data).toEqual({
        businessNames: ['Synthetic Dates Stall (demo)'],
        receiptReference: g.proof.receiptReference,
        orderId: g.orderId,
        claimExpiresAt: g.proof.claimExpiresAt,
      });

      const user = await newCustomer(t);
      const guessed = await user.post(`/v1/orders/${g.orderId}/claim`, { claimToken: 'x'.repeat(43) }, { idempotencyKey: true });
      expect(guessed.status).toBe(404);
      expect((await g.guest.post(`/v1/orders/${g.orderId}/claim`, { claimToken: g.token }, { idempotencyKey: true })).status).toBe(401);

      const claimed = await user.post(`/v1/orders/${g.orderId}/claim`, { claimToken: g.token }, { idempotencyKey: true });
      expect(claimed.status).toBe(201);
      expect(claimed.body.data).toMatchObject({ id: g.orderId, status: 'COMPLETED', stampStatus: 'PENDING_SYNC' });
      expect((await t.db.one(`SELECT customer_user_id, guest_session_id FROM orders WHERE id = $1`, [g.orderId])).customer_user_id).toBe(user.userId);
      const evt = await eventsOf(t, 'order.claimed', g.orderId);
      expect(evt).toHaveLength(1);
      expect(evt[0].payload).toMatchObject({ orderId: g.orderId, customerUserId: user.userId, status: 'COMPLETED', regionId: s.regionId });

      const repeat = await user.post(`/v1/orders/${g.orderId}/claim`, { claimToken: g.token }, { idempotencyKey: true });
      expect(repeat.status).toBe(201);
      expect(await eventsOf(t, 'order.claimed', g.orderId)).toHaveLength(1);
      const other = await newCustomer(t);
      const conflict = await other.post(`/v1/orders/${g.orderId}/claim`, { claimToken: g.token }, { idempotencyKey: true });
      expect(conflict.status).toBe(409);
      expect(conflict.body.error.code).toBe('RECEIPT_ALREADY_CLAIMED');
      expect(JSON.stringify(conflict.body)).not.toContain(user.userId!);
      expect((await t.client().get(`/v1/receipt-claims/${g.token}`)).status).toBe(409);
      // The guest session no longer sees the claimed order.
      expect((await g.guest.get(`/v1/orders/${g.orderId}`)).status).toBe(404);

      await t.drainOutbox();
      expect(await stampsFor(t, g.orderId)).toEqual([{ status: 'ACTIVE', user_id: user.userId, assurance: 'MERCHANT_CONFIRMED' }]);
      expect((await user.get(`/v1/orders/${g.orderId}`)).body.data.stampStatus).toBe('AWARDED');
    });

    it('lets exactly one of two concurrent accounts claim the same proof', async () => {
      const g = await guestSale();
      const [a, b] = [await newCustomer(t), await newCustomer(t)];
      const results = await Promise.all([a, b].map((c) => c.post(`/v1/orders/${g.orderId}/claim`, { claimToken: g.token }, { idempotencyKey: true })));
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await eventsOf(t, 'order.claimed', g.orderId)).toHaveLength(1);
    });

    it('refuses expired proofs and lets authorized staff reissue (revoking the previous proof)', async () => {
      const g = await guestSale();
      const plain = await newStaff(t, s);
      const path = `/v1/businesses/${s.businessId}/checkouts/${g.checkoutId}/receipt-claim`;
      expect((await plain.post(path, { reason: 'Customer lost the receipt' }, { idempotencyKey: true })).status).toBe(403);
      expect((await s.merchant.post(path, { reason: 'x' }, { idempotencyKey: true })).status).toBe(400);
      const reissued = await s.merchant.post(path, { reason: 'Customer lost the receipt' }, { idempotencyKey: true });
      expect(reissued.status).toBe(201);
      expect(reissued.body.data).toMatchObject({ orderIds: [g.orderId], receiptReference: g.proof.receiptReference });
      const fresh = tokenOf(reissued.body.data.claimUrl);
      expect(fresh).not.toBe(g.token);
      const old = await t.client().get(`/v1/receipt-claims/${g.token}`);
      expect(old.status).toBe(410);
      expect(old.body.error.code).toBe('CLAIM_EXPIRED');
      const audit = await t.db.one(`SELECT reason, detail FROM audit_events WHERE action = 'receipt.claim_issued' AND resource_id = $1`, [g.checkoutId]);
      expect(audit.reason).toBe('Customer lost the receipt');
      expect(JSON.stringify(audit.detail)).not.toContain(fresh);

      await t.db.exec(`UPDATE receipt_claims SET expires_at = now() - interval '1 minute' WHERE checkout_id = $1 AND revoked_at IS NULL`, [g.checkoutId]);
      const user = await newCustomer(t);
      const late = await user.post(`/v1/orders/${g.orderId}/claim`, { claimToken: fresh }, { idempotencyKey: true });
      expect(late.status).toBe(410);
      expect(late.body.error.code).toBe('CLAIM_EXPIRED');

      const again = await s.merchant.post(path, { reason: 'Second request at the stall' }, { idempotencyKey: true });
      expect(again.status).toBe(201);
      expect((await user.post(`/v1/orders/${g.orderId}/claim`, { claimToken: tokenOf(again.body.data.claimUrl) }, { idempotencyKey: true })).status).toBe(201);
      const afterClaim = await s.merchant.post(path, { reason: 'Third request' }, { idempotencyKey: true });
      expect(afterClaim.status).toBe(409);
      expect(afterClaim.body.error.code).toBe('RECEIPT_ALREADY_CLAIMED');
    });
  });

  describe('advanceFulfillment', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 50, passportProgram: true });
    });

    async function providerPaidOrder(customer: TestClient) {
      const o = await openAndClaim(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      const attempt = await startProviderPayment(customer, o.checkout.id, o.checkout.version);
      expect((await deliverProviderOutcome(t, attempt.body.data.id, 'SUCCEEDED')).status).toBe(200);
      return (await t.db.one<{ id: string }>(`SELECT id FROM orders WHERE checkout_id = $1`, [o.checkout.id])).id;
    }

    it('walks CONFIRMED → PREPARING → READY → COMPLETED with evidence, publishing order.completed once', async () => {
      const customer = await newCustomer(t);
        const orderId = await providerPaidOrder(customer);
      const path = `/v1/businesses/${s.businessId}/orders/${orderId}/fulfillment`;
      const fulfiller = await newStaff(t, s, { permissions: ['orders.fulfill', 'orders.read'] });
      expect((await (await newStaff(t, s)).post(path, { toStatus: 'PREPARING' }, { idempotencyKey: true, ifMatch: 1 })).status).toBe(403);
      expect((await fulfiller.post(path, { toStatus: 'PREPARING' }, { idempotencyKey: true })).status).toBe(400);
      expect((await fulfiller.post(path, { toStatus: 'PREPARING' }, { idempotencyKey: true, ifMatch: 9 })).status).toBe(412);

      const preparing = await fulfiller.post(path, { toStatus: 'PREPARING' }, { idempotencyKey: true, ifMatch: 1 });
      expect(preparing.status).toBe(201);
      expect(preparing.body.data).toMatchObject({ status: 'PREPARING', version: 2, fulfillment: { mode: 'HANDOVER', status: 'PREPARING' } });
      expect(preparing.headers.etag).toBe('"2"');
      const ready = await fulfiller.post(path, { toStatus: 'READY' }, { idempotencyKey: true, ifMatch: 2 });
      expect(ready.body.data.status).toBe('READY');
      const shipped = await fulfiller.post(path, { toStatus: 'SHIPPED', carrierReference: 'X1' }, { idempotencyKey: true, ifMatch: 3 });
      expect(shipped.status).toBe(422);
      expect(shipped.body.error.code).toBe('FULFILLMENT_UNAVAILABLE');
      const noEvidence = await fulfiller.post(path, { toStatus: 'COMPLETED' }, { idempotencyKey: true, ifMatch: 3 });
      expect(noEvidence.status).toBe(422);
      expect(noEvidence.body.error.code).toBe('EVIDENCE_REQUIRED');
      expect((await customer.get(`/v1/orders/${orderId}`)).body.data.stampStatus).toBe('PENDING_FULFILLMENT');

      const done = await fulfiller.post(path, { toStatus: 'COMPLETED', evidence: 'Handed over at the stall' }, { idempotencyKey: true, ifMatch: 3 });
      expect(done.status).toBe(201);
      expect(done.body.data).toMatchObject({ status: 'COMPLETED', fulfillment: { status: 'DELIVERED' } });
      expect(done.body.data.completedAt).toBeDefined();
      const back = await fulfiller.post(path, { toStatus: 'CANCELLED', reason: 'oops' }, { idempotencyKey: true, ifMatch: 4 });
      expect(back.status).toBe(409);
      expect(back.body.error.code).toBe('INVALID_TRANSITION');
      expect(await eventsOf(t, 'order.completed', orderId)).toHaveLength(1);
      const history = await t.db.query(`SELECT from_status, to_status FROM order_status_events WHERE order_id = $1 ORDER BY created_at`, [orderId]);
      expect(history.map((h) => `${h.from_status ?? '-'}>${h.to_status}`)).toEqual(['->CONFIRMED', 'CONFIRMED>PREPARING', 'PREPARING>READY', 'READY>COMPLETED']);
      await expect(t.db.exec(`UPDATE order_status_events SET to_status = 'CANCELLED' WHERE order_id = $1`, [orderId])).rejects.toThrow(/append-only/);

      await t.drainOutbox();
      expect(await stampsFor(t, orderId)).toEqual([{ status: 'ACTIVE', user_id: customer.userId, assurance: 'SIMULATED' }]);
    });

    it('cancels an unfulfilled order with a reason without touching its financial state', async () => {
      const customer = await newCustomer(t);
      const orderId = await providerPaidOrder(customer);
      const path = `/v1/businesses/${s.businessId}/orders/${orderId}/fulfillment`;
      expect((await s.merchant.post(path, { toStatus: 'CANCELLED' }, { idempotencyKey: true, ifMatch: 1 })).status).toBe(422);
      const res = await s.merchant.post(path, { toStatus: 'CANCELLED', reason: 'Out of the promised batch' }, { idempotencyKey: true, ifMatch: 1 });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ status: 'CANCELLED', financialStatus: 'PAID', stampStatus: 'INELIGIBLE' });
      expect(await eventsOf(t, 'order.cancelled', orderId)).toHaveLength(1);
      expect(await eventsOf(t, 'order.completed', orderId)).toHaveLength(0);
      const attempt = await t.db.one(`SELECT a.status, a.applied_to_checkout FROM payment_attempts a JOIN orders o ON o.checkout_id = a.checkout_id WHERE o.id = $1`, [orderId]);
      expect(attempt).toEqual({ status: 'SUCCEEDED', applied_to_checkout: true });
    });

    it('replays the same fulfillment command idempotently', async () => {
      const orderId = await providerPaidOrder(await newCustomer(t));
      const path = `/v1/businesses/${s.businessId}/orders/${orderId}/fulfillment`;
      const a = await s.merchant.post(path, { toStatus: 'COMPLETED', evidence: 'Picked up' }, { idempotencyKey: 'fulfil-key-0001', ifMatch: 1 });
      const b = await s.merchant.post(path, { toStatus: 'COMPLETED', evidence: 'Picked up' }, { idempotencyKey: 'fulfil-key-0001', ifMatch: 1 });
      expect(a.status).toBe(201);
      expect(b.status).toBe(201);
      expect(b.headers['idempotent-replayed']).toBe('true');
      expect(await eventsOf(t, 'order.completed', orderId)).toHaveLength(1);
    });
  });
});
