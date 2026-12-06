import { randomUUID } from 'node:crypto';
import { Actor } from '../../src/core/security/actor';
import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { CHECKOUT_EXPIRY_JOB } from '../../src/features/airpay/checkouts.service';
import { RefundsService } from '../../src/features/refunds/refunds.service';
import { TestClient } from '../support/client';
import { addMember, addRegionMember, createBranch, createUser } from '../support/factories/identity';
import {
  confirmCashReturn,
  confirmManualReturn,
  deliverRefundOutcome,
  fullRefundBody,
  makeAuthStale,
  onHand,
  orderLinesOf,
  providerCardSale,
  refundReferenceOf,
  refundRow,
  requestRefund,
  saleState,
  syncProviderRefunds,
} from '../support/factories/refunds';
import {
  addStockedVariant,
  ageCheckout,
  completeCashSale,
  createSaleSetup,
  deliverProviderOutcome,
  deliverWebhook,
  eventsOf,
  newCustomer,
  newStaff,
  openAndClaim,
  payByCash,
  SaleSetup,
  simulator,
  simulatorWebhook,
  startProviderPayment,
} from '../support/factories/sale';
import { createTestApp, TestApp } from '../support/harness';

async function count(t: TestApp, sql: string, params: unknown[]) {
  return (await t.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM (${sql}) x`, params)).n;
}

describe('BE-020 cancellations, refunds and compensation', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.app.get(RateLimiter).reset());

  async function newMember(s: SaleSetup, role: 'MANAGER' | 'STAFF', permissions: string[], branchIds?: string[]): Promise<TestClient> {
    const u = await createUser(t.db, { displayName: 'Team member (synthetic)' });
    await addMember(t.db, { businessId: s.businessId, userId: u.id, role, permissions, allBranches: !branchIds, branchIds });
    return t.client().actAs(u.id);
  }

  const providerEventStatus = async (eventId: string) => (await t.db.one(`SELECT status FROM provider_events WHERE event_id = $1`, [eventId])).status;

  describe('merchant-confirmed (cash / terminal) refunds', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 200 });
    });

    it('refunds a cash sale in full: the request reserves, only the merchant confirmation completes it', async () => {
      const customer = await newCustomer(t);
      const sale = await completeCashSale(t, s, customer);
      const lines = await orderLinesOf(t, sale.orderId);
      expect(lines).toHaveLength(1);
      const before = await saleState(t, sale.orderId);
      expect(before).toMatchObject({ order_status: 'COMPLETED', financial_status: 'PAID', attempt_status: 'SUCCEEDED', checkout_status: 'PAID' });
      const stock = await onHand(t, s.branchId, s.variantId);

      const res = await requestRefund(s.merchant, s.businessId, sale.orderId, fullRefundBody(lines), { idempotencyKey: 'refund-full-cash-0001' });
      expect(res.status).toBe(202);
      expect(res.body.data).toMatchObject({ orderId: sale.orderId, amountMinor: 9000, status: 'REQUESTED', scope: 'ORDER' });
      expect(res.body.data.confirmedAt).toBeUndefined();
      const refundId = res.body.data.id as string;
      // A request is not money returned.
      expect(await saleState(t, sale.orderId)).toMatchObject({ financial_status: 'REFUND_PENDING', attempt_status: 'REFUND_PENDING', checkout_status: 'PAID', order_status: 'COMPLETED' });
      expect(await eventsOf(t, 'refund.succeeded', refundId)).toHaveLength(0);
      const stored = await t.db.query(`SELECT order_line_id, kind, quantity, amount_minor FROM refund_lines WHERE refund_id = $1`, [refundId]);
      expect(stored).toEqual([{ order_line_id: lines[0].id, kind: 'MERCHANDISE', quantity: 2, amount_minor: 9000 }]);
      const requested = await t.db.one(`SELECT actor_user_id, detail FROM audit_events WHERE action = 'refund.requested' AND resource_id = $1`, [refundId]);
      expect(requested.actor_user_id).toBe(s.owner.id);
      expect(requested.detail).toMatchObject({ channel: 'MERCHANT_RETURN', amountMinor: 9000, restockPolicy: 'NONE' });

      const replay = await requestRefund(s.merchant, s.businessId, sale.orderId, fullRefundBody(lines), { idempotencyKey: 'refund-full-cash-0001' });
      expect(replay.status).toBe(202);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.id).toBe(refundId);
      expect((await customer.get(`/v1/refunds/${refundId}`)).body.data).toMatchObject({ id: refundId, status: 'REQUESTED' });

      const confirmed = await confirmCashReturn(s.merchant, s.businessId, refundId, 9000, { idempotencyKey: 'refund-confirm-0001' });
      expect(confirmed.status).toBe(201);
      expect(confirmed.body.data).toMatchObject({ id: refundId, status: 'SUCCEEDED', amountMinor: 9000 });
      expect(confirmed.body.data.confirmedAt).toEqual(expect.any(String));
      const again = await confirmCashReturn(s.merchant, s.businessId, refundId, 9000, { idempotencyKey: 'refund-confirm-0001' });
      expect(again.status).toBe(201);
      expect(again.headers['idempotent-replayed']).toBe('true');

      // Money state: refunded; the checkout stays PAID and fulfillment is not rewritten.
      expect(await saleState(t, sale.orderId)).toEqual({ ...before, financial_status: 'REFUNDED', attempt_status: 'REFUNDED' });
      const row = await refundRow(t, refundId);
      expect(row).toMatchObject({ status: 'SUCCEEDED', manual_return_confirmed_by: s.owner.id, provider_reference: null });
      const events = await eventsOf(t, 'refund.succeeded', refundId);
      expect(events).toHaveLength(1);
      expect(events[0].payload).toEqual({
        refundId,
        orderId: sale.orderId,
        businessId: s.businessId,
        regionId: s.regionId,
        customerUserId: customer.userId,
        amountMinor: 9000,
        remainingEligibleMerchandiseMinor: 0,
        fullyRefunded: true,
      });
      const audit = await t.db.one(`SELECT actor_user_id, detail FROM audit_events WHERE action = 'refund.manual_return_confirmed' AND resource_id = $1`, [refundId]);
      expect(audit.actor_user_id).toBe(s.owner.id);
      expect(audit.detail).toMatchObject({ assurance: 'MERCHANT_CONFIRMED', method: 'CASH', source: 'MANUAL', amountMinor: 9000, fullyRefunded: true });
      expect(await onHand(t, s.branchId, s.variantId)).toBe(stock); // no restock without a resaleable-return decision

      const twice = await confirmCashReturn(s.merchant, s.businessId, refundId, 9000);
      expect(twice.status).toBe(409);
      expect(twice.body.error.code).toBe('REFUND_ALREADY_CONFIRMED');
      const more = await requestRefund(s.merchant, s.businessId, sale.orderId, {
        lines: [{ orderLineId: lines[0].id, kind: 'MERCHANDISE', amountMinor: 1 }],
        reason: 'Goodwill (synthetic)',
        restockPolicy: 'NONE',
      });
      expect(more.status).toBe(409);
      expect(await eventsOf(t, 'refund.succeeded', refundId)).toHaveLength(1);
      // The receipt lists the refund.
      expect((await customer.get(`/v1/orders/${sale.orderId}`)).status).toBe(200);
    });

    it('allocates by line, quantity and money; pending refunds reserve capacity; validation errors', async () => {
      const second = await addStockedVariant(t, s, { priceMinor: 1200, stock: 50 });
      const customer = await newCustomer(t);
      const sale = await completeCashSale(t, s, customer, {
        lines: [
          { variantId: s.variantId, quantity: 3 },
          { variantId: second, quantity: 1 },
        ],
      });
      const lines = await orderLinesOf(t, sale.orderId);
      const a = lines.find((l) => l.variant_id === s.variantId)!;
      const b = lines.find((l) => l.variant_id === second)!;
      expect(a).toMatchObject({ quantity: 3, paid_minor: 13500 });

      const first = await requestRefund(s.merchant, s.businessId, sale.orderId, {
        lines: [{ orderLineId: a.id, kind: 'MERCHANDISE', quantity: 1, amountMinor: 4500 }],
        reason: 'One box damaged (synthetic)',
        restockPolicy: 'NONE',
      });
      expect(first.status).toBe(202);
      const tooMuch = await requestRefund(s.merchant, s.businessId, sale.orderId, {
        lines: [{ orderLineId: a.id, kind: 'MERCHANDISE', quantity: 1, amountMinor: 4501 }],
        reason: 'Over the unit share',
        restockPolicy: 'NONE',
      });
      expect(tooMuch.status).toBe(409);
      expect(tooMuch.body.error.code).toBe('REFUND_AMOUNT_EXCEEDED');
      // The open refund holds one unit: only two remain.
      const tooMany = await requestRefund(s.merchant, s.businessId, sale.orderId, {
        lines: [{ orderLineId: a.id, kind: 'MERCHANDISE', quantity: 3, amountMinor: 100 }],
        reason: 'More than purchased',
        restockPolicy: 'NONE',
      });
      expect(tooMany.status).toBe(409);
      expect(tooMany.body.error.code).toBe('REFUND_QUANTITY_EXCEEDED');
      expect(tooMany.body.error.details).toEqual([{ field: 'lines.0.quantity', orderLineId: a.id, refundableQuantity: 2 }]);

      const other = await completeCashSale(t, s, customer);
      const foreign = (await orderLinesOf(t, other.orderId))[0];
      const bad = async (body: unknown) => s.merchant.post(`/v1/businesses/${s.businessId}/orders/${sale.orderId}/refunds`, body, { idempotencyKey: true });
      const unknown = await bad({ lines: [{ orderLineId: foreign.id, kind: 'MERCHANDISE', amountMinor: 100 }], reason: 'Wrong order line', restockPolicy: 'NONE' });
      expect(unknown.status).toBe(422);
      expect(unknown.body.error.code).toBe('INVALID_REFUND_LINE');
      expect((await bad({ lines: [], reason: 'No lines', restockPolicy: 'NONE' })).status).toBe(400);
      expect((await bad({ lines: [{ orderLineId: b.id, kind: 'DELIVERY', amountMinor: 100 }], reason: 'Delivery with a line', restockPolicy: 'NONE' })).status).toBe(400);
      expect((await bad({ lines: [{ kind: 'MERCHANDISE', amountMinor: 100 }], reason: 'No line id', restockPolicy: 'NONE' })).status).toBe(400);
      expect((await bad({ lines: [{ orderLineId: b.id, kind: 'MERCHANDISE', amountMinor: 100 }], reason: 'x', restockPolicy: 'NONE' })).status).toBe(400);
      expect((await bad({ lines: [{ orderLineId: b.id, kind: 'MERCHANDISE', amountMinor: 100 }], reason: 'Extra field', restockPolicy: 'NONE', refundAll: true })).status).toBe(400);
      expect((await bad({ lines: [{ kind: 'DELIVERY', amountMinor: 1 }], reason: 'No delivery was charged', restockPolicy: 'NONE' })).status).toBe(409);
      const restockless = await bad({ lines: [{ orderLineId: b.id, kind: 'MERCHANDISE', amountMinor: 600 }], reason: 'Price adjustment', restockPolicy: 'RESTOCK' });
      expect(restockless.status).toBe(422);
      expect(restockless.body.error.code).toBe('RESTOCK_REQUIRES_QUANTITY');
      const missingKey = await s.merchant.post(`/v1/businesses/${s.businessId}/orders/${sale.orderId}/refunds`, {
        lines: [{ orderLineId: b.id, kind: 'MERCHANDISE', amountMinor: 100 }],
        reason: 'No idempotency key',
        restockPolicy: 'NONE',
      });
      expect(missingKey.status).toBe(400);
      expect(await count(t, `SELECT 1 FROM refunds WHERE order_id = $1`, [sale.orderId])).toBe(1);

      // Confirmation must match the reserved amount and record the cash hand-back.
      const refundId = first.body.data.id;
      const mismatch = await confirmCashReturn(s.merchant, s.businessId, refundId, 4400);
      expect(mismatch.status).toBe(422);
      expect(mismatch.body.error.code).toBe('RETURNED_AMOUNT_MISMATCH');
      const unconfirmed = await confirmManualReturn(s.merchant, s.businessId, refundId, { returnedMinor: 4500, reason: 'Cash back' });
      expect(unconfirmed.status).toBe(422);
      expect(unconfirmed.body.error.code).toBe('CASH_RETURN_UNCONFIRMED');
      expect((await confirmCashReturn(s.merchant, s.businessId, refundId, 4500)).status).toBe(201);
      expect(await saleState(t, sale.orderId)).toMatchObject({ financial_status: 'PARTIALLY_REFUNDED', attempt_status: 'PARTIALLY_REFUNDED', checkout_status: 'PAID' });
      const [evt] = await eventsOf(t, 'refund.succeeded', refundId);
      expect(evt.payload).toMatchObject({ amountMinor: 4500, remainingEligibleMerchandiseMinor: 13500 + 1200 - 4500, fullyRefunded: false });

      // The remaining units of line A are refundable with the rounding remainder (13500 - 4500 = 9000 for 2 units).
      const rest = await requestRefund(s.merchant, s.businessId, sale.orderId, {
        lines: [
          { orderLineId: a.id, kind: 'MERCHANDISE', quantity: 2, amountMinor: 9000 },
          { orderLineId: b.id, kind: 'MERCHANDISE', quantity: 1, amountMinor: 1200 },
        ],
        reason: 'Remaining goods returned',
        restockPolicy: 'NONE',
      });
      expect(rest.status).toBe(202);
      expect((await confirmCashReturn(s.merchant, s.businessId, rest.body.data.id, 10200)).status).toBe(201);
      expect(await saleState(t, sale.orderId)).toMatchObject({ financial_status: 'REFUNDED', attempt_status: 'REFUNDED' });
      expect((await eventsOf(t, 'refund.succeeded', rest.body.data.id))[0].payload).toMatchObject({ remainingEligibleMerchandiseMinor: 0, fullyRefunded: true });
    });

    it('serializes concurrent requests: different keys yield one refund, the same key yields one refund and a replay', async () => {
      const sale = await completeCashSale(t, s, await newCustomer(t));
      const body = fullRefundBody(await orderLinesOf(t, sale.orderId));
      const raced = await Promise.all([requestRefund(s.merchant, s.businessId, sale.orderId, body), requestRefund(s.merchant, s.businessId, sale.orderId, body)]);
      expect(raced.map((r) => r.status).sort()).toEqual([202, 409]);
      expect(await count(t, `SELECT 1 FROM refunds WHERE order_id = $1`, [sale.orderId])).toBe(1);

      const sale2 = await completeCashSale(t, s, await newCustomer(t));
      const body2 = fullRefundBody(await orderLinesOf(t, sale2.orderId));
      const same = await Promise.all([
        requestRefund(s.merchant, s.businessId, sale2.orderId, body2, { idempotencyKey: 'refund-double-submit-01' }),
        requestRefund(s.merchant, s.businessId, sale2.orderId, body2, { idempotencyKey: 'refund-double-submit-01' }),
      ]);
      expect(same.map((r) => r.status)).toEqual([202, 202]);
      expect(same[0].body.data.id).toBe(same[1].body.data.id);
      expect(same.filter((r) => r.headers['idempotent-replayed'] === 'true')).toHaveLength(1);
      expect(await count(t, `SELECT 1 FROM refunds WHERE order_id = $1`, [sale2.orderId])).toBe(1);

      // Concurrent confirmations complete the refund once.
      const refundId = same[0].body.data.id;
      const confirms = await Promise.all([confirmCashReturn(s.merchant, s.businessId, refundId, 9000), confirmCashReturn(s.merchant, s.businessId, refundId, 9000)]);
      expect(confirms.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await eventsOf(t, 'refund.succeeded', refundId)).toHaveLength(1);
    });

    it('enforces refunds.request with branch scope, refunds.confirm_manual with recent authentication, and refund visibility', async () => {
      const customer = await newCustomer(t);
      const sale = await completeCashSale(t, s, customer);
      const body = fullRefundBody(await orderLinesOf(t, sale.orderId));
      const otherBranch = await createBranch(t.db, { businessId: s.businessId, regionId: s.regionId, name: 'Second stall' });

      const reader = await newStaff(t, s, { permissions: ['refunds.read'] });
      expect((await requestRefund(reader, s.businessId, sale.orderId, body)).status).toBe(403);
      const elsewhere = await newMember(s, 'MANAGER', ['refunds.request', 'refunds.confirm_manual'], [otherBranch.id]);
      expect((await requestRefund(elsewhere, s.businessId, sale.orderId, body)).status).toBe(403);
      const stranger = await newCustomer(t);
      expect((await requestRefund(stranger, s.businessId, sale.orderId, body)).status).toBe(404);
      const foreignSetup = await createSaleSetup(t);
      expect((await requestRefund(foreignSetup.merchant, foreignSetup.businessId, sale.orderId, body)).status).toBe(404);
      expect(await count(t, `SELECT 1 FROM refunds WHERE order_id = $1`, [sale.orderId])).toBe(0);

      const requester = await newMember(s, 'MANAGER', ['refunds.request']);
      const res = await requestRefund(requester, s.businessId, sale.orderId, body);
      expect(res.status).toBe(202);
      const refundId = res.body.data.id;

      // Visibility: the customer, staff with refunds.read on the branch; nobody else.
      expect((await customer.get(`/v1/refunds/${refundId}`)).status).toBe(200);
      expect((await reader.get(`/v1/refunds/${refundId}`)).status).toBe(200);
      expect((await stranger.get(`/v1/refunds/${refundId}`)).status).toBe(404);
      expect((await elsewhere.get(`/v1/refunds/${refundId}`)).status).toBe(404);
      expect((await foreignSetup.merchant.get(`/v1/refunds/${refundId}`)).status).toBe(404);
      expect((await customer.get(`/v1/refunds/not-a-uuid`)).status).toBe(404);

      // Confirmation: needs refunds.confirm_manual on the branch and a recent authentication.
      const noConfirm = await confirmCashReturn(requester, s.businessId, refundId, 9000);
      expect(noConfirm.status).toBe(403);
      expect((await confirmCashReturn(elsewhere, s.businessId, refundId, 9000)).status).toBe(403);
      expect((await confirmCashReturn(foreignSetup.merchant, foreignSetup.businessId, refundId, 9000)).status).toBe(404);
      const confirmer = await newMember(s, 'MANAGER', ['refunds.confirm_manual']);
      await makeAuthStale(t, confirmer);
      const stale = await confirmCashReturn(confirmer, s.businessId, refundId, 9000);
      expect(stale.status).toBe(401);
      expect(stale.body.error.code).toBe('RECENT_AUTH_REQUIRED');
      expect((await refundRow(t, refundId)).status).toBe('REQUESTED');
      await t.db.exec(`UPDATE sessions SET authenticated_at = now() WHERE user_id = $1`, [confirmer.userId]);
      const ok = await confirmCashReturn(confirmer, s.businessId, refundId, 9000);
      expect(ok.status).toBe(201);
      expect((await refundRow(t, refundId)).manual_return_confirmed_by).toBe(confirmer.userId);
    });

    it('requires the terminal refund reference for external terminal sales and never claims provider verification', async () => {
      const customer = await newCustomer(t);
      const o = await openAndClaim(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      const paid = await payByCash(s, o.checkout, { method: 'EXTERNAL_CARD', terminalReference: 'TERM-SALE-42 (synthetic)' });
      expect(paid.status).toBe(201);
      const orderId = paid.body.data.checkout.orderIds[0];
      const res = await requestRefund(s.merchant, s.businessId, orderId, fullRefundBody(await orderLinesOf(t, orderId)));
      expect(res.status).toBe(202);
      const refundId = res.body.data.id;
      expect(await refundReferenceOf(t, refundId)).toBeNull(); // never sent to a provider
      const missing = await confirmManualReturn(s.merchant, s.businessId, refundId, { returnedMinor: 4500, cashReturnedConfirmed: true, reason: 'Refunded on the terminal' });
      expect(missing.status).toBe(422);
      expect(missing.body.error.code).toBe('TERMINAL_REFERENCE_REQUIRED');
      const done = await confirmManualReturn(s.merchant, s.businessId, refundId, {
        returnedMinor: 4500,
        terminalRefundReference: 'TERM-RFND-77 (synthetic)',
        reason: 'Refunded on the terminal',
      });
      expect(done.status).toBe(201);
      expect(await refundRow(t, refundId)).toMatchObject({ status: 'SUCCEEDED', manual_return_reference: 'TERM-RFND-77 (synthetic)' });
      const audit = await t.db.one(`SELECT detail FROM audit_events WHERE action = 'refund.manual_return_confirmed' AND resource_id = $1`, [refundId]);
      expect(audit.detail).toMatchObject({ assurance: 'MERCHANT_CONFIRMED', method: 'EXTERNAL_CARD', terminalRefundReference: 'TERM-RFND-77 (synthetic)' });
      const attempt = await t.db.one(`SELECT status, assurance FROM payment_attempts WHERE checkout_id = $1`, [o.checkout.id]);
      expect(attempt).toEqual({ status: 'REFUNDED', assurance: 'MERCHANT_CONFIRMED' });
    });

    it('restocks only lines explicitly declared resaleable (RESTOCK now, INSPECT later), once', async () => {
      const customer = await newCustomer(t);
      const restock = await completeCashSale(t, s, customer);
      const stock0 = await onHand(t, s.branchId, s.variantId);
      const r1 = await requestRefund(s.merchant, s.businessId, restock.orderId, fullRefundBody(await orderLinesOf(t, restock.orderId), { restockPolicy: 'RESTOCK' }));
      expect(r1.status).toBe(202);
      expect(await onHand(t, s.branchId, s.variantId)).toBe(stock0); // not before the return is confirmed
      expect((await confirmCashReturn(s.merchant, s.businessId, r1.body.data.id, 9000)).status).toBe(201);
      expect(await onHand(t, s.branchId, s.variantId)).toBe(stock0 + 2);
      const [line] = await t.db.query(`SELECT id FROM refund_lines WHERE refund_id = $1`, [r1.body.data.id]);
      const movement = await t.db.one(`SELECT kind, quantity_delta FROM inventory_movements WHERE source_key = $1`, [`refund:${line.id}`]);
      expect(movement).toEqual({ kind: 'RETURN', quantity_delta: 2 });

      const none = await completeCashSale(t, s, customer);
      const stock1 = await onHand(t, s.branchId, s.variantId);
      const r2 = await requestRefund(s.merchant, s.businessId, none.orderId, fullRefundBody(await orderLinesOf(t, none.orderId), { restockPolicy: 'NONE' }));
      expect((await confirmCashReturn(s.merchant, s.businessId, r2.body.data.id, 9000)).status).toBe(201);
      expect(await onHand(t, s.branchId, s.variantId)).toBe(stock1);

      const inspect = await completeCashSale(t, s, customer);
      const stock2 = await onHand(t, s.branchId, s.variantId);
      const r3 = await requestRefund(s.merchant, s.businessId, inspect.orderId, fullRefundBody(await orderLinesOf(t, inspect.orderId), { restockPolicy: 'INSPECT' }));
      const refunds = t.app.get(RefundsService);
      const owner: Actor = { requestId: 'test-inspection', userSession: null, guestSession: null, user: { id: s.owner.id, displayName: 'Owner', locale: 'en', status: 'ACTIVE' } };
      await expect(refunds.recordReturnDecision(owner, s.businessId, r3.body.data.id, [{ refundLineId: randomUUID(), resaleable: true }])).rejects.toMatchObject({
        code: 'REFUND_NOT_CONFIRMED',
      });
      expect((await confirmCashReturn(s.merchant, s.businessId, r3.body.data.id, 9000)).status).toBe(201);
      expect(await onHand(t, s.branchId, s.variantId)).toBe(stock2);
      const [inspected] = await t.db.query(`SELECT id FROM refund_lines WHERE refund_id = $1`, [r3.body.data.id]);
      expect(await refunds.recordReturnDecision(owner, s.businessId, r3.body.data.id, [{ refundLineId: inspected.id, resaleable: true }])).toEqual({
        restockedRefundLineIds: [inspected.id],
      });
      await refunds.recordReturnDecision(owner, s.businessId, r3.body.data.id, [{ refundLineId: inspected.id, resaleable: true }]);
      expect(await onHand(t, s.branchId, s.variantId)).toBe(stock2 + 2); // repeated decision never restocks twice
      await expect(refunds.recordReturnDecision(owner, s.businessId, r2.body.data.id, [{ refundLineId: inspected.id, resaleable: true }])).rejects.toMatchObject({
        code: 'RETURN_DECISION_NOT_EXPECTED',
      });
    });
  });

  describe('loyalty reversal and retained reviews (end to end through the outbox)', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 100, passportProgram: true });
    });
    const stampsOf = (orderId: string) => t.db.query(`SELECT * FROM stamps WHERE order_id = $1`, [orderId]);

    it('keeps the stamp on a partial refund with positive eligible value and reverses it on a full refund; the customer is notified', async () => {
      const customer = await newCustomer(t);
      const sale = await completeCashSale(t, s, customer);
      await t.drainOutbox();
      const [stamp] = await stampsOf(sale.orderId);
      expect(stamp).toMatchObject({ status: 'ACTIVE', user_id: customer.userId });
      const [line] = await orderLinesOf(t, sale.orderId);

      const partial = await requestRefund(s.merchant, s.businessId, sale.orderId, {
        lines: [{ orderLineId: line.id, kind: 'MERCHANDISE', quantity: 1, amountMinor: 4500 }],
        reason: 'One box returned (synthetic)',
        restockPolicy: 'NONE',
      });
      await t.drainOutbox();
      expect((await stampsOf(sale.orderId))[0].status).toBe('ACTIVE'); // a pending refund changes nothing
      expect((await confirmCashReturn(s.merchant, s.businessId, partial.body.data.id, 4500)).status).toBe(201);
      await t.drainOutbox();
      expect((await stampsOf(sale.orderId))[0].status).toBe('ACTIVE');
      expect(await eventsOf(t, 'passport.stamp.reversed')).toHaveLength(0);
      const notices = await t.db.query(`SELECT template_key, payload FROM notifications WHERE user_id = $1 AND template_key = 'refund.succeeded'`, [customer.userId]);
      expect(notices).toHaveLength(1);
      expect(notices[0].payload.body).toContain('45.00');

      const full = await requestRefund(s.merchant, s.businessId, sale.orderId, {
        lines: [{ orderLineId: line.id, kind: 'MERCHANDISE', quantity: 1, amountMinor: 4500 }],
        reason: 'Second box returned (synthetic)',
        restockPolicy: 'NONE',
      });
      expect((await confirmCashReturn(s.merchant, s.businessId, full.body.data.id, 4500)).status).toBe(201);
      await t.drainOutbox();
      const after = await stampsOf(sale.orderId);
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({ id: stamp.id, status: 'REVERSED' });
      expect(await t.db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND template_key = 'refund.succeeded'`, [customer.userId])).toHaveLength(2);
      await t.drainOutbox();
      expect(await eventsOf(t, 'refund.succeeded', full.body.data.id)).toHaveLength(1);
    });

    it('retains the review of a refunded purchase and labels it', async () => {
      const customer = await newCustomer(t);
      const sale = await completeCashSale(t, s, customer);
      const review = await customer.post(`/v1/orders/${sale.orderId}/reviews`, { rating: 2, body: 'Dates were dry (synthetic).' }, { idempotencyKey: true });
      expect(review.status).toBe(201);
      const res = await requestRefund(s.merchant, s.businessId, sale.orderId, fullRefundBody(await orderLinesOf(t, sale.orderId)));
      expect((await confirmCashReturn(s.merchant, s.businessId, res.body.data.id, 9000)).status).toBe(201);
      await t.drainOutbox();
      expect((await t.db.one(`SELECT status, body FROM reviews WHERE id = $1`, [review.body.data.id])).status).toBe('PUBLISHED');
      const listed = await t.client().get(`/v1/businesses/${s.businessId}/reviews`);
      expect(listed.body.data.find((r: { id: string }) => r.id === review.body.data.id)).toMatchObject({ purchaseRefunded: true });
    });
  });

  describe('provider refunds', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 100 });
    });
    afterEach(() => simulator(t).simulateRefundOutage(false));

    it('submits after commit, completes only on a verified refund webhook, and treats duplicates and late failures idempotently', async () => {
      const sale = await providerCardSale(t, s);
      const before = await saleState(t, sale.orderId);
      expect(before).toMatchObject({ order_status: 'CONFIRMED', financial_status: 'PAID', checkout_status: 'PAID' });
      const res = await requestRefund(s.merchant, s.businessId, sale.orderId, fullRefundBody(await orderLinesOf(t, sale.orderId)));
      expect(res.status).toBe(202);
      expect(res.body.data.status).toBe('REQUESTED');
      const refundId = res.body.data.id;
      await syncProviderRefunds(t);
      const pending = await refundRow(t, refundId);
      expect(pending.status).toBe('PENDING');
      expect(pending.provider_reference).toMatch(/^sim_ref_/);
      expect(await saleState(t, sale.orderId)).toMatchObject({ financial_status: 'REFUND_PENDING', attempt_status: 'REFUND_PENDING' });
      expect(await eventsOf(t, 'refund.succeeded', refundId)).toHaveLength(0);
      // A provider refund is never completed by a merchant claim.
      const manual = await confirmCashReturn(s.merchant, s.businessId, refundId, 9000);
      expect(manual.status).toBe(409);
      expect(manual.body.error.code).toBe('PROVIDER_REFUND');

      const hook = await deliverRefundOutcome(t, refundId, 'SUCCEEDED', { eventId: 'evt_refund_success_0001' });
      expect(hook.status).toBe(200);
      expect(hook.body.data.accepted).toBe(true);
      expect(await providerEventStatus('evt_refund_success_0001')).toBe('PROCESSED');
      expect(await refundRow(t, refundId)).toMatchObject({ status: 'SUCCEEDED', provider_reference: pending.provider_reference });
      expect(await saleState(t, sale.orderId)).toEqual({ ...before, financial_status: 'REFUNDED', attempt_status: 'REFUNDED' });
      const events = await eventsOf(t, 'refund.succeeded', refundId);
      expect(events).toHaveLength(1);
      expect(events[0].payload).toMatchObject({ orderId: sale.orderId, customerUserId: sale.customer.userId, amountMinor: 9000, fullyRefunded: true });
      const audit = await t.db.one(`SELECT detail FROM audit_events WHERE action = 'refund.succeeded' AND resource_id = $1`, [refundId]);
      expect(audit.detail).toMatchObject({ source: 'PROVIDER_EVENT', providerEventId: 'evt_refund_success_0001', assurance: 'SIMULATED' });

      expect((await deliverRefundOutcome(t, refundId, 'SUCCEEDED', { eventId: 'evt_refund_success_0001' })).status).toBe(200);
      expect((await deliverRefundOutcome(t, refundId, 'FAILED', { eventId: 'evt_refund_late_fail_0001' }, { settle: false })).status).toBe(200);
      await syncProviderRefunds(t);
      expect((await refundRow(t, refundId)).status).toBe('SUCCEEDED');
      expect(await eventsOf(t, 'refund.succeeded', refundId)).toHaveLength(1);
      expect(await t.db.query(`SELECT 1 FROM reconciliation_cases WHERE payment_attempt_id = $1`, [sale.attemptId])).toHaveLength(0);
    });

    it('releases capacity on an authoritative failure; a success reported after the failure opens a reconciliation case', async () => {
      const sale = await providerCardSale(t, s);
      const [line] = await orderLinesOf(t, sale.orderId);
      const res = await requestRefund(s.merchant, s.businessId, sale.orderId, {
        lines: [{ orderLineId: line.id, kind: 'MERCHANDISE', quantity: 1, amountMinor: 4500 }],
        reason: 'One box returned (synthetic)',
        restockPolicy: 'RESTOCK',
      });
      const refundId = res.body.data.id;
      const stock = await onHand(t, s.branchId, s.variantId);
      expect((await deliverRefundOutcome(t, refundId, 'FAILED', { eventId: 'evt_refund_fail_0002' })).status).toBe(200);
      expect((await refundRow(t, refundId)).status).toBe('FAILED');
      expect(await saleState(t, sale.orderId)).toMatchObject({ financial_status: 'PAID', attempt_status: 'SUCCEEDED' });
      expect(await onHand(t, s.branchId, s.variantId)).toBe(stock); // nothing restocked for a failed refund
      expect(await t.db.query(`SELECT 1 FROM audit_events WHERE action = 'refund.failed' AND resource_id = $1`, [refundId])).toHaveLength(1);

      // Capacity is released: the whole order is refundable again.
      const again = await requestRefund(s.merchant, s.businessId, sale.orderId, fullRefundBody(await orderLinesOf(t, sale.orderId)));
      expect(again.status).toBe(202);

      // The provider later reports the failed refund as succeeded: route to an operator, never silently re-reserve.
      expect((await deliverRefundOutcome(t, refundId, 'SUCCEEDED', { eventId: 'evt_refund_contradiction_0002' }, { settle: false })).status).toBe(200);
      expect((await refundRow(t, refundId)).status).toBe('FAILED');
      expect(await eventsOf(t, 'refund.succeeded', refundId)).toHaveLength(0);
      const kase = await t.db.one(`SELECT kind, status, evidence FROM reconciliation_cases WHERE payment_attempt_id = $1`, [sale.attemptId]);
      expect(kase).toMatchObject({ kind: 'CONTRADICTORY_PROVIDER_EVENTS', status: 'OPEN' });
    });

    it('keeps the refund requested through a provider outage and settles it through authenticated inspection', async () => {
      const sale = await providerCardSale(t, s);
      simulator(t).simulateRefundOutage(true);
      const res = await requestRefund(s.merchant, s.businessId, sale.orderId, fullRefundBody(await orderLinesOf(t, sale.orderId)));
      expect(res.status).toBe(202);
      const refundId = res.body.data.id;
      await syncProviderRefunds(t);
      expect(await refundRow(t, refundId)).toMatchObject({ status: 'REQUESTED', provider_reference: null });
      expect(await saleState(t, sale.orderId)).toMatchObject({ financial_status: 'REFUND_PENDING' });

      simulator(t).simulateRefundOutage(false);
      await syncProviderRefunds(t);
      const submitted = await refundRow(t, refundId);
      expect(submitted.status).toBe('PENDING');
      await syncProviderRefunds(t); // the provider has not decided yet: still pending
      expect((await refundRow(t, refundId)).status).toBe('PENDING');

      simulator(t).settleRefund(submitted.provider_reference, 'SUCCEEDED');
      await syncProviderRefunds(t);
      expect((await refundRow(t, refundId)).status).toBe('SUCCEEDED');
      expect(await eventsOf(t, 'refund.succeeded', refundId)).toHaveLength(1);
      expect((await t.db.one(`SELECT detail FROM audit_events WHERE action = 'refund.succeeded' AND resource_id = $1`, [refundId])).detail.source).toBe('PROVIDER_INSPECTION');
      // A late webhook for the same refund changes nothing.
      expect((await deliverRefundOutcome(t, refundId, 'SUCCEEDED')).status).toBe(200);
      expect(await eventsOf(t, 'refund.succeeded', refundId)).toHaveLength(1);
    });

    it('quarantines refund events with a mismatching amount, destination or payment, and unknown refunds', async () => {
      const sale = await providerCardSale(t, s);
      const res = await requestRefund(s.merchant, s.businessId, sale.orderId, fullRefundBody(await orderLinesOf(t, sale.orderId)));
      const refundId = res.body.data.id;
      await syncProviderRefunds(t);
      const forged = [
        { eventId: 'evt_refund_amount_0003', amountMinor: 1 },
        { eventId: 'evt_refund_account_0003', merchantAccount: 'acct_other_merchant' },
        { eventId: 'evt_refund_payment_0003', refund: { paymentReference: 'sim_pay_someone_else', refundId } },
      ];
      for (const overrides of forged) {
        const hook = await deliverRefundOutcome(t, refundId, 'SUCCEEDED', overrides, { settle: false });
        expect(hook.status).toBe(200);
        expect(await providerEventStatus(overrides.eventId)).toBe('QUARANTINED');
      }
      expect((await refundRow(t, refundId)).status).toBe('PENDING');
      expect(await t.db.query(`SELECT 1 FROM audit_events WHERE action = 'refund.provider_event_quarantined' AND resource_id = $1`, [refundId])).toHaveLength(3);

      const unknown = simulatorWebhook({
        providerReference: 'sim_ref_unknown_refund_0003',
        outcome: 'SUCCEEDED',
        amountMinor: 9000,
        merchantAccount: 'acct_unknown',
        eventId: 'evt_refund_unknown_0003',
        refund: { paymentReference: 'sim_pay_unknown' },
      });
      expect((await deliverWebhook(t, unknown.rawBody, unknown.headers)).status).toBe(200);
      expect(await providerEventStatus('evt_refund_unknown_0003')).toBe('QUARANTINED');
      expect(await eventsOf(t, 'refund.succeeded', refundId)).toHaveLength(0);
    });

    it('drives a simulated provider refund through the demo endpoint (inspection path) only for its operator', async () => {
      const sale = await providerCardSale(t, s);
      const res = await requestRefund(s.merchant, s.businessId, sale.orderId, fullRefundBody(await orderLinesOf(t, sale.orderId)));
      const refundId = res.body.data.id;
      const path = `/v1/demo/payment-simulator/refunds/${refundId}/complete`;
      expect((await sale.customer.post(path, { outcome: 'SUCCEEDED' })).status).toBe(404);
      expect((await s.merchant.post(path, { outcome: 'MAYBE' })).status).toBe(400);
      const done = await s.merchant.post(path, { outcome: 'SUCCEEDED' });
      expect(done.status).toBe(201);
      expect(done.body.data).toMatchObject({ id: refundId, status: 'SUCCEEDED' });
      expect(await eventsOf(t, 'refund.succeeded', refundId)).toHaveLength(1);
      expect((await s.merchant.post(path, { outcome: 'SUCCEEDED' })).body.data.status).toBe('SUCCEEDED');
      expect(await eventsOf(t, 'refund.succeeded', refundId)).toHaveLength(1);
    });

    it('refunds a cancelled paid order without rewriting its fulfillment or order status', async () => {
      const sale = await providerCardSale(t, s);
      const order = await t.db.one(`SELECT version FROM orders WHERE id = $1`, [sale.orderId]);
      const cancel = await s.merchant.post(
        `/v1/businesses/${s.businessId}/orders/${sale.orderId}/fulfillment`,
        { toStatus: 'CANCELLED', reason: 'Sold out before preparation (synthetic)' },
        { idempotencyKey: true, ifMatch: order.version },
      );
      expect(cancel.status).toBe(201);
      const cancelled = await saleState(t, sale.orderId);
      expect(cancelled).toMatchObject({ order_status: 'CANCELLED', financial_status: 'PAID', checkout_status: 'PAID' });
      const res = await requestRefund(s.merchant, s.businessId, sale.orderId, fullRefundBody(await orderLinesOf(t, sale.orderId)));
      expect(res.status).toBe(202);
      expect((await deliverRefundOutcome(t, res.body.data.id, 'SUCCEEDED')).status).toBe(200);
      expect(await saleState(t, sale.orderId)).toEqual({ ...cancelled, financial_status: 'REFUNDED', attempt_status: 'REFUNDED' });
    });
  });

  describe('unapplied (late) captures', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 100 });
    });

    /** Provider capture that arrives after the checkout expired: no order, LATE_PAYMENT case. */
    async function lateCapture() {
      const customer = await newCustomer(t);
      const o = await openAndClaim(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 2 }] });
      const started = await startProviderPayment(customer, o.checkout.id, o.checkout.version);
      const attemptId = started.body.data.id as string;
      expect((await deliverProviderOutcome(t, attemptId, 'FAILED')).status).toBe(200);
      await ageCheckout(t, o.checkout.id, 601);
      await t.jobs.runNow(CHECKOUT_EXPIRY_JOB);
      expect((await deliverProviderOutcome(t, attemptId, 'SUCCEEDED')).status).toBe(200);
      const kase = await t.db.one(`SELECT * FROM reconciliation_cases WHERE payment_attempt_id = $1 AND kind = 'LATE_PAYMENT'`, [attemptId]);
      return { customer, checkoutId: o.checkout.id as string, attemptId, caseId: kase.id as string };
    }

    async function regionOperator(regionId: string, permissions: string[]) {
      const u = await createUser(t.db, { displayName: 'Payments support (synthetic)' });
      await addRegionMember(t.db, { regionId, userId: u.id, role: 'SUPPORT', permissions });
      return t.client().actAs(u.id);
    }

    const refundCapture = (client: TestClient, regionId: string, caseId: string, body: Record<string, unknown>, key?: string) =>
      client.post(`/v1/admin/regions/${regionId}/reconciliation-cases/${caseId}/refund`, body, { idempotencyKey: key ?? true });

    it('returns a late capture to the original method, resolves the case and never creates an order', async () => {
      const late = await lateCapture();
      const stock = await onHand(t, s.branchId, s.variantId);
      const body = { paymentAttemptId: late.attemptId, amountMinor: 9000, reason: 'Late capture after expiry (synthetic)', originalMethodOnly: true };

      const support = await regionOperator(s.regionId, []);
      expect((await refundCapture(support, s.regionId, late.caseId, body)).status).toBe(403);
      const otherRegion = (await createSaleSetup(t)).regionId;
      const outsider = await regionOperator(otherRegion, ['region.payments.refund']);
      expect((await refundCapture(outsider, otherRegion, late.caseId, body)).status).toBe(404);
      expect((await refundCapture(s.merchant, s.regionId, late.caseId, body)).status).toBe(404);

      const operator = await regionOperator(s.regionId, ['region.payments.refund']);
      await makeAuthStale(t, operator);
      expect((await refundCapture(operator, s.regionId, late.caseId, body)).status).toBe(401);
      await t.db.exec(`UPDATE sessions SET authenticated_at = now() WHERE user_id = $1`, [operator.userId]);

      const wrongAttempt = await refundCapture(operator, s.regionId, late.caseId, { ...body, paymentAttemptId: randomUUID() });
      expect(wrongAttempt.status).toBe(422);
      expect(wrongAttempt.body.error.code).toBe('CASE_ATTEMPT_MISMATCH');
      const over = await refundCapture(operator, s.regionId, late.caseId, { ...body, amountMinor: 9001 });
      expect(over.status).toBe(409);
      expect(over.body.error.code).toBe('REFUND_LIMIT_EXCEEDED');
      expect((await refundCapture(operator, s.regionId, late.caseId, { ...body, originalMethodOnly: false })).status).toBe(400);

      const res = await refundCapture(operator, s.regionId, late.caseId, body, 'unapplied-refund-0001');
      expect(res.status).toBe(202);
      expect(res.body.data).toMatchObject({ amountMinor: 9000, status: 'REQUESTED', scope: 'UNAPPLIED_CAPTURE' });
      expect(res.body.data.orderId).toBeUndefined();
      const refundId = res.body.data.id;
      const replay = await refundCapture(operator, s.regionId, late.caseId, body, 'unapplied-refund-0001');
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.id).toBe(refundId);
      expect((await t.db.one(`SELECT status FROM reconciliation_cases WHERE id = $1`, [late.caseId])).status).toBe('INVESTIGATING');
      expect((await t.db.one(`SELECT status FROM payment_attempts WHERE id = $1`, [late.attemptId])).status).toBe('REFUND_PENDING');
      expect((await refundCapture(operator, s.regionId, late.caseId, { ...body, amountMinor: 1 })).status).toBe(409); // capacity reserved

      expect((await deliverRefundOutcome(t, refundId, 'SUCCEEDED')).status).toBe(200);
      expect(await refundRow(t, refundId)).toMatchObject({ status: 'SUCCEEDED', order_id: null, refund_scope: 'UNAPPLIED_CAPTURE', restock_policy: 'NONE' });
      expect((await t.db.one(`SELECT status, applied_to_checkout FROM payment_attempts WHERE id = $1`, [late.attemptId]))).toEqual({ status: 'REFUNDED', applied_to_checkout: false });
      const kase = await t.db.one(`SELECT status, resolution FROM reconciliation_cases WHERE id = $1`, [late.caseId]);
      expect(kase.status).toBe('RESOLVED');
      expect(kase.resolution).toContain('no order was created');
      expect(await count(t, `SELECT 1 FROM orders WHERE checkout_id = $1`, [late.checkoutId])).toBe(0);
      expect((await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [late.checkoutId])).status).toBe('EXPIRED');
      expect(await onHand(t, s.branchId, s.variantId)).toBe(stock);
      const events = await eventsOf(t, 'refund.succeeded', refundId);
      expect(events).toHaveLength(1);
      expect(events[0].payload).toEqual({
        refundId,
        orderId: null,
        businessId: s.businessId,
        regionId: s.regionId,
        customerUserId: late.customer.userId,
        amountMinor: 9000,
        remainingEligibleMerchandiseMinor: 0,
        fullyRefunded: true,
      });
      await t.drainOutbox(); // loyalty consumers ignore order-less refunds; the payer is notified
      expect(await t.db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND template_key = 'refund.succeeded'`, [late.customer.userId])).toHaveLength(1);
      expect((await late.customer.get(`/v1/refunds/${refundId}`)).status).toBe(200);
      expect((await support.get(`/v1/refunds/${refundId}`)).status).toBe(200);
      expect((await outsider.get(`/v1/refunds/${refundId}`)).status).toBe(404);

      const resolved = await refundCapture(operator, s.regionId, late.caseId, { ...body, amountMinor: 1 });
      expect(resolved.status).toBe(409);
      expect(resolved.body.error.code).toBe('CASE_RESOLVED');
    });

    it('refuses captures applied to an order and keeps a partially returned case under investigation', async () => {
      const operator = await regionOperator(s.regionId, ['region.payments.refund']);
      // A case recorded against an applied capture (e.g. contradictory events) must go through the order refund flow.
      const applied = await providerCardSale(t, s);
      const appliedCase = await t.db.one(
        `INSERT INTO reconciliation_cases(checkout_id, payment_attempt_id, kind, evidence) VALUES ($1,$2,'CONTRADICTORY_PROVIDER_EVENTS','{}') RETURNING id`,
        [applied.checkoutId, applied.attemptId],
      );
      const refused = await refundCapture(operator, s.regionId, appliedCase.id, {
        paymentAttemptId: applied.attemptId,
        amountMinor: 100,
        reason: 'Wrong workflow (synthetic)',
        originalMethodOnly: true,
      });
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('CAPTURE_APPLIED');

      const late = await lateCapture();
      const part = await refundCapture(operator, s.regionId, late.caseId, {
        paymentAttemptId: late.attemptId,
        amountMinor: 4000,
        reason: 'Partial return agreed with the payer (synthetic)',
        originalMethodOnly: true,
      });
      expect(part.status).toBe(202);
      expect((await deliverRefundOutcome(t, part.body.data.id, 'SUCCEEDED')).status).toBe(200);
      expect((await t.db.one(`SELECT status FROM payment_attempts WHERE id = $1`, [late.attemptId])).status).toBe('PARTIALLY_REFUNDED');
      const kase = await t.db.one(`SELECT status, resolution FROM reconciliation_cases WHERE id = $1`, [late.caseId]);
      expect(kase.status).toBe('INVESTIGATING');
      expect(kase.resolution).toContain('AED 50.00');
      expect((await eventsOf(t, 'refund.succeeded', part.body.data.id))[0].payload).toMatchObject({ orderId: null, fullyRefunded: false });
    });
  });
});
