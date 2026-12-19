import { CHECKOUT_EXPIRY_JOB } from '../../src/features/airpay/checkouts.service';
import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { TestClient } from '../support/client';
import { addMember, createBranch, createUser } from '../support/factories/identity';
import { offerInput, orderIntent, prepareOrder, publishOffer, setFulfillmentOptions, usagesOf } from '../support/factories/offers';
import {
  ageCheckout,
  createSaleSetup,
  deliverProviderOutcome,
  eventsOf,
  newCustomer,
  newGuest,
  newStaff,
  payByCash,
  SaleSetup,
  startProviderPayment,
} from '../support/factories/sale';
import { createTestApp, TestApp } from '../support/harness';

const ADDRESS = 'Villa 12, Al Mariah Street, Liwa Oasis (synthetic)';
const PHONE = '+971501234567';

describe('BE-025 after-visit single-merchant online ordering', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.app.get(RateLimiter).reset());

  async function count(sql: string, params: unknown[]) {
    return (await t.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM (${sql}) x`, params)).n;
  }

  /** prepareOnlineOrder + provider payment + verified webhook. Returns the CONFIRMED order id and the intent. */
  async function paidOnlineOrder(s: SaleSetup, payer: TestClient, intent: Record<string, unknown>) {
    const prepared = await prepareOrder(payer, intent);
    if (prepared.status !== 201) throw new Error(`prepareOnlineOrder failed: ${prepared.status} ${JSON.stringify(prepared.body)}`);
    const checkout = prepared.body.data.checkout;
    const attempt = await startProviderPayment(payer, checkout.id, checkout.version);
    if (attempt.status !== 201) throw new Error(`createPaymentAttempt failed: ${attempt.status} ${JSON.stringify(attempt.body)}`);
    const hook = await deliverProviderOutcome(t, attempt.body.data.id, 'SUCCEEDED');
    expect(hook.status).toBe(200);
    const order = await t.db.one(`SELECT * FROM orders WHERE checkout_id = $1`, [checkout.id]);
    return { orderId: order.id as string, order, checkout, attemptId: attempt.body.data.id as string };
  }

  async function advance(s: SaleSetup, orderId: string, body: Record<string, unknown>, client: TestClient = s.merchant) {
    const current = await client.get(`/v1/orders/${orderId}`);
    return client.post(`/v1/businesses/${s.businessId}/orders/${orderId}/fulfillment`, body, { idempotencyKey: true, ifMatch: current.body.data.version });
  }

  // ============================================================================================== order intent
  describe('prepareOnlineOrder', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 10 });
    });

    it('a guest gets a payer-bound ONLINE checkout priced by the server, with stock held and provider-only payment; replays are idempotent', async () => {
      const guest = await newGuest(t);
      const body = orderIntent(s, { lines: [{ variantId: s.variantId, quantity: 2 }], fulfillment: { mode: 'PICKUP', contactPhone: PHONE } });
      const res = await prepareOrder(guest, body, { idempotencyKey: 'order-intent-key-0001' });
      expect(res.status).toBe(201);
      expect(res.headers.etag).toBe('"1"');
      expect(res.body.data.paymentRequired).toBe(true);
      expect(res.body.data.checkout).toMatchObject({
        businessId: s.businessId,
        branchId: s.branchId,
        source: 'ONLINE',
        status: 'OPEN',
        allowedMethods: ['PROVIDER_CARD'],
        money: { subtotalMinor: 9000, discountMinor: 0, deliveryMinor: 0, totalMinor: 9000 },
        version: 1,
      });
      const checkoutId = res.body.data.checkout.id;
      const row = await t.db.one(`SELECT * FROM checkouts WHERE id = $1`, [checkoutId]);
      expect(row.payer_user_id).toBeNull();
      expect(row.payer_guest_session_id).not.toBeNull();
      expect(row.quote_id).toBe(res.body.data.quoteId);
      const quote = await t.db.one(`SELECT * FROM quotes WHERE id = $1`, [res.body.data.quoteId]);
      expect(quote).toMatchObject({ guest_session_id: row.payer_guest_session_id, user_id: null, total_minor: 9000, delivery_minor: 0 });
      // Contact is ciphertext only: the phone never appears in any snapshot.
      expect(row.snapshot.fulfillment).toMatchObject({ mode: 'PICKUP', addressCiphertext: null });
      expect(row.snapshot.fulfillment.contactCiphertext).toEqual(expect.any(String));
      expect(JSON.stringify(row.snapshot)).not.toContain('501234567');
      expect(JSON.stringify(quote.snapshot)).not.toContain('501234567');
      expect(await count(`SELECT 1 FROM inventory_reservations WHERE checkout_id = $1 AND status = 'HELD' AND quantity = 2`, [checkoutId])).toBe(1);
      // An intent is never an unpaid merchant order.
      expect(await count(`SELECT 1 FROM orders WHERE checkout_id = $1`, [checkoutId])).toBe(0);
      expect(await eventsOf(t, 'checkout.opened', checkoutId)).toHaveLength(1);

      const replay = await prepareOrder(guest, body, { idempotencyKey: 'order-intent-key-0001' });
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.checkout.id).toBe(checkoutId);
      expect(await count(`SELECT 1 FROM checkouts WHERE payer_guest_session_id = $1`, [row.payer_guest_session_id])).toBe(1);
      expect(await count(`SELECT 1 FROM inventory_reservations WHERE checkout_id = $1`, [checkoutId])).toBe(1);

      // The bound payer reads it like any checkout; nobody else can.
      expect((await guest.get(`/v1/checkouts/${checkoutId}`)).body.data.source).toBe('ONLINE');
      expect((await (await newCustomer(t)).get(`/v1/checkouts/${checkoutId}`)).status).toBe(404);
    });

    it('rejects client prices/totals, unknown fields and incomplete or excessive fulfillment details', async () => {
      const customer = await newCustomer(t);
      const bad = async (body: unknown) => (await prepareOrder(customer, body)).status;
      expect(await bad({ ...orderIntent(s), totalMinor: 1 })).toBe(400);
      expect(await bad(orderIntent(s, { lines: [{ variantId: s.variantId, quantity: 1, unitPriceMinor: 1 }] }))).toBe(400);
      expect(await bad(orderIntent(s, { fulfillment: { mode: 'PICKUP', deliveryFeeMinor: 0 } }))).toBe(400);
      expect(await bad(orderIntent(s, { fulfillment: { mode: 'MERCHANT_DELIVERY', contactPhone: PHONE } }))).toBe(400);
      expect(await bad(orderIntent(s, { fulfillment: { mode: 'MERCHANT_DELIVERY', address: ADDRESS } }))).toBe(400);
      expect(await bad(orderIntent(s, { fulfillment: { mode: 'PICKUP', address: ADDRESS } }))).toBe(400);
      expect(await bad(orderIntent(s, { fulfillment: { mode: 'HUB_DELIVERY' } }))).toBe(400);
      expect(await bad(orderIntent(s, { lines: [] }))).toBe(400);
      expect(
        await bad(
          orderIntent(s, {
            lines: [
              { variantId: s.variantId, quantity: 1 },
              { variantId: s.variantId, quantity: 1 },
            ],
          }),
        ),
      ).toBe(400);
      expect(await count(`SELECT 1 FROM checkouts WHERE payer_user_id = $1`, [customer.userId])).toBe(0);
    });

    it('is single-merchant: verified business, its own sellable branch and variants, available stock', async () => {
      const customer = await newCustomer(t);
      const other = await createSaleSetup(t);
      const foreignVariant = await prepareOrder(customer, orderIntent(s, { lines: [{ variantId: other.variantId, quantity: 1 }] }));
      expect(foreignVariant.status).toBe(422);
      expect(foreignVariant.body.error.code).toBe('VARIANT_UNAVAILABLE');
      expect((await prepareOrder(customer, orderIntent(s, { branchId: other.branchId }))).status).toBe(404);

      const closed = await createBranch(t.db, { businessId: s.businessId, regionId: s.regionId, status: 'CLOSED' });
      const closedRes = await prepareOrder(customer, orderIntent(s, { branchId: closed.id }));
      expect(closedRes.status).toBe(422);
      expect(closedRes.body.error.code).toBe('BRANCH_UNAVAILABLE');

      const tooMany = await prepareOrder(customer, orderIntent(s, { lines: [{ variantId: s.variantId, quantity: 500 }] }));
      expect(tooMany.status).toBe(409);
      expect(tooMany.body.error.code).toBe('STOCK_CHANGED');
      expect(await count(`SELECT 1 FROM checkouts WHERE payer_user_id = $1`, [customer.userId])).toBe(0);

      await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [other.businessId]);
      const suspended = await prepareOrder(customer, orderIntent(other));
      expect(suspended.status).toBe(422);
      expect(suspended.body.error.code).toBe('BUSINESS_NOT_OPERATIONAL');
    });

    it('offers merchant delivery only where the branch configures it, with a server-computed fee', async () => {
      const d = await createSaleSetup(t, { stock: 10 });
      const customer = await newCustomer(t);
      const delivery = orderIntent(d, { fulfillment: { mode: 'MERCHANT_DELIVERY', address: ADDRESS, contactPhone: PHONE } });
      const unavailable = await prepareOrder(customer, delivery);
      expect(unavailable.status).toBe(422);
      expect(unavailable.body.error).toMatchObject({ code: 'FULFILLMENT_UNAVAILABLE', details: [{ field: 'fulfillment.mode', availableModes: ['PICKUP'] }] });

      await setFulfillmentOptions(t.db, d, { pickup: false, delivery: true, deliveryFeeMinor: 1500 });
      const ok = await prepareOrder(customer, delivery);
      expect(ok.status).toBe(201);
      expect(ok.body.data.checkout.money).toMatchObject({ subtotalMinor: 4500, deliveryMinor: 1500, totalMinor: 6000 });
      const q = await t.db.one(`SELECT delivery_minor, total_minor FROM quotes WHERE id = $1`, [ok.body.data.quoteId]);
      expect(q).toEqual({ delivery_minor: 1500, total_minor: 6000 });
      const pickup = await prepareOrder(customer, orderIntent(d));
      expect(pickup.status).toBe(422);
      expect(pickup.body.error.details[0].availableModes).toEqual(['MERCHANT_DELIVERY']);
    });

    it('requires explicit re-acceptance when the reviewed quote changed (409 QUOTE_CHANGED, nothing reserved)', async () => {
      const q = await createSaleSetup(t, { stock: 10 });
      const customer = await newCustomer(t);
      const first = await prepareOrder(customer, orderIntent(q));
      expect(first.status).toBe(201);
      const quoteId = first.body.data.quoteId;
      // Same terms: accepted.
      const same = await prepareOrder(customer, orderIntent(q, { acceptedQuoteId: quoteId }));
      expect(same.status).toBe(201);

      await t.db.exec(`UPDATE product_variants SET price_minor = 5000, version = version + 1 WHERE id = $1`, [q.variantId]);
      const holdsBefore = await count(`SELECT 1 FROM inventory_reservations r JOIN checkouts c ON c.id = r.checkout_id WHERE c.business_id = $1`, [q.businessId]);
      const changed = await prepareOrder(customer, orderIntent(q, { acceptedQuoteId: quoteId }));
      expect(changed.status).toBe(409);
      expect(changed.body.error.code).toBe('QUOTE_CHANGED');
      expect(changed.body.error.details[0]).toMatchObject({ accepted: { totalMinor: 4500 }, current: { totalMinor: 5000 } });
      expect(changed.body.error.details[0].changed).toEqual(expect.arrayContaining(['subtotalMinor', 'totalMinor', 'lines']));
      expect(await count(`SELECT 1 FROM inventory_reservations r JOIN checkouts c ON c.id = r.checkout_id WHERE c.business_id = $1`, [q.businessId])).toBe(holdsBefore);

      const reaccepted = await prepareOrder(customer, orderIntent(q));
      expect(reaccepted.status).toBe(201);
      expect(reaccepted.body.data.checkout.money.totalMinor).toBe(5000);
      // Someone else's quote is not addressable.
      expect((await prepareOrder(await newCustomer(t), orderIntent(q, { acceptedQuoteId: reaccepted.body.data.quoteId }))).status).toBe(404);
    });
  });

  // ============================================================================================== branch options
  describe('branch fulfillment options', () => {
    const path = (s: SaleSetup) => `/v1/businesses/${s.businessId}/branches/${s.branchId}/fulfillment`;

    it('a branch offers pickup only until its owner turns delivery on; a delivery order then carries the fee', async () => {
      const s = await createSaleSetup(t, { stock: 10 });
      const visitor = t.client();
      const before = await visitor.get(path(s));
      expect(before.status).toBe(200);
      expect(before.body.data).toEqual({ pickup: true, delivery: false, deliveryFeeMinor: 0 });

      const saved = await s.merchant.put(path(s), { pickup: true, delivery: true, deliveryFeeMinor: 2500 });
      expect(saved.status).toBe(200);
      expect(saved.body.data).toEqual({ pickup: true, delivery: true, deliveryFeeMinor: 2500 });
      expect((await visitor.get(path(s))).body.data).toEqual({ pickup: true, delivery: true, deliveryFeeMinor: 2500 });
      expect(await count(`SELECT 1 FROM audit_events WHERE action = 'branch.fulfillment.updated' AND resource_id = $1`, [s.branchId])).toBe(1);

      const customer = await newCustomer(t);
      const ordered = await prepareOrder(customer, orderIntent(s, { fulfillment: { mode: 'MERCHANT_DELIVERY', address: ADDRESS, contactPhone: PHONE } }));
      expect(ordered.status).toBe(201);
      expect(ordered.body.data.checkout.money).toMatchObject({ subtotalMinor: 4500, deliveryMinor: 2500, totalMinor: 7000 });

      // Turning it off again closes delivery for new orders.
      expect((await s.merchant.put(path(s), { pickup: true, delivery: false, deliveryFeeMinor: 2500 })).status).toBe(200);
      const off = await prepareOrder(customer, orderIntent(s, { fulfillment: { mode: 'MERCHANT_DELIVERY', address: ADDRESS, contactPhone: PHONE } }));
      expect(off.status).toBe(422);
    });

    it('rejects a branch with no way to get the order, bad fees and unknown fields', async () => {
      const s = await createSaleSetup(t);
      const put = async (body: unknown) => (await s.merchant.put(path(s), body)).status;
      expect(await put({ pickup: false, delivery: false, deliveryFeeMinor: 0 })).toBe(400);
      expect(await put({ pickup: true, delivery: true, deliveryFeeMinor: -1 })).toBe(400);
      expect(await put({ pickup: true, delivery: true, deliveryFeeMinor: 12.5 })).toBe(400);
      expect(await put({ pickup: true, delivery: true, deliveryFeeMinor: 100_001 })).toBe(400);
      expect(await put({ pickup: true, delivery: true, deliveryFeeMinor: 0, area: 'Dubai' })).toBe(400);
      expect(await count(`SELECT 1 FROM branch_fulfillment_options WHERE branch_id = $1`, [s.branchId])).toBe(0);
    });

    it('only a member who manages that branch can change it', async () => {
      const s = await createSaleSetup(t);
      const other = await createSaleSetup(t);
      const second = await createBranch(t.db, { businessId: s.businessId, regionId: s.regionId });
      const body = { pickup: true, delivery: true, deliveryFeeMinor: 1000 };
      expect((await (await newGuest(t)).put(path(s), body)).status).toBe(401);
      expect((await (await newCustomer(t)).put(path(s), body)).status).toBe(404);
      expect((await other.merchant.put(path(s), body)).status).toBe(404);
      expect((await (await newStaff(t, s)).put(path(s), body)).status).toBe(403);
      // A manager who may edit locations, but only the second one.
      const manager = await createUser(t.db);
      await addMember(t.db, { businessId: s.businessId, userId: manager.id, role: 'MANAGER', permissions: ['branches.write'], allBranches: false, branchIds: [second.id] });
      const elsewhere = await t.client().actAs(manager.id);
      expect((await elsewhere.put(path(s), body)).status).toBe(403);
      expect((await elsewhere.put(`/v1/businesses/${s.businessId}/branches/${second.id}/fulfillment`, body)).status).toBe(200);
      // Another shop's branch under this shop's address is not found.
      expect((await s.merchant.put(`/v1/businesses/${s.businessId}/branches/${other.branchId}/fulfillment`, body)).status).toBe(404);
      await t.db.exec(`UPDATE businesses SET status = 'ARCHIVED' WHERE id = $1`, [other.businessId]);
      expect((await other.merchant.put(path(other), body)).status).toBe(409);
    });

    it('is public only for an active branch of a verified shop', async () => {
      const s = await createSaleSetup(t);
      const visitor = t.client();
      const closed = await createBranch(t.db, { businessId: s.businessId, regionId: s.regionId, status: 'CLOSED' });
      expect((await visitor.get(`/v1/businesses/${s.businessId}/branches/${closed.id}/fulfillment`)).status).toBe(404);
      await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [s.businessId]);
      expect((await visitor.get(path(s))).status).toBe(404);
      // The shop itself still reads what it saved.
      expect((await s.merchant.get(`/v1/businesses/${s.businessId}/management/branches/${s.branchId}/fulfillment`)).status).toBe(200);
    });
  });

  // ============================================================================================== payment & loyalty
  describe('payment, confirmation and stamp timing', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 50, passportProgram: true });
      await setFulfillmentOptions(t.db, s, { pickup: true, delivery: true, deliveryFeeMinor: 1000 });
    });

    it('accepts only the provider path: cash/terminal are refused to the payer and to the merchant', async () => {
      const customer = await newCustomer(t);
      const prepared = await prepareOrder(customer, orderIntent(s));
      const checkout = prepared.body.data.checkout;
      const cash = await startProviderPayment(customer, checkout.id, checkout.version, { method: 'CASH' });
      expect(cash.status).toBe(422);
      expect(cash.body.error.code).toBe('METHOD_UNAVAILABLE');
      const merchantCash = await payByCash(s, checkout);
      expect(merchantCash.status).toBe(422);
      expect(merchantCash.body.error.code).toBe('METHOD_UNAVAILABLE');
      const terminal = await payByCash(s, checkout, { method: 'EXTERNAL_CARD' });
      expect(terminal.status).toBe(422);
      expect(await count(`SELECT 1 FROM payment_attempts WHERE checkout_id = $1`, [checkout.id])).toBe(0);
      expect((await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [checkout.id])).status).toBe('OPEN');
    });

    it('a verified payment confirms an ONLINE order; the stamp is pending until completion and awarded exactly once', async () => {
      const customer = await newCustomer(t);
      const { orderId, order, checkout } = await paidOnlineOrder(
        s,
        customer,
        orderIntent(s, { lines: [{ variantId: s.variantId, quantity: 2 }], fulfillment: { mode: 'MERCHANT_DELIVERY', address: ADDRESS, contactPhone: PHONE } }),
      );
      expect(order).toMatchObject({ status: 'CONFIRMED', channel: 'ONLINE', customer_user_id: customer.userId, merchandise_minor: 9000, delivery_minor: 1000, total_minor: 10000 });
      const f = await t.db.one(`SELECT * FROM fulfillments WHERE order_id = $1`, [orderId]);
      expect(f).toMatchObject({ mode: 'MERCHANT_DELIVERY', status: 'PENDING' });
      expect(Buffer.isBuffer(f.address_encrypted) && Buffer.isBuffer(f.contact_encrypted)).toBe(true);
      expect(f.address_encrypted.toString('utf8')).not.toContain('Villa');
      expect(await count(`SELECT 1 FROM inventory_reservations WHERE checkout_id = $1 AND status = 'CONSUMED'`, [checkout.id])).toBe(1);
      expect(await eventsOf(t, 'order.confirmed', orderId)).toHaveLength(1);

      await t.drainOutbox();
      const pending = await customer.get(`/v1/orders/${orderId}`);
      expect(pending.body.data).toMatchObject({ channel: 'ONLINE', status: 'CONFIRMED', stampStatus: 'PENDING_FULFILLMENT' });
      expect((await customer.get(`/v1/checkouts/${checkout.id}`)).body.data).toMatchObject({ status: 'PAID', loyaltyStatus: 'PENDING_FULFILLMENT', orderIds: [orderId] });
      expect(await count(`SELECT 1 FROM stamps WHERE order_id = $1`, [orderId])).toBe(0);

      expect((await advance(s, orderId, { toStatus: 'PREPARING' })).status).toBe(201);
      expect((await advance(s, orderId, { toStatus: 'READY' })).status).toBe(201);
      expect((await advance(s, orderId, { toStatus: 'SHIPPED', carrierReference: 'Own van (synthetic)' })).status).toBe(201);
      await t.drainOutbox();
      expect(await count(`SELECT 1 FROM stamps WHERE order_id = $1`, [orderId])).toBe(0);
      expect((await customer.get(`/v1/orders/${orderId}`)).body.data.stampStatus).toBe('PENDING_FULFILLMENT');

      const done = await advance(s, orderId, { toStatus: 'COMPLETED', evidence: 'Delivered to the door (synthetic)' });
      expect(done.status).toBe(201);
      await t.drainOutbox();
      await t.drainOutbox();
      expect(await count(`SELECT 1 FROM stamps WHERE order_id = $1 AND status = 'ACTIVE' AND channel = 'ONLINE'`, [orderId])).toBe(1);
      expect((await customer.get(`/v1/orders/${orderId}`)).body.data.stampStatus).toBe('AWARDED');
      const again = await advance(s, orderId, { toStatus: 'COMPLETED', evidence: 'Again (synthetic)' });
      expect(again.status).toBe(409);
      await t.drainOutbox();
      expect(await count(`SELECT 1 FROM stamps WHERE order_id = $1`, [orderId])).toBe(1);
      expect(await eventsOf(t, 'order.completed', orderId)).toHaveLength(1);
    });

    it('a guest online order is confirmed for the guest and its loyalty stays UNCLAIMED', async () => {
      const guest = await newGuest(t);
      const { orderId, order } = await paidOnlineOrder(s, guest, orderIntent(s));
      expect(order).toMatchObject({ status: 'CONFIRMED', channel: 'ONLINE', customer_user_id: null });
      expect(order.guest_session_id).not.toBeNull();
      const view = await guest.get(`/v1/orders/${orderId}`);
      expect(view.status).toBe(200);
      expect(view.body.data).toMatchObject({ stampStatus: 'UNCLAIMED', fulfillment: { mode: 'PICKUP', status: 'PENDING' } });
    });

    it('an unpaid intent expires: stock and offer capacity return', async () => {
      const offer = await publishOffer(s, offerInput({ rules: { percentBps: 1000, maxRedemptions: 1, perCustomerLimit: 1 } }));
      const a = await newCustomer(t);
      const b = await newCustomer(t);
      const first = await prepareOrder(a, orderIntent(s, { offerId: offer.id }));
      expect(first.status).toBe(201);
      expect(first.body.data.checkout.money).toMatchObject({ discountMinor: 450, totalMinor: 4050 });
      const blocked = await prepareOrder(b, orderIntent(s, { offerId: offer.id }));
      expect(blocked.status).toBe(422);
      expect(blocked.body.error.details[0].reason).toBe('OFFER_CAP_REACHED');

      await ageCheckout(t, first.body.data.checkout.id, 3600);
      await t.jobs.runNow(CHECKOUT_EXPIRY_JOB);
      await t.drainOutbox();
      expect((await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [first.body.data.checkout.id])).status).toBe('EXPIRED');
      expect(await count(`SELECT 1 FROM inventory_reservations WHERE checkout_id = $1 AND status = 'HELD'`, [first.body.data.checkout.id])).toBe(0);
      expect((await usagesOf(t.db, offer.id)).map((u) => u.status)).toEqual(['RELEASED']);
      const late = await startProviderPayment(a, first.body.data.checkout.id, first.body.data.checkout.version);
      expect(late.status).toBe(410);
      expect((await prepareOrder(b, orderIntent(s, { offerId: offer.id }))).status).toBe(201);
    });
  });

  // ============================================================================================== privacy
  describe('delivery address and contact visibility', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 50 });
      await setFulfillmentOptions(t.db, s, { pickup: true, delivery: true, deliveryFeeMinor: 700 });
    });

    it('only the buyer and the merchant handling the open order see the destination and phone', async () => {
      const customer = await newCustomer(t);
      const { orderId } = await paidOnlineOrder(s, customer, orderIntent(s, { fulfillment: { mode: 'MERCHANT_DELIVERY', address: ADDRESS, contactPhone: PHONE } }));

      const mine = await customer.get(`/v1/orders/${orderId}`);
      expect(mine.body.data.fulfillment).toMatchObject({ mode: 'MERCHANT_DELIVERY', deliveryAddress: ADDRESS, contactPhone: PHONE });
      const merchantView = await s.merchant.get(`/v1/orders/${orderId}`);
      expect(merchantView.status).toBe(200);
      expect(merchantView.body.data.fulfillment).toMatchObject({ deliveryAddress: ADDRESS, contactPhone: PHONE });
      const merchantList = await s.merchant.get(`/v1/businesses/${s.businessId}/orders`);
      expect(merchantList.body.data.find((o: { id: string }) => o.id === orderId).fulfillment.deliveryAddress).toBe(ADDRESS);
      const branchStaff = await newStaff(t, s, { permissions: ['orders.read', 'orders.fulfill'], branchIds: [s.branchId] });
      expect((await branchStaff.get(`/v1/orders/${orderId}`)).body.data.fulfillment.contactPhone).toBe(PHONE);

      // Outsiders: another customer, a staff member of another branch, another merchant.
      expect((await (await newCustomer(t)).get(`/v1/orders/${orderId}`)).status).toBe(404);
      const elsewhere = await createBranch(t.db, { businessId: s.businessId, regionId: s.regionId, name: 'Other stall (synthetic)' });
      const otherStaff = await newStaff(t, s, { permissions: ['orders.read'], branchIds: [elsewhere.id] });
      const otherStaffView = await otherStaff.get(`/v1/orders/${orderId}`);
      expect([403, 404]).toContain(otherStaffView.status);
      expect(JSON.stringify(otherStaffView.body)).not.toContain('Villa');
      const plainStaff = await newStaff(t, s);
      expect(JSON.stringify((await plainStaff.get(`/v1/orders/${orderId}`)).body)).not.toContain('Villa');
      const rival = await createSaleSetup(t);
      expect((await rival.merchant.get(`/v1/orders/${orderId}`)).status).toBe(404);

      // Once fulfilled, the merchant no longer sees the buyer's address/phone; the buyer still does.
      expect((await advance(s, orderId, { toStatus: 'COMPLETED', evidence: 'Delivered (synthetic)' })).status).toBe(201);
      const after = await s.merchant.get(`/v1/orders/${orderId}`);
      expect(after.body.data.fulfillment.deliveryAddress).toBeUndefined();
      expect(after.body.data.fulfillment.contactPhone).toBeUndefined();
      expect((await customer.get(`/v1/orders/${orderId}`)).body.data.fulfillment.deliveryAddress).toBe(ADDRESS);
    });

    it('pickup orders without contact carry no encrypted address or phone', async () => {
      const customer = await newCustomer(t);
      const { orderId } = await paidOnlineOrder(s, customer, orderIntent(s, { fulfillment: { mode: 'PICKUP' } }));
      const f = await t.db.one(`SELECT mode, address_encrypted, contact_encrypted FROM fulfillments WHERE order_id = $1`, [orderId]);
      expect(f).toEqual({ mode: 'PICKUP', address_encrypted: null, contact_encrypted: null });
      const view = await s.merchant.get(`/v1/orders/${orderId}`);
      expect(view.body.data.fulfillment).toEqual({ mode: 'PICKUP', status: 'PENDING', publicInstructions: expect.any(String) });
    });
  });
});
