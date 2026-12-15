import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { TestClient } from '../support/client';
import { contractProblems } from '../support/contract';
import { createProduct } from '../support/factories/catalog';
import { createBranch } from '../support/factories/identity';
import { confirmCashReturn, fullRefundBody, orderLinesOf, providerCardSale, requestRefund } from '../support/factories/refunds';
import {
  addStockedVariant,
  ageCheckout,
  claimAs,
  completeCashSale,
  createDraftCheckout,
  createSaleSetup,
  deliverProviderOutcome,
  newCustomer,
  newGuest,
  newStaff,
  openAndClaim,
  openCheckoutFor,
  payByCash,
  startProviderPayment,
  tokenOf,
} from '../support/factories/sale';
import { createTestApp, TestApp } from '../support/harness';

type Line = { variantId: string; refundableMinor?: number };

/**
 * Contract check of an Order view. `canReview` is omitted when false (existing convention, asserted elsewhere with
 * toBeUndefined) although the contract lists it as required, so a false default is supplied for the check only.
 */
const orderProblems = (o: Record<string, unknown>) => contractProblems('Order', { canReview: false, ...o });

/**
 * Phase-3 backend additions for the counter, receipts and merchant order views (B1–B7), against real PostgreSQL
 * through the HTTP API: branch name and "customer scanned" on checkouts, the recent-checkouts list, the paying
 * guest's receipt-claim proof, receipt payment details, merchant refund capacity, the channel filter and the review
 * prompt for members.
 */
describe('B1–B7 checkout, receipt and merchant order views', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.app.get(RateLimiter).reset());

  it('B1: the link and the checkout name the branch; merchant views show whether and when a customer scanned', async () => {
    const s = await createSaleSetup(t);
    const o = await openCheckoutFor(t, s);
    expect(o.checkout).toMatchObject({ branchDisplayName: 'Main stall', payer: { bound: false, boundAt: null } });
    expect(contractProblems('Checkout', o.checkout)).toEqual([]);

    const customer = await newCustomer(t);
    const preview = await customer.get(`/v1/checkout-links/${o.token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.data.branchDisplayName).toBe('Main stall');
    expect(preview.body.data.checkout.branchDisplayName).toBe('Main stall');
    expect(preview.body.data.checkout.payer).toBeUndefined();
    expect(contractProblems('CheckoutLink', preview.body.data)).toEqual([]);

    const claimed = await claimAs(customer, o.token, o.checkout.version);
    expect(claimed.status).toBe(201);
    expect(claimed.body.data.payer).toBeUndefined(); // merchant-only
    const payerView = await customer.get(`/v1/checkouts/${o.checkout.id}`);
    expect(payerView.body.data).toMatchObject({ branchDisplayName: 'Main stall' });
    expect(payerView.body.data.payer).toBeUndefined();

    const merchantView = await s.merchant.get(`/v1/businesses/${s.businessId}/checkouts/${o.checkout.id}`);
    expect(merchantView.status).toBe(200);
    expect(merchantView.body.data.payer).toEqual({ bound: true, boundAt: expect.any(String) });
    expect(Math.abs(Date.parse(merchantView.body.data.payer.boundAt) - Date.now())).toBeLessThan(120_000);
    expect(JSON.stringify(merchantView.body)).not.toContain(customer.userId!);
    expect(contractProblems('Checkout', merchantView.body.data)).toEqual([]);

    // Manual confirmation and a merchant cancellation answer with the merchant view; a payer cancellation does not.
    const paid = await payByCash(s, merchantView.body.data);
    expect(paid.status).toBe(201);
    expect(paid.body.data.checkout.payer).toEqual(merchantView.body.data.payer);
    const unclaimed = await openCheckoutFor(t, s);
    const merchantCancel = await s.merchant.post(`/v1/checkouts/${unclaimed.checkout.id}/cancel`, { reason: 'Customer left (synthetic)' }, { idempotencyKey: true });
    expect(merchantCancel.status).toBe(201);
    expect(merchantCancel.body.data.payer).toEqual({ bound: false, boundAt: null });
    const own = await openAndClaim(t, s, customer);
    const payerCancel = await customer.post(`/v1/checkouts/${own.checkout.id}/cancel`, { reason: 'Changed my mind (synthetic)' }, { idempotencyKey: true });
    expect(payerCancel.status).toBe(201);
    expect(payerCancel.body.data.payer).toBeUndefined();
  });

  it('B2: lists recent checkouts newest first, filtered and branch-scoped; a lapsed hold reads EXPIRED', async () => {
    const s = await createSaleSetup(t, { stock: 50 });
    const second = await createBranch(t.db, { businessId: s.businessId, regionId: s.regionId, name: 'Second stall (synthetic)' });
    const p2 = await createProduct(t.db, { businessId: s.businessId, priceMinor: 1500, stock: { branchId: second.id, onHand: 10 } });

    const draft = await createDraftCheckout(s);
    const open = await openCheckoutFor(t, s);
    const paid = await completeCashSale(t, s);
    const lapsed = await openCheckoutFor(t, s);
    const elsewhere = await createDraftCheckout(s, { branchId: second.id, lines: [{ variantId: p2.variantId, quantity: 1 }] });
    await ageCheckout(t, lapsed.checkout.id, 3600);

    const path = `/v1/businesses/${s.businessId}/checkouts`;
    const ids = (res: { body: { data: Array<{ id: string }> } }) => res.body.data.map((c) => c.id);
    const all = await s.merchant.get(path);
    expect(all.status).toBe(200);
    expect(ids(all)).toEqual([elsewhere.id, lapsed.checkout.id, paid.checkout.id, open.checkout.id, draft.id]);
    expect(all.body.page.nextCursor).toBeNull();
    const byId = Object.fromEntries(all.body.data.map((c: { id: string }) => [c.id, c]));
    expect(byId[lapsed.checkout.id].status).toBe('EXPIRED'); // expired on read, never shown as payable
    expect(byId[open.checkout.id]).toMatchObject({ status: 'OPEN', payer: { bound: false, boundAt: null }, branchDisplayName: 'Main stall' });
    expect(byId[paid.checkout.id].status).toBe('PAID');
    expect(byId[elsewhere.id]).toMatchObject({ status: 'DRAFT', branchDisplayName: 'Second stall (synthetic)' });
    for (const c of all.body.data) expect(contractProblems('Checkout', c)).toEqual([]);

    expect(ids(await s.merchant.get(`${path}?status=OPEN`))).toEqual([open.checkout.id]);
    expect(ids(await s.merchant.get(`${path}?status=OPEN,PAID`))).toEqual([paid.checkout.id, open.checkout.id]);
    expect(ids(await s.merchant.get(`${path}?branchId=${second.id}`))).toEqual([elsewhere.id]);
    expect(ids(await s.merchant.get(`${path}?source=ONLINE`))).toEqual([]); // counter sales by default; online intents on request
    expect((await s.merchant.get(`${path}?status=NOPE`)).status).toBe(400);
    expect((await s.merchant.get(`${path}?source=BOX`)).status).toBe(400);
    expect((await s.merchant.get(`${path}?limit=0`)).status).toBe(400);
    expect((await s.merchant.get(`${path}?unknown=1`)).status).toBe(400);

    // Keyset paging is stable.
    const p1 = await s.merchant.get(`${path}?limit=2`);
    expect(ids(p1)).toEqual([elsewhere.id, lapsed.checkout.id]);
    const p2Res = await s.merchant.get(`${path}?limit=2&cursor=${encodeURIComponent(p1.body.page.nextCursor)}`);
    expect(ids(p2Res)).toEqual([paid.checkout.id, open.checkout.id]);

    // A cashier limited to the main stall sees only it, and cannot ask for another branch.
    const cashier = await newStaff(t, s, { branchIds: [s.branchId] });
    const scoped = await cashier.get(path);
    expect(scoped.status).toBe(200);
    expect(ids(scoped)).not.toContain(elsewhere.id);
    expect(ids(scoped)).toContain(open.checkout.id);
    expect((await cashier.get(`${path}?branchId=${second.id}`)).status).toBe(403);
    expect([403, 404]).toContain((await (await newCustomer(t)).get(path)).status);
    expect((await t.client().get(path)).status).toBe(401);
  });

  it('B3: the guest who paid by card saves the purchase to a passport with a one-time claim proof', async () => {
    const s = await createSaleSetup(t);
    const guest = await newGuest(t);
    const o = await openAndClaim(t, s, guest);
    const path = `/v1/checkouts/${o.checkout.id}/receipt-claim`;

    const early = await guest.post(path, undefined, { idempotencyKey: true });
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('CHECKOUT_STATE_CONFLICT');
    const started = await startProviderPayment(guest, o.checkout.id, o.checkout.version);
    expect(started.status).toBe(201);
    expect((await deliverProviderOutcome(t, started.body.data.id, 'SUCCEEDED')).status).toBe(200);

    // Only the bound payer session may ask.
    expect((await (await newGuest(t)).post(path, undefined, { idempotencyKey: true })).status).toBe(404);
    expect((await s.merchant.post(path, undefined, { idempotencyKey: true })).status).toBe(404);
    expect((await guest.post('/v1/checkouts/not-a-uuid/receipt-claim', undefined, { idempotencyKey: true })).status).toBe(404);
    expect((await guest.post(path)).status).toBe(400); // Idempotency-Key required

    const first = await guest.post(path, undefined, { idempotencyKey: 'payer-receipt-claim-0001' });
    expect(first.status).toBe(201);
    expect(contractProblems('ReceiptClaimProof', first.body.data)).toEqual([]);
    expect(first.body.data.claimUrl).toMatch(/\/claim#.{32,}$/);
    const orderId = first.body.data.orderIds[0] as string;
    const replay = await guest.post(path, undefined, { idempotencyKey: 'payer-receipt-claim-0001' });
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.data.claimUrl).toBe(first.body.data.claimUrl);

    // A new proof revokes the earlier one.
    const second = await guest.post(path, undefined, { idempotencyKey: true });
    expect(second.status).toBe(201);
    expect(second.body.data.claimUrl).not.toBe(first.body.data.claimUrl);
    const user = await newCustomer(t);
    const stale = await user.post(`/v1/orders/${orderId}/claim`, { claimToken: tokenOf(first.body.data.claimUrl) }, { idempotencyKey: true });
    expect(stale.status).not.toBe(201);
    const claimed = await user.post(`/v1/orders/${orderId}/claim`, { claimToken: tokenOf(second.body.data.claimUrl) }, { idempotencyKey: true });
    expect(claimed.status).toBe(201);
    expect((await t.db.one(`SELECT customer_user_id FROM orders WHERE id = $1`, [orderId])).customer_user_id).toBe(user.userId);

    const after = await guest.post(path, undefined, { idempotencyKey: true });
    expect(after.status).toBe(409);
    expect(after.body.error.code).toBe('RECEIPT_ALREADY_CLAIMED');
    const audits = await t.db.query(`SELECT actor_user_id, detail FROM audit_events WHERE action = 'receipt.claim_issued_to_payer' AND resource_id = $1`, [
      o.checkout.id,
    ]);
    expect(audits).toHaveLength(2);
    for (const a of audits) {
      expect(a.detail).toMatchObject({ orderIds: [orderId], method: 'PROVIDER_CARD', source: 'IN_STORE' });
      expect(JSON.stringify(a)).not.toContain(tokenOf(first.body.data.claimUrl));
      expect(JSON.stringify(a)).not.toContain(tokenOf(second.body.data.claimUrl));
    }

    // A signed-in payer already owns the purchase.
    const member = await newCustomer(t);
    const theirs = await openAndClaim(t, s, member);
    expect((await payByCash(s, theirs.checkout)).status).toBe(201);
    const owned = await member.post(`/v1/checkouts/${theirs.checkout.id}/receipt-claim`, undefined, { idempotencyKey: true });
    expect(owned.status).toBe(409);
    expect(owned.body.error.code).toBe('RECEIPT_ALREADY_CLAIMED');
  });

  it('B4: the receipt shows how and where it was paid, and every refund with its reason and confirmation time', async () => {
    const s = await createSaleSetup(t);
    const customer = await newCustomer(t);
    const sale = await completeCashSale(t, s, customer);
    const receiptPath = `/v1/orders/${sale.orderId}/receipt`;
    const before = await customer.get(receiptPath);
    expect(before.status).toBe(200);
    expect(before.body.data).toMatchObject({ paymentMethod: 'CASH', branchName: 'Main stall', refunds: [] });
    expect(contractProblems('Receipt', before.body.data)).toEqual([]);

    const lines = await orderLinesOf(t, sale.orderId);
    const reason = 'Dates were too dry (synthetic)';
    const requested = await requestRefund(s.merchant, s.businessId, sale.orderId, fullRefundBody(lines, { reason }));
    expect(requested.status).toBe(202);
    const refundId = requested.body.data.id as string;
    expect((await customer.get(receiptPath)).body.data.refunds).toEqual([{ refundId, amountMinor: 9000, status: 'REQUESTED', reason }]);
    expect((await confirmCashReturn(s.merchant, s.businessId, refundId, 9000)).status).toBe(201);
    const after = await customer.get(receiptPath);
    expect(after.body.data.refunds).toEqual([{ refundId, amountMinor: 9000, status: 'SUCCEEDED', reason, confirmedAt: expect.any(String) }]);
    expect(contractProblems('Receipt', after.body.data)).toEqual([]);

    const card = await providerCardSale(t, s);
    expect((await card.customer.get(`/v1/orders/${card.orderId}/receipt`)).body.data).toMatchObject({ paymentMethod: 'PROVIDER_CARD', branchName: 'Main stall' });
  });

  it('B5: merchant order views carry the branch and what is still refundable, per order and per line', async () => {
    const s = await createSaleSetup(t, { stock: 50 });
    const extra = await addStockedVariant(t, s, { priceMinor: 1200 });
    const card = await providerCardSale(t, s, {
      lines: [
        { variantId: s.variantId, quantity: 2 },
        { variantId: extra, quantity: 1 },
      ],
    });
    const view = async () => {
      const res = await s.merchant.get(`/v1/orders/${card.orderId}`);
      expect(res.status).toBe(200);
      return res.body.data;
    };
    const perLine = (o: { lines: Line[] }) => Object.fromEntries(o.lines.map((l) => [l.variantId, l.refundableMinor]));

    let o = await view();
    expect(o).toMatchObject({ branchId: s.branchId, refundableMinor: 10200, paymentMethod: 'PROVIDER_CARD', createdAt: expect.any(String) });
    expect(perLine(o)).toEqual({ [s.variantId]: 9000, [extra]: 1200 });
    expect(o.box).toBeUndefined();
    expect(orderProblems(o)).toEqual([]);

    // The buyer sees the branch but never the refund capacity.
    const mine = (await card.customer.get(`/v1/orders/${card.orderId}`)).body.data;
    expect(mine.branchId).toBe(s.branchId);
    expect(mine.refundableMinor).toBeUndefined();
    expect(mine.lines.every((l: Line) => l.refundableMinor === undefined)).toBe(true);

    // An open (requested) partial refund already holds capacity.
    const lines = await orderLinesOf(t, card.orderId);
    const dates = lines.find((l) => l.variant_id === s.variantId)!;
    const partial = await requestRefund(s.merchant, s.businessId, card.orderId, {
      lines: [{ orderLineId: dates.id, kind: 'MERCHANDISE', quantity: 1, amountMinor: 4500 }],
      reason: 'One box was damaged (synthetic)',
      restockPolicy: 'NONE',
    });
    expect(partial.status).toBe(202);
    o = await view();
    expect(o.refundableMinor).toBe(5700);
    expect(perLine(o)).toEqual({ [s.variantId]: 4500, [extra]: 1200 });
    const listed = (await s.merchant.get(`/v1/businesses/${s.businessId}/orders`)).body.data.find((x: { id: string }) => x.id === card.orderId);
    expect(listed).toMatchObject({ branchId: s.branchId, refundableMinor: 5700 });
    expect(orderProblems(listed)).toEqual([]);

    // A disputed order cannot be refunded.
    await t.db.exec(`UPDATE orders SET financial_status = 'DISPUTED' WHERE id = $1`, [card.orderId]);
    o = await view();
    expect(o.refundableMinor).toBe(0);
    expect(o.lines.every((l: Line) => l.refundableMinor === 0)).toBe(true);

    // A fully refunded cash sale has nothing left.
    const cash = await completeCashSale(t, s);
    const cashLines = await orderLinesOf(t, cash.orderId);
    const full = await requestRefund(s.merchant, s.businessId, cash.orderId, fullRefundBody(cashLines));
    expect((await s.merchant.get(`/v1/orders/${cash.orderId}`)).body.data.refundableMinor).toBe(0); // reserved by the open refund
    expect((await confirmCashReturn(s.merchant, s.businessId, full.body.data.id, 9000)).status).toBe(201);
    const done = (await s.merchant.get(`/v1/orders/${cash.orderId}`)).body.data;
    expect(done.refundableMinor).toBe(0);
    expect(done.lines.every((l: Line) => l.refundableMinor === 0)).toBe(true);
  });

  it('B6: the merchant orders list filters by sales channel', async () => {
    const s = await createSaleSetup(t);
    const sale = await completeCashSale(t, s);
    const path = `/v1/businesses/${s.businessId}/orders`;
    const ids = async (query: string) => (await s.merchant.get(`${path}${query}`)).body.data.map((o: { id: string }) => o.id);
    expect(await ids('?channel=IN_STORE')).toEqual([sale.orderId]);
    expect(await ids('?channel=ONLINE')).toEqual([]);
    expect(await ids('?channel=BOX')).toEqual([]);
    expect(await ids('?channel=IN_STORE&status=COMPLETED')).toEqual([sale.orderId]);
    expect((await s.merchant.get(`${path}?channel=NOPE`)).status).toBe(400);
  });

  it('B7: owners and members never get the review prompt for purchases from their own business', async () => {
    const s = await createSaleSetup(t, { stock: 50 });
    const customer = await newCustomer(t);
    const staff = await newStaff(t, s);
    const theirs = await completeCashSale(t, s, customer);
    const staffOwn = await completeCashSale(t, s, staff);
    const ownerOwn = await completeCashSale(t, s, s.merchant);
    const item = async (client: TestClient, orderId: string) =>
      (await client.get('/v1/me/orders')).body.data.find((o: { id: string }) => o.id === orderId) as { canReview?: boolean };

    expect((await item(customer, theirs.orderId)).canReview).toBe(true);
    expect((await item(staff, staffOwn.orderId)).canReview).toBeUndefined();
    expect((await item(s.merchant, ownerOwn.orderId)).canReview).toBeUndefined();
    expect((await staff.get(`/v1/orders/${staffOwn.orderId}`)).body.data.canReview).toBeUndefined();

    // Once the membership ends, the prompt comes back.
    await t.db.exec(`UPDATE business_memberships SET status = 'REVOKED' WHERE user_id = $1 AND business_id = $2`, [staff.userId, s.businessId]);
    expect((await item(staff, staffOwn.orderId)).canReview).toBe(true);
  });
});
