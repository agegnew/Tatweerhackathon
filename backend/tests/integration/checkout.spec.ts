import { CHECKOUT_EXPIRY_JOB } from '../../src/features/airpay/checkouts.service';
import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { createProduct } from '../support/factories/catalog';
import { createBranch, createBusiness, createUser } from '../support/factories/identity';
import {
  addStockedVariant,
  ageCheckout,
  claimAs,
  createDraftCheckout,
  createSaleSetup,
  eventsOf,
  newCustomer,
  newGuest,
  newStaff,
  openAndClaim,
  openCheckoutFor,
  payByCash,
  SaleSetup,
} from '../support/factories/sale';
import { createTestApp, TestApp } from '../support/harness';

async function stockOf(t: TestApp, variantId: string) {
  return t.db.one<{ on_hand: number; reserved: number }>(`SELECT on_hand, reserved FROM inventory_balances WHERE variant_id = $1`, [variantId]);
}

describe('BE-010/BE-011 AirPay checkout', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.app.get(RateLimiter).reset());

  describe('createCheckout / editCheckout / getMerchantCheckout', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { priceMinor: 4500 });
    });

    it('prices lines from the catalog in integer fils and starts as a versioned DRAFT', async () => {
      const second = await addStockedVariant(t, s, { priceMinor: 1250, nameEn: 'Date syrup 250ml (synthetic)' });
      const res = await s.merchant.post(
        `/v1/businesses/${s.businessId}/checkouts`,
        { branchId: s.branchId, lines: [{ variantId: s.variantId, quantity: 2 }, { variantId: second, quantity: 3 }] },
        { idempotencyKey: true },
      );
      expect(res.status).toBe(201);
      expect(res.headers.etag).toBe('"1"');
      const c = res.body.data;
      expect(c).toMatchObject({ status: 'DRAFT', source: 'IN_STORE', businessId: s.businessId, branchId: s.branchId, version: 1, isSimulated: true });
      expect(c.money).toEqual({ currency: 'AED', subtotalMinor: 12750, discountMinor: 0, deliveryMinor: 0, feeMinor: 0, taxIncludedMinor: 0, totalMinor: 12750 });
      expect(c.lines.map((l: { unitPriceMinor: number; quantity: number; paidAllocationMinor: number }) => [l.unitPriceMinor, l.quantity, l.paidAllocationMinor])).toEqual([
        [4500, 2, 9000],
        [1250, 3, 3750],
      ]);
      expect(c.lines[0].name).toContain('Khalas dates');
      // DEMO_WALLET is offered because tests run with demo features in a non-production APP_ENV (BE-033).
      expect(c.allowedMethods).toEqual(['CASH', 'EXTERNAL_CARD', 'PROVIDER_CARD', 'DEMO_WALLET']);
      expect(c.reservationExpiresAt).toBeUndefined();
      // Nothing is reserved for a draft.
      expect((await stockOf(t, s.variantId)).reserved).toBe(0);
    });

    it('rejects client-supplied prices, totals and discounts', async () => {
      for (const body of [
        { branchId: s.branchId, lines: [{ variantId: s.variantId, quantity: 1, unitPriceMinor: 1 }] },
        { branchId: s.branchId, lines: [{ variantId: s.variantId, quantity: 1 }], totalMinor: 1 },
        { branchId: s.branchId, lines: [{ variantId: s.variantId, quantity: 1, discountMinor: 4499 }] },
      ]) {
        const res = await s.merchant.post(`/v1/businesses/${s.businessId}/checkouts`, body, { idempotencyKey: true });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
      const bad = await s.merchant.post(
        `/v1/businesses/${s.businessId}/checkouts`,
        { branchId: s.branchId, lines: [{ variantId: s.variantId, quantity: 0 }] },
        { idempotencyKey: true },
      );
      expect(bad.status).toBe(400);
      const dup = await s.merchant.post(
        `/v1/businesses/${s.businessId}/checkouts`,
        { branchId: s.branchId, lines: [{ variantId: s.variantId, quantity: 1 }, { variantId: s.variantId, quantity: 2 }] },
        { idempotencyKey: true },
      );
      expect(dup.status).toBe(400);
    });

    it('rejects foreign, inactive or unknown variants and unavailable branches', async () => {
      const other = await createSaleSetup(t);
      const foreign = await s.merchant.post(
        `/v1/businesses/${s.businessId}/checkouts`,
        { branchId: s.branchId, lines: [{ variantId: other.variantId, quantity: 1 }] },
        { idempotencyKey: true },
      );
      expect(foreign.status).toBe(422);
      expect(foreign.body.error.code).toBe('VARIANT_UNAVAILABLE');

      const draftProduct = await createProduct(t.db, { businessId: s.businessId, status: 'DRAFT' });
      const inactive = await s.merchant.post(
        `/v1/businesses/${s.businessId}/checkouts`,
        { branchId: s.branchId, lines: [{ variantId: draftProduct.variantId, quantity: 1 }] },
        { idempotencyKey: true },
      );
      expect(inactive.status).toBe(422);
      expect(inactive.body.error.code).toBe('VARIANT_UNAVAILABLE');

      const closed = await createBranch(t.db, { businessId: s.businessId, regionId: s.regionId, status: 'CLOSED' });
      const r1 = await s.merchant.post(
        `/v1/businesses/${s.businessId}/checkouts`,
        { branchId: closed.id, lines: [{ variantId: s.variantId, quantity: 1 }] },
        { idempotencyKey: true },
      );
      expect(r1.status).toBe(422);
      expect(r1.body.error.code).toBe('BRANCH_UNAVAILABLE');

      const ended = await createBranch(t.db, {
        businessId: s.businessId,
        regionId: s.regionId,
        kind: 'TEMPORARY',
        validFrom: new Date(Date.now() - 3 * 86_400_000),
        validUntil: new Date(Date.now() - 86_400_000),
      });
      const r2 = await s.merchant.post(
        `/v1/businesses/${s.businessId}/checkouts`,
        { branchId: ended.id, lines: [{ variantId: s.variantId, quantity: 1 }] },
        { idempotencyKey: true },
      );
      expect(r2.status).toBe(422);
      expect(r2.body.error.code).toBe('BRANCH_UNAVAILABLE');

      const offer = await s.merchant.post(
        `/v1/businesses/${s.businessId}/checkouts`,
        { branchId: s.branchId, lines: [{ variantId: s.variantId, quantity: 1 }], offerId: '00000000-0000-4000-8000-000000000001' },
        { idempotencyKey: true },
      );
      expect(offer.status).toBe(422);
      expect(offer.body.error.code).toBe('INELIGIBLE');
    });

    it('requires a VERIFIED business, membership and branch scope', async () => {
      const owner = await createUser(t.db);
      const pending = await createBusiness(t.db, { ownerId: owner.id, regionId: s.regionId, status: 'PENDING_REVIEW' });
      const branch = await createBranch(t.db, { businessId: pending.id, regionId: s.regionId });
      const p = await createProduct(t.db, { businessId: pending.id, stock: { branchId: branch.id, onHand: 5 } });
      const ownerClient = await t.client().actAs(owner.id);
      const notOperational = await ownerClient.post(
        `/v1/businesses/${pending.id}/checkouts`,
        { branchId: branch.id, lines: [{ variantId: p.variantId, quantity: 1 }] },
        { idempotencyKey: true },
      );
      expect(notOperational.status).toBe(422);
      expect(notOperational.body.error.code).toBe('BUSINESS_NOT_OPERATIONAL');

      const stranger = await newCustomer(t);
      const hidden = await stranger.post(
        `/v1/businesses/${s.businessId}/checkouts`,
        { branchId: s.branchId, lines: [{ variantId: s.variantId, quantity: 1 }] },
        { idempotencyKey: true },
      );
      expect(hidden.status).toBe(404);

      const otherBranch = await createBranch(t.db, { businessId: s.businessId, regionId: s.regionId });
      const scoped = await newStaff(t, s, { branchIds: [otherBranch.id] });
      const outOfScope = await scoped.post(
        `/v1/businesses/${s.businessId}/checkouts`,
        { branchId: s.branchId, lines: [{ variantId: s.variantId, quantity: 1 }] },
        { idempotencyKey: true },
      );
      expect(outOfScope.status).toBe(403);
      const draft = await createDraftCheckout(s);
      expect((await scoped.get(`/v1/businesses/${s.businessId}/checkouts/${draft.id}`)).status).toBe(403);
      const staff = await newStaff(t, s);
      const read = await staff.get(`/v1/businesses/${s.businessId}/checkouts/${draft.id}`);
      expect(read.status).toBe(200);
      expect(read.headers.etag).toBe('"1"');
    });

    it('edits only a DRAFT, with If-Match', async () => {
      const draft = await createDraftCheckout(s);
      const path = `/v1/businesses/${s.businessId}/checkouts/${draft.id}`;
      const body = { branchId: s.branchId, lines: [{ variantId: s.variantId, quantity: 5 }] };
      expect((await s.merchant.patch(path, body)).status).toBe(400); // If-Match required
      const stale = await s.merchant.patch(path, body, { ifMatch: 7 });
      expect(stale.status).toBe(412);
      const ok = await s.merchant.patch(path, body, { ifMatch: 1 });
      expect(ok.status).toBe(200);
      expect(ok.body.data).toMatchObject({ version: 2, money: { totalMinor: 22500 } });
      expect(ok.body.data.lines).toHaveLength(1);

      const opened = await s.merchant.post(`${path}/open`, undefined, { idempotencyKey: true, ifMatch: 2 });
      expect(opened.status).toBe(201);
      const afterOpen = await s.merchant.patch(path, body, { ifMatch: 3 });
      expect(afterOpen.status).toBe(409);
      expect(afterOpen.body.error.code).toBe('CHECKOUT_STATE_CONFLICT');
    });
  });

  describe('openCheckout / refreshCheckoutLink', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 6 });
    });

    it('reserves stock, freezes terms and issues a hashed 5-minute QR link', async () => {
      const draft = await createDraftCheckout(s, { lines: [{ variantId: s.variantId, quantity: 2 }] });
      const before = Date.now();
      const res = await s.merchant.post(`/v1/businesses/${s.businessId}/checkouts/${draft.id}/open`, undefined, { idempotencyKey: 'open-key-00001', ifMatch: 1 });
      expect(res.status).toBe(201);
      const { checkout, checkoutUrl, qrExpiresAt } = res.body.data;
      expect(checkout).toMatchObject({ status: 'OPEN', version: 2, loyaltyStatus: 'PENDING_PAYMENT' });
      expect(checkoutUrl).toMatch(/^http:\/\/localhost:3000\/pay#[A-Za-z0-9_-]{40,}$/);
      const qrTtl = Date.parse(qrExpiresAt) - before;
      expect(qrTtl).toBeGreaterThan(290_000);
      expect(qrTtl).toBeLessThanOrEqual(301_000);
      const holdTtl = Date.parse(checkout.reservationExpiresAt) - before;
      expect(holdTtl).toBeGreaterThan(590_000);
      expect(holdTtl).toBeLessThanOrEqual(601_000);
      expect(await stockOf(t, s.variantId)).toEqual({ on_hand: 6, reserved: 2 });

      const token = checkoutUrl.split('#')[1];
      const links = await t.db.query(`SELECT token_hash FROM checkout_links WHERE checkout_id = $1`, [draft.id]);
      expect(links).toHaveLength(1);
      expect(links[0].token_hash).not.toContain(token);
      expect(JSON.stringify(await t.db.query(`SELECT * FROM checkout_links`))).not.toContain(token);
      const quote = await t.db.one(`SELECT q.total_minor FROM checkouts c JOIN quotes q ON q.id = c.quote_id WHERE c.id = $1`, [draft.id]);
      expect(quote.total_minor).toBe(9000);
      expect(await eventsOf(t, 'checkout.opened', draft.id)).toHaveLength(1);

      // Same key replays the same QR link (stored encrypted, never in plaintext).
      const replay = await s.merchant.post(`/v1/businesses/${s.businessId}/checkouts/${draft.id}/open`, undefined, { idempotencyKey: 'open-key-00001', ifMatch: 1 });
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.checkoutUrl).toBe(checkoutUrl);
      const stored = await t.db.one(`SELECT response_body FROM idempotency_records WHERE operation = 'openCheckout' AND key = 'open-key-00001'`);
      expect(stored.response_body).toBeNull();
      expect(await stockOf(t, s.variantId)).toEqual({ on_hand: 6, reserved: 2 });
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('refuses to open when stock is insufficient, without reserving anything', async () => {
      const draft = await createDraftCheckout(s, { lines: [{ variantId: s.variantId, quantity: 50 }] });
      const res = await s.merchant.post(`/v1/businesses/${s.businessId}/checkouts/${draft.id}/open`, undefined, { idempotencyKey: true, ifMatch: 1 });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('STOCK_CHANGED');
      expect((await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [draft.id])).status).toBe('DRAFT');
    });

    it('reports a catalog price change instead of silently using another price', async () => {
      const draft = await createDraftCheckout(s, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      await t.db.exec(`UPDATE product_variants SET price_minor = 5000 WHERE id = $1`, [s.variantId]);
      try {
        const res = await s.merchant.post(`/v1/businesses/${s.businessId}/checkouts/${draft.id}/open`, undefined, { idempotencyKey: true, ifMatch: 1 });
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('PRICE_CHANGED');
        expect(res.body.error.details[0]).toMatchObject({ quotedUnitPriceMinor: 4500, currentUnitPriceMinor: 5000 });
        // Re-saving the draft re-quotes it; then it opens at the new price.
        const edited = await s.merchant.patch(
          `/v1/businesses/${s.businessId}/checkouts/${draft.id}`,
          { branchId: s.branchId, lines: [{ variantId: s.variantId, quantity: 1 }] },
          { ifMatch: 1 },
        );
        expect(edited.body.data.money.totalMinor).toBe(5000);
      } finally {
        await t.db.exec(`UPDATE product_variants SET price_minor = 4500 WHERE id = $1`, [s.variantId]);
      }
    });

    it('rejects a zero total: ZERO_TOTAL_USE_REDEMPTION with no reservation, payment, order or stamp', async () => {
      const free = await createProduct(t.db, { businessId: s.businessId, priceMinor: 0, stock: { branchId: s.branchId, onHand: 3 } });
      const draft = await createDraftCheckout(s, { lines: [{ variantId: free.variantId, quantity: 1 }] });
      expect(draft.money.totalMinor).toBe(0);
      const res = await s.merchant.post(`/v1/businesses/${s.businessId}/checkouts/${draft.id}/open`, undefined, { idempotencyKey: true, ifMatch: 1 });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('ZERO_TOTAL_USE_REDEMPTION');
      expect((await t.db.one(`SELECT count(*)::int AS n FROM inventory_reservations WHERE checkout_id = $1`, [draft.id])).n).toBe(0);
      expect((await t.db.one(`SELECT count(*)::int AS n FROM payment_attempts WHERE checkout_id = $1`, [draft.id])).n).toBe(0);
      expect((await t.db.one(`SELECT count(*)::int AS n FROM orders WHERE checkout_id = $1`, [draft.id])).n).toBe(0);
      expect((await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [draft.id])).status).toBe('DRAFT');
    });

    it('refreshes the link of an unclaimed checkout without extending the reservation', async () => {
      const o = await openCheckoutFor(t, s, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      const before = await t.db.one(`SELECT reservation_expires_at FROM checkouts WHERE id = $1`, [o.checkout.id]);
      const res = await s.merchant.post(`/v1/businesses/${s.businessId}/checkouts/${o.checkout.id}/refresh-link`, undefined, { idempotencyKey: true });
      expect(res.status).toBe(201);
      const fresh = res.body.data.checkoutUrl.split('#')[1];
      expect(fresh).not.toBe(o.token);
      expect(Date.parse(res.body.data.qrExpiresAt)).toBeLessThanOrEqual(Date.parse(res.body.data.checkout.reservationExpiresAt));
      const after = await t.db.one(`SELECT reservation_expires_at FROM checkouts WHERE id = $1`, [o.checkout.id]);
      expect(new Date(after.reservation_expires_at).getTime()).toBe(new Date(before.reservation_expires_at).getTime());
      const anon = t.client();
      const old = await anon.get(`/v1/checkout-links/${o.token}`);
      expect(old.status).toBe(410);
      expect(old.body.error.code).toBe('QR_EXPIRED');
      expect((await anon.get(`/v1/checkout-links/${fresh}`)).status).toBe(200);

      // Once a payer claimed it, the link cannot be swapped under them.
      const customer = await newCustomer(t);
      expect((await claimAs(customer, fresh, res.body.data.checkout.version)).status).toBe(201);
      const again = await s.merchant.post(`/v1/businesses/${s.businessId}/checkouts/${o.checkout.id}/refresh-link`, undefined, { idempotencyKey: true });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('CHECKOUT_ALREADY_CLAIMED');
    });

    it('cannot refresh an expired reservation', async () => {
      const o = await openCheckoutFor(t, s, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      await ageCheckout(t, o.checkout.id, 700);
      const res = await s.merchant.post(`/v1/businesses/${s.businessId}/checkouts/${o.checkout.id}/refresh-link`, undefined, { idempotencyKey: true });
      expect(res.status).toBe(410);
      expect(res.body.error.code).toBe('CHECKOUT_EXPIRED');
    });
  });

  describe('resolveCheckoutLink / claimCheckout / getPayerCheckout', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 50 });
    });

    it('resolves a link anonymously as a non-financial preview', async () => {
      const o = await openCheckoutFor(t, s);
      const res = await t.client().get(`/v1/checkout-links/${o.token}`);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.data).toMatchObject({ claimState: 'UNCLAIMED', businessDisplayName: 'Synthetic Dates Stall (demo)', tokenExpiresAt: o.qrExpiresAt });
      expect(res.body.data.checkout).toMatchObject({ id: o.checkout.id, status: 'OPEN', money: { totalMinor: 9000 }, isSimulated: true });
      expect(res.body.data.checkout.paymentAttemptId).toBeUndefined();
      expect((await t.client().get(`/v1/checkout-links/not-a-real-token`)).status).toBe(404);
    });

    it('binds exactly one payer; reloads are harmless and other claimants are refused without disclosure', async () => {
      const o = await openCheckoutFor(t, s);
      const payer = await newCustomer(t);
      const first = await claimAs(payer, o.token, o.checkout.version);
      expect(first.status).toBe(201);
      expect(first.body.data).toMatchObject({ status: 'OPEN', version: o.checkout.version + 1, loyaltyStatus: 'PENDING_PAYMENT' });
      const row = await t.db.one(`SELECT payer_user_id, payer_guest_session_id FROM checkouts WHERE id = $1`, [o.checkout.id]);
      expect(row).toEqual({ payer_user_id: payer.userId, payer_guest_session_id: null });

      const reload = await claimAs(payer, o.token, o.checkout.version);
      expect(reload.status).toBe(201);
      expect(reload.body.data.version).toBe(o.checkout.version + 1);

      const thief = await newCustomer(t);
      const stolen = await claimAs(thief, o.token, o.checkout.version + 1);
      expect(stolen.status).toBe(409);
      expect(stolen.body.error.code).toBe('CHECKOUT_ALREADY_CLAIMED');
      expect(JSON.stringify(stolen.body)).not.toContain(payer.userId!);
      const view = await thief.get(`/v1/checkout-links/${o.token}`);
      expect(view.body.data.claimState).toBe('CLAIMED_BY_OTHER');
      expect((await thief.get(`/v1/checkouts/${o.checkout.id}`)).status).toBe(404);
      const mine = await payer.get(`/v1/checkouts/${o.checkout.id}`);
      expect(mine.status).toBe(200);
      expect(mine.headers.etag).toBe(`"${o.checkout.version + 1}"`);
      expect((await payer.get(`/v1/checkout-links/${o.token}`)).body.data.claimState).toBe('CLAIMED_BY_YOU');
    });

    it('lets exactly one of several concurrent claimants win', async () => {
      const o = await openCheckoutFor(t, s);
      const clients = [await newCustomer(t), await newCustomer(t), await newGuest(t)];
      const results = await Promise.all(clients.map((c) => claimAs(c, o.token, o.checkout.version)));
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
      const row = await t.db.one(`SELECT num_nonnulls(payer_user_id, payer_guest_session_id) AS n, version FROM checkouts WHERE id = $1`, [o.checkout.id]);
      expect(row).toEqual({ n: 1, version: o.checkout.version + 1 });
    });

    it('binds a guest session, and the bound payer keeps access after the QR link expires', async () => {
      const o = await openCheckoutFor(t, s);
      const guest = await newGuest(t);
      expect((await claimAs(guest, o.token, o.checkout.version)).status).toBe(201);
      const row = await t.db.one(`SELECT payer_user_id, payer_guest_session_id FROM checkouts WHERE id = $1`, [o.checkout.id]);
      expect(row.payer_user_id).toBeNull();
      expect(row.payer_guest_session_id).toBeTruthy();
      await t.db.exec(`UPDATE checkout_links SET expires_at = now() - interval '1 minute' WHERE checkout_id = $1`, [o.checkout.id]);
      expect((await guest.get(`/v1/checkout-links/${o.token}`)).body.data.claimState).toBe('CLAIMED_BY_YOU');
      const other = await t.client().get(`/v1/checkout-links/${o.token}`);
      expect(other.status).toBe(410);
      expect(other.body.error.code).toBe('QR_EXPIRED');
      expect((await guest.get(`/v1/checkouts/${o.checkout.id}`)).status).toBe(200);
    });

    it('requires an explicit confirmation of the current terms', async () => {
      const o = await openCheckoutFor(t, s);
      const c = await newCustomer(t);
      const wrong = await c.post(`/v1/checkout-links/${o.token}/claim`, { acceptedVersion: o.checkout.version, confirmedMerchantAndTotal: false }, { idempotencyKey: true });
      expect(wrong.status).toBe(400);
      const future = await claimAs(c, o.token, o.checkout.version + 5);
      expect(future.status).toBe(412);
      const draftVersion = await claimAs(c, o.token, o.checkout.version - 1);
      expect(draftVersion.status).toBe(412);
      expect((await t.client().post(`/v1/checkout-links/${o.token}/claim`, { acceptedVersion: 2, confirmedMerchantAndTotal: true }, { idempotencyKey: true, noCsrf: true })).status).toBe(403);
    });

    it('refuses to claim an expired QR link', async () => {
      const o = await openCheckoutFor(t, s);
      await t.db.exec(`UPDATE checkout_links SET expires_at = now() - interval '1 minute' WHERE checkout_id = $1`, [o.checkout.id]);
      const res = await claimAs(await newCustomer(t), o.token, o.checkout.version);
      expect(res.status).toBe(410);
      expect(res.body.error.code).toBe('QR_EXPIRED');
    });
  });

  describe('cancelCheckout and expiry', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 10 });
    });

    it('lets the bound payer cancel: holds released, links revoked, checkout.cancelled published', async () => {
      const payer = await newCustomer(t);
      const o = await openAndClaim(t, s, payer, { lines: [{ variantId: s.variantId, quantity: 3 }] });
      expect((await stockOf(t, s.variantId)).reserved).toBe(3);
      expect((await payer.post(`/v1/checkouts/${o.checkout.id}/cancel`, {}, { idempotencyKey: true })).status).toBe(400); // reason required
      const res = await payer.post(`/v1/checkouts/${o.checkout.id}/cancel`, { reason: 'Changed my mind' }, { idempotencyKey: true });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ status: 'CANCELLED', loyaltyStatus: 'INELIGIBLE' });
      expect((await stockOf(t, s.variantId)).reserved).toBe(0);
      expect(await eventsOf(t, 'checkout.cancelled', o.checkout.id)).toHaveLength(1);
      expect((await t.client().get(`/v1/checkout-links/${o.token}`)).status).toBe(410);
      const again = await payer.post(`/v1/checkouts/${o.checkout.id}/cancel`, { reason: 'again' }, { idempotencyKey: true });
      expect(again.status).toBe(201);
      expect(await eventsOf(t, 'checkout.cancelled', o.checkout.id)).toHaveLength(1);
    });

    it('lets authorized staff cancel (audited) and hides the checkout from strangers', async () => {
      const o = await openCheckoutFor(t, s, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      const stranger = await newCustomer(t);
      expect((await stranger.post(`/v1/checkouts/${o.checkout.id}/cancel`, { reason: 'x' }, { idempotencyKey: true })).status).toBe(404);
      const res = await s.merchant.post(`/v1/checkouts/${o.checkout.id}/cancel`, { reason: 'Customer left' }, { idempotencyKey: true });
      expect(res.status).toBe(201);
      const audit = await t.db.one(`SELECT actor_user_id, reason FROM audit_events WHERE action = 'checkout.cancelled' AND resource_id = $1`, [o.checkout.id]);
      expect(audit).toEqual({ actor_user_id: s.owner.id, reason: 'Customer left' });
    });

    it('refuses to cancel a paid checkout', async () => {
      const o = await openCheckoutFor(t, s, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      expect((await payByCash(s, o.checkout)).status).toBe(201);
      const res = await s.merchant.post(`/v1/checkouts/${o.checkout.id}/cancel`, { reason: 'too late' }, { idempotencyKey: true });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CHECKOUT_ALREADY_PAID');
    });

    it('expires OPEN checkouts past their hold: EXPIRED, holds released, checkout.expired published', async () => {
      const o = await openCheckoutFor(t, s, { lines: [{ variantId: s.variantId, quantity: 2 }] });
      const reservedBefore = (await stockOf(t, s.variantId)).reserved;
      await ageCheckout(t, o.checkout.id, 601);
      await t.jobs.runNow(CHECKOUT_EXPIRY_JOB);
      const row = await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [o.checkout.id]);
      expect(row.status).toBe('EXPIRED');
      expect((await stockOf(t, s.variantId)).reserved).toBe(reservedBefore - 2);
      expect(await t.db.query(`SELECT status FROM inventory_reservations WHERE checkout_id = $1`, [o.checkout.id])).toEqual([{ status: 'EXPIRED' }]);
      expect(await eventsOf(t, 'checkout.expired', o.checkout.id)).toHaveLength(1);
      await t.jobs.runNow(CHECKOUT_EXPIRY_JOB);
      expect(await eventsOf(t, 'checkout.expired', o.checkout.id)).toHaveLength(1);
      // Stale UI actions cannot pay an expired checkout.
      const pay = await payByCash(s, { ...o.checkout, version: o.checkout.version });
      expect(pay.status).toBe(410);
      expect(pay.body.error.code).toBe('CHECKOUT_EXPIRED');
    });

    it('lazily expires on read and refuses payment of a checkout whose hold already passed', async () => {
      const payer = await newCustomer(t);
      const o = await openAndClaim(t, s, payer, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      await ageCheckout(t, o.checkout.id, 601);
      const pay = await payByCash(s, o.checkout);
      expect(pay.status).toBe(410);
      const attempt = await payer.post(`/v1/checkouts/${o.checkout.id}/payment-attempts`, { method: 'PROVIDER_CARD', acceptedVersion: o.checkout.version }, { idempotencyKey: true });
      expect(attempt.status).toBe(410);
      const read = await payer.get(`/v1/checkouts/${o.checkout.id}`);
      expect(read.body.data.status).toBe('EXPIRED');
      expect((await t.db.one(`SELECT count(*)::int AS n FROM payment_attempts WHERE checkout_id = $1`, [o.checkout.id])).n).toBe(0);
    });
  });
});
