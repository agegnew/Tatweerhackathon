import { createHash } from 'node:crypto';
import { CHECKOUT_EXPIRY_JOB } from '../../src/features/airpay/checkouts.service';
import { PENDING_TIMEOUT_JOB } from '../../src/features/payments/payment-recovery.service';
import { RealtimeService } from '../../src/features/realtime/realtime.service';
import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { SIMULATOR_SIGNATURE_HEADER } from '../../src/core/integrations/payments/simulator-payment-provider';
import { addRegionMember, createUser } from '../support/factories/identity';
import {
  ageCheckout,
  createSaleSetup,
  deliverProviderOutcome,
  deliverWebhook,
  eventsOf,
  newCustomer,
  newGuest,
  newStaff,
  openAndClaim,
  openCheckoutFor,
  payByCash,
  SaleSetup,
  signSimulatorWebhook,
  simulator,
  simulatorWebhook,
  startProviderPayment,
} from '../support/factories/sale';
import { TestClient } from '../support/client';
import { createTestApp, TestApp } from '../support/harness';

async function count(t: TestApp, sql: string, params: unknown[]) {
  return (await t.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM (${sql}) x`, params)).n;
}

describe('BE-012/BE-013 payments, webhooks and reconciliation', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.app.get(RateLimiter).reset());

  /** Opens + claims a checkout and starts a simulated provider payment (attempt PENDING). */
  async function providerSale(s: SaleSetup, payer?: TestClient) {
    const customer = payer ?? (await newCustomer(t));
    const o = await openAndClaim(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 2 }] });
    const res = await startProviderPayment(customer, o.checkout.id, o.checkout.version);
    if (res.status !== 201) throw new Error(`createPaymentAttempt failed: ${res.status} ${JSON.stringify(res.body)}`);
    return { customer, checkout: o.checkout, attempt: res.body.data, token: o.token };
  }

  describe('manual cash / terminal confirmation', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 40 });
    });

    it('records MERCHANT_CONFIRMED cash with handover: PAID checkout, COMPLETED order, stock consumed, events once', async () => {
      const payer = await newCustomer(t);
      const o = await openAndClaim(t, s, payer, { lines: [{ variantId: s.variantId, quantity: 2 }] });
      const cashier = await newStaff(t, s, { permissions: ['payments.confirm_manual'] });
      const res = await payByCash(s, o.checkout, { merchant: cashier, tenderedMinor: 10000 });
      expect(res.status).toBe(201);
      const { checkout, receiptClaim } = res.body.data;
      expect(receiptClaim).toBeUndefined(); // a verified customer is already bound
      expect(checkout).toMatchObject({ status: 'PAID', loyaltyStatus: 'INELIGIBLE' }); // no passport program in this region
      expect(checkout.orderIds).toHaveLength(1);
      const attempt = await t.db.one(`SELECT * FROM payment_attempts WHERE checkout_id = $1`, [o.checkout.id]);
      expect(attempt).toMatchObject({
        method: 'CASH',
        provider: 'manual',
        status: 'SUCCEEDED',
        assurance: 'MERCHANT_CONFIRMED',
        amount_minor: 9000,
        applied_to_checkout: true,
        confirmed_by: cashier.userId,
        is_simulated: false,
      });
      expect(checkout.paymentAttemptId).toBe(attempt.id);
      const order = await t.db.one(`SELECT * FROM orders WHERE checkout_id = $1`, [o.checkout.id]);
      expect(order).toMatchObject({ status: 'COMPLETED', customer_user_id: payer.userId, total_minor: 9000, merchandise_minor: 9000, assurance: 'MERCHANT_CONFIRMED' });
      expect(order.terms_snapshot.payment).toMatchObject({ method: 'CASH', tenderedMinor: 10000, changeMinor: 1000 });
      expect(await t.db.one(`SELECT on_hand, reserved FROM inventory_balances WHERE variant_id = $1`, [s.variantId])).toEqual({ on_hand: 38, reserved: 0 });
      expect((await t.db.one(`SELECT status FROM fulfillments WHERE order_id = $1`, [order.id])).status).toBe('DELIVERED');
      expect(await eventsOf(t, 'payment.succeeded', attempt.id)).toHaveLength(1);
      expect(await eventsOf(t, 'order.confirmed', order.id)).toHaveLength(1);
      const completed = await eventsOf(t, 'order.completed', order.id);
      expect(completed).toHaveLength(1);
      expect(completed[0].payload).toMatchObject({ orderId: order.id, assurance: 'MERCHANT_CONFIRMED', eligibleMerchandiseMinor: 9000, totalMinor: 9000, customerUserId: payer.userId });
      const audit = await t.db.one(`SELECT actor_user_id, detail FROM audit_events WHERE action = 'payment.manual_confirmed' AND resource_id = $1`, [attempt.id]);
      expect(audit.actor_user_id).toBe(cashier.userId);
    });

    it('records an external terminal sale with its terminal reference', async () => {
      const o = await openCheckoutFor(t, s, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      const noRef = await s.merchant.post(
        `/v1/businesses/${s.businessId}/checkouts/${o.checkout.id}/confirm-manual-payment`,
        { method: 'EXTERNAL_CARD', handoverConfirmed: true, acceptedVersion: o.checkout.version },
        { idempotencyKey: true },
      );
      expect(noRef.status).toBe(422);
      expect(noRef.body.error.code).toBe('TERMINAL_REFERENCE_REQUIRED');
      const res = await payByCash(s, o.checkout, { method: 'EXTERNAL_CARD', terminalReference: 'POS-778812' });
      expect(res.status).toBe(201);
      const a = await t.db.one(`SELECT method, manual_reference, assurance FROM payment_attempts WHERE checkout_id = $1`, [o.checkout.id]);
      expect(a).toEqual({ method: 'EXTERNAL_CARD', manual_reference: 'POS-778812', assurance: 'MERCHANT_CONFIRMED' });
      // An unclaimed sale returns a one-time receipt claim proof.
      expect(res.body.data.receiptClaim).toMatchObject({ orderIds: res.body.data.checkout.orderIds, receiptReference: expect.stringMatching(/^LW-/) });
      expect(res.body.data.receiptClaim.claimUrl).toMatch(/\/claim#/);
    });

    it('validates tender, permission, branch scope, handover flag and the accepted version', async () => {
      const o = await openCheckoutFor(t, s, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      const short = await payByCash(s, o.checkout, { tenderedMinor: 4499 });
      expect(short.status).toBe(422);
      expect(short.body.error.code).toBe('TENDER_INSUFFICIENT');
      const plainStaff = await newStaff(t, s);
      expect((await payByCash(s, o.checkout, { merchant: plainStaff })).status).toBe(403);
      const elsewhere = await t.db.one(`INSERT INTO branches(business_id, region_id, name, kind, public_address, location, status)
         VALUES ($1,$2,'Other stall','PERMANENT','x', ST_SetSRID(ST_MakePoint(53.7,23.1),4326)::geography,'ACTIVE') RETURNING id`, [s.businessId, s.regionId]);
      const scoped = await newStaff(t, s, { permissions: ['payments.confirm_manual'], branchIds: [elsewhere.id] });
      expect((await payByCash(s, o.checkout, { merchant: scoped })).status).toBe(403);
      const stale = await payByCash(s, { ...o.checkout, version: o.checkout.version + 3 });
      expect(stale.status).toBe(412);
      const noHandover = await s.merchant.post(
        `/v1/businesses/${s.businessId}/checkouts/${o.checkout.id}/confirm-manual-payment`,
        { method: 'CASH', tenderedMinor: 4500, acceptedVersion: o.checkout.version },
        { idempotencyKey: true },
      );
      expect(noHandover.status).toBe(400);
      expect(await count(t, `SELECT 1 FROM payment_attempts WHERE checkout_id = $1`, [o.checkout.id])).toBe(0);
    });

    it('two simultaneous confirmations yield one payment and one order', async () => {
      const o = await openCheckoutFor(t, s, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      const second = await newStaff(t, s, { permissions: ['payments.confirm_manual'] });
      const [a, b] = await Promise.all([payByCash(s, o.checkout), payByCash(s, o.checkout, { merchant: second })]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      expect([a, b].find((r) => r.status === 409)!.body.error.code).toBe('CHECKOUT_ALREADY_PAID');
      expect(await count(t, `SELECT 1 FROM payment_attempts WHERE checkout_id = $1 AND status = 'SUCCEEDED'`, [o.checkout.id])).toBe(1);
      expect(await count(t, `SELECT 1 FROM orders WHERE checkout_id = $1`, [o.checkout.id])).toBe(1);
      expect(await count(t, `SELECT 1 FROM inventory_movements m JOIN inventory_reservations r ON m.source_key = 'sale:' || r.id WHERE r.checkout_id = $1`, [o.checkout.id])).toBe(1);
    });

    it('replays the same Idempotency-Key without a second payment', async () => {
      const o = await openCheckoutFor(t, s, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      const first = await payByCash(s, o.checkout, { idempotencyKey: 'cash-key-000001' });
      const again = await payByCash(s, o.checkout, { idempotencyKey: 'cash-key-000001' });
      expect(again.status).toBe(201);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.body).toEqual(first.body);
      const conflict = await payByCash(s, o.checkout, { idempotencyKey: 'cash-key-000001', tenderedMinor: 9999 });
      expect(conflict.status).toBe(409);
      expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
      expect(await count(t, `SELECT 1 FROM orders WHERE checkout_id = $1`, [o.checkout.id])).toBe(1);
    });

    it('uses the payer-selected cash attempt awaiting merchant confirmation', async () => {
      const payer = await newCustomer(t);
      const o = await openAndClaim(t, s, payer, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      const sel = await startProviderPayment(payer, o.checkout.id, o.checkout.version, { method: 'CASH' });
      expect(sel.status).toBe(201);
      expect(sel.body.data).toMatchObject({ method: 'CASH', status: 'CREATED', actionRequired: 'MERCHANT_CONFIRMATION', assurance: 'MERCHANT_CONFIRMED', amountMinor: 4500, isSimulated: true });
      const pending = await payer.get(`/v1/checkouts/${o.checkout.id}`);
      expect(pending.body.data).toMatchObject({ status: 'PAYMENT_PENDING', paymentAttemptId: sel.body.data.id });
      const wrong = await payByCash(s, pending.body.data, { paymentAttemptId: '00000000-0000-4000-8000-000000000009' });
      expect(wrong.status).toBe(409);
      expect(wrong.body.error.code).toBe('PAYMENT_ATTEMPT_MISMATCH');
      const res = await payByCash(s, pending.body.data, { paymentAttemptId: sel.body.data.id });
      expect(res.status).toBe(201);
      const attempts = await t.db.query(`SELECT id, status, applied_to_checkout FROM payment_attempts WHERE checkout_id = $1`, [o.checkout.id]);
      expect(attempts).toEqual([{ id: sel.body.data.id, status: 'SUCCEEDED', applied_to_checkout: true }]);
      const view = await payer.get(`/v1/payment-attempts/${sel.body.data.id}`);
      expect(view.body.data).toMatchObject({ status: 'SUCCEEDED', actionRequired: 'NONE' });
    });

    it('cancels an unconfirmed cash selection when the payer cancels the checkout', async () => {
      const payer = await newCustomer(t);
      const o = await openAndClaim(t, s, payer, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      const sel = await startProviderPayment(payer, o.checkout.id, o.checkout.version, { method: 'CASH' });
      const res = await payer.post(`/v1/checkouts/${o.checkout.id}/cancel`, { reason: 'No cash on me' }, { idempotencyKey: true });
      expect(res.status).toBe(201);
      expect(res.body.data.status).toBe('CANCELLED');
      expect((await t.db.one(`SELECT status FROM payment_attempts WHERE id = $1`, [sel.body.data.id])).status).toBe('CANCELLED');
    });

    it('offers only usable methods: an empty demo wallet cannot pay, unsupported methods are unavailable', async () => {
      const payer = await newCustomer(t);
      const o = await openAndClaim(t, s, payer, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      // BE-033: the demo wallet is offered in test/demo environments; without demo credit it cannot cover the total.
      const wallet = await startProviderPayment(payer, o.checkout.id, o.checkout.version, { method: 'DEMO_WALLET' });
      expect(wallet.status).toBe(422);
      expect(wallet.body.error.code).toBe('INSUFFICIENT_DEMO_BALANCE');
      const apple = await startProviderPayment(payer, o.checkout.id, o.checkout.version, { method: 'APPLE_PAY' });
      expect(apple.status).toBe(422);
      expect(apple.body.error.code).toBe('METHOD_UNAVAILABLE');
      const stranger = await newCustomer(t);
      expect((await startProviderPayment(stranger, o.checkout.id, o.checkout.version)).status).toBe(404);
      expect((await payer.post(`/v1/checkouts/${o.checkout.id}/payment-attempts`, { method: 'CASH', acceptedVersion: o.checkout.version })).status).toBe(400);
    });
  });

  describe('integrated provider (simulator) and webhooks', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 60 });
    });

    it('persists the attempt, extends the hold to the 30-minute bound and returns a hosted payment page', async () => {
      const { checkout, attempt } = await providerSale(s);
      expect(attempt).toMatchObject({
        checkoutId: checkout.id,
        method: 'PROVIDER_CARD',
        status: 'PENDING',
        amountMinor: 9000,
        currency: 'AED',
        assurance: 'SIMULATED',
        actionRequired: 'HOSTED_PAYMENT',
        isSimulated: true,
      });
      expect(attempt.hostedPaymentUrl).toMatch(/\/payment-simulator\/sim_pay_[0-9a-f]{32}$/);
      const row = await t.db.one(`SELECT c.status, c.opened_at, c.reservation_expires_at, a.provider_reference, a.is_simulated
                                    FROM checkouts c JOIN payment_attempts a ON a.checkout_id = c.id WHERE c.id = $1`, [checkout.id]);
      expect(row.status).toBe('PAYMENT_PENDING');
      expect(row.is_simulated).toBe(true);
      expect(new Date(row.reservation_expires_at).getTime() - new Date(row.opened_at).getTime()).toBe(1800_000);
      const holds = await t.db.query(`SELECT expires_at FROM inventory_reservations WHERE checkout_id = $1`, [checkout.id]);
      expect(new Date(holds[0].expires_at).getTime()).toBe(new Date(row.reservation_expires_at).getTime());
    });

    it('is idempotent per key: a retry resumes the same attempt and provider payment', async () => {
      const customer = await newCustomer(t);
      const o = await openAndClaim(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      const first = await startProviderPayment(customer, o.checkout.id, o.checkout.version, { idempotencyKey: 'pay-key-0000001' });
      const again = await startProviderPayment(customer, o.checkout.id, o.checkout.version, { idempotencyKey: 'pay-key-0000001' });
      expect(again.status).toBe(201);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.body.data.id).toBe(first.body.data.id);
      const other = await startProviderPayment(customer, o.checkout.id, o.checkout.version + 1, { idempotencyKey: 'pay-key-0000002' });
      expect(other.status).toBe(409);
      expect(other.body.error.code).toBe('PAYMENT_ALREADY_PENDING');
      expect(await count(t, `SELECT 1 FROM payment_attempts WHERE checkout_id = $1`, [o.checkout.id])).toBe(1);
    });

    it('applies success only from a verified webhook: order CONFIRMED, passport pending fulfillment', async () => {
      const { customer, checkout, attempt } = await providerSale(s);
      // The browser returning from the hosted page proves nothing: still pending.
      expect((await customer.get(`/v1/checkouts/${checkout.id}`)).body.data.status).toBe('PAYMENT_PENDING');
      const res = await deliverProviderOutcome(t, attempt.id, 'SUCCEEDED');
      expect(res.status).toBe(200);
      expect(res.body.data.accepted).toBe(true);
      const paid = await customer.get(`/v1/checkouts/${checkout.id}`);
      expect(paid.body.data).toMatchObject({ status: 'PAID', loyaltyStatus: 'PENDING_FULFILLMENT' });
      const order = await t.db.one(`SELECT * FROM orders WHERE checkout_id = $1`, [checkout.id]);
      expect(order).toMatchObject({ status: 'CONFIRMED', assurance: 'SIMULATED', customer_user_id: customer.userId });
      expect((await t.db.one(`SELECT status FROM fulfillments WHERE order_id = $1`, [order.id])).status).toBe('PENDING');
      expect(await eventsOf(t, 'order.completed', order.id)).toHaveLength(0);
      expect(await eventsOf(t, 'payment.succeeded', attempt.id)).toHaveLength(1);
      const view = await customer.get(`/v1/orders/${order.id}`);
      expect(view.body.data.stampStatus).toBe('PENDING_FULFILLMENT');
      expect((await t.db.one(`SELECT status FROM provider_events WHERE event_id = $1`, [res.body.data.reference])).status).toBe('PROCESSED');
    });

    it('rejects forged, tampered, stale and unsigned webhooks without changing money state', async () => {
      const { checkout, attempt } = await providerSale(s);
      const ref = (await t.db.one(`SELECT provider_reference FROM payment_attempts WHERE id = $1`, [attempt.id])).provider_reference;
      const spec = { providerReference: ref, outcome: 'SUCCEEDED' as const, attemptId: attempt.id, amountMinor: 9000, merchantAccount: `sim_acct_${s.businessId}` };
      const forged = simulatorWebhook(spec, 'not-the-real-secret-at-all');
      const r1 = await deliverWebhook(t, forged.rawBody, forged.headers);
      expect(r1.status).toBe(400);
      expect(r1.body.error.code).toBe('INVALID_SIGNATURE');
      const genuine = simulatorWebhook(spec);
      const r2 = await deliverWebhook(t, genuine.rawBody.replace('9000', '9001'), genuine.headers);
      expect(r2.status).toBe(400);
      const stale = simulatorWebhook({ ...spec, timestampSeconds: Math.floor(Date.now() / 1000) - 3600 });
      expect((await deliverWebhook(t, stale.rawBody, stale.headers)).status).toBe(400);
      expect((await deliverWebhook(t, genuine.rawBody, {})).status).toBe(400);
      expect((await deliverWebhook(t, genuine.rawBody, genuine.headers, '/v1/webhooks/payments/other-provider')).status).toBe(404);
      expect((await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [checkout.id])).status).toBe('PAYMENT_PENDING');
      expect(await count(t, `SELECT 1 FROM provider_events WHERE payload_hash = $1`, [createHash('sha256').update(genuine.rawBody).digest('hex')])).toBe(0);
      expect(await count(t, `SELECT 1 FROM audit_events WHERE action = 'payment.webhook_rejected'`, [])).toBeGreaterThanOrEqual(4);
      // A correctly signed copy delivered under a fresh signature is accepted exactly once.
      const ok = await deliverWebhook(t, genuine.rawBody, { [SIMULATOR_SIGNATURE_HEADER]: signSimulatorWebhook(genuine.rawBody) });
      expect(ok.status).toBe(200);
      expect((await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [checkout.id])).status).toBe('PAID');
    });

    it('treats duplicate and out-of-order events idempotently', async () => {
      const { checkout, attempt } = await providerSale(s);
      const ref = (await t.db.one(`SELECT provider_reference FROM payment_attempts WHERE id = $1`, [attempt.id])).provider_reference;
      const hook = simulator(t).webhookFor(ref, 'SUCCEEDED', { eventId: 'evt_dup_0001' });
      const [a, b] = await Promise.all([deliverWebhook(t, hook.rawBody, hook.headers), deliverWebhook(t, hook.rawBody, hook.headers)]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect((await deliverWebhook(t, hook.rawBody, hook.headers)).status).toBe(200);
      // Another event id reporting the same success does not create a second order.
      expect((await deliverProviderOutcome(t, attempt.id, 'SUCCEEDED', { eventId: 'evt_dup_0002' })).status).toBe(200);
      // A late failure after success is ignored.
      expect((await deliverProviderOutcome(t, attempt.id, 'FAILED', { eventId: 'evt_dup_0003' })).status).toBe(200);
      expect(await count(t, `SELECT 1 FROM orders WHERE checkout_id = $1`, [checkout.id])).toBe(1);
      expect(await count(t, `SELECT 1 FROM provider_events WHERE event_id = 'evt_dup_0001'`, [])).toBe(1);
      expect((await t.db.one(`SELECT status, applied_to_checkout FROM payment_attempts WHERE id = $1`, [attempt.id]))).toEqual({ status: 'SUCCEEDED', applied_to_checkout: true });
      expect((await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [checkout.id])).status).toBe('PAID');
      expect(await eventsOf(t, 'payment.succeeded', attempt.id)).toHaveLength(1);
    });

    it('quarantines events whose amount or destination do not match and opens a reconciliation case', async () => {
      const { checkout, attempt } = await providerSale(s);
      const res = await deliverProviderOutcome(t, attempt.id, 'SUCCEEDED', { amountMinor: 1, eventId: 'evt_mismatch_1' });
      expect(res.status).toBe(200);
      expect((await t.db.one(`SELECT status FROM provider_events WHERE event_id = 'evt_mismatch_1'`)).status).toBe('QUARANTINED');
      expect((await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [checkout.id])).status).toBe('PAYMENT_PENDING');
      expect((await t.db.one(`SELECT kind FROM reconciliation_cases WHERE payment_attempt_id = $1`, [attempt.id])).kind).toBe('AMOUNT_MISMATCH');
      const other = await deliverProviderOutcome(t, attempt.id, 'SUCCEEDED', { merchantAccount: 'sim_acct_someone_else', eventId: 'evt_mismatch_2' });
      expect(other.status).toBe(200);
      expect(await count(t, `SELECT 1 FROM orders WHERE checkout_id = $1`, [checkout.id])).toBe(0);
      const unknown = simulatorWebhook({ providerReference: 'sim_pay_unknown', outcome: 'SUCCEEDED', amountMinor: 100, merchantAccount: 'x', eventId: 'evt_unknown_1' });
      // A verified success matching no attempt may have raced our reference commit: redelivery is requested while recent…
      expect((await deliverWebhook(t, unknown.rawBody, unknown.headers)).status).toBe(503);
      expect((await t.db.one(`SELECT status FROM provider_events WHERE event_id = 'evt_unknown_1'`)).status).toBe('RETRY');
      // …and after the bounded hold it is quarantined as unmatched evidence and acknowledged.
      await t.db.exec(`UPDATE provider_events SET received_at = now() - interval '2 hours' WHERE event_id = 'evt_unknown_1'`);
      const redelivery = { [SIMULATOR_SIGNATURE_HEADER]: signSimulatorWebhook(unknown.rawBody) }; // identical bytes, fresh signature
      expect((await deliverWebhook(t, unknown.rawBody, redelivery)).status).toBe(200);
      expect((await t.db.one(`SELECT status FROM provider_events WHERE event_id = 'evt_unknown_1'`)).status).toBe('QUARANTINED');
      expect(await count(t, `SELECT 1 FROM audit_events WHERE action = 'payment.webhook_unmatched'`, [])).toBe(1);
    });

    it('blocks cash, payment switching and cancellation while a provider payment is unresolved', async () => {
      const { customer, checkout } = await providerSale(s);
      const current = (await customer.get(`/v1/checkouts/${checkout.id}`)).body.data;
      const cash = await payByCash(s, current);
      expect(cash.status).toBe(409);
      expect(cash.body.error.code).toBe('PAYMENT_UNRESOLVED');
      const switchToCash = await startProviderPayment(customer, checkout.id, current.version, { method: 'CASH' });
      expect(switchToCash.status).toBe(409);
      expect(switchToCash.body.error.code).toBe('PAYMENT_ALREADY_PENDING');
      const cancel = await customer.post(`/v1/checkouts/${checkout.id}/cancel`, { reason: 'stuck' }, { idempotencyKey: true });
      expect(cancel.status).toBe(409);
      expect(cancel.body.error.code).toBe('PAYMENT_UNRESOLVED');
      expect((await s.merchant.post(`/v1/businesses/${s.businessId}/checkouts/${checkout.id}/refresh-link`, undefined, { idempotencyKey: true })).status).toBe(409);
    });

    it('returns the checkout to OPEN after an authoritative failure, keeping the original hold', async () => {
      const { customer, checkout, attempt } = await providerSale(s);
      const res = await deliverProviderOutcome(t, attempt.id, 'FAILED');
      expect(res.status).toBe(200);
      const row = await t.db.one(`SELECT status, reservation_expires_at, snapshot->>'holdExpiresAt' AS hold FROM checkouts WHERE id = $1`, [checkout.id]);
      expect(row.status).toBe('OPEN');
      expect(new Date(row.reservation_expires_at).getTime()).toBe(Date.parse(row.hold));
      expect((await t.db.one(`SELECT status FROM payment_attempts WHERE id = $1`, [attempt.id])).status).toBe('FAILED');
      const current = (await customer.get(`/v1/checkouts/${checkout.id}`)).body.data;
      expect((await payByCash(s, current)).status).toBe(201);
    });

    it('keeps a late capture after expiry as a recoverable exception: no order, reconciliation case, event', async () => {
      const support = await createUser(t.db);
      await addRegionMember(t.db, { regionId: s.regionId, userId: support.id, role: 'SUPPORT' });
      const supportClient = await t.client().actAs(support.id);
      const { customer, checkout, attempt } = await providerSale(s);
      expect((await deliverProviderOutcome(t, attempt.id, 'FAILED', { eventId: 'evt_late_fail' })).status).toBe(200);
      await ageCheckout(t, checkout.id, 601);
      await t.jobs.runNow(CHECKOUT_EXPIRY_JOB);
      expect((await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [checkout.id])).status).toBe('EXPIRED');
      const late = await deliverProviderOutcome(t, attempt.id, 'SUCCEEDED', { eventId: 'evt_late_success' });
      expect(late.status).toBe(200);
      const a = await t.db.one(`SELECT status, applied_to_checkout, captured_at FROM payment_attempts WHERE id = $1`, [attempt.id]);
      expect(a.status).toBe('SUCCEEDED');
      expect(a.applied_to_checkout).toBe(false);
      expect(a.captured_at).not.toBeNull();
      expect((await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [checkout.id])).status).toBe('EXPIRED');
      expect(await count(t, `SELECT 1 FROM orders WHERE checkout_id = $1`, [checkout.id])).toBe(0);
      const kase = await t.db.one(`SELECT * FROM reconciliation_cases WHERE payment_attempt_id = $1`, [attempt.id]);
      expect(kase).toMatchObject({ kind: 'LATE_PAYMENT', status: 'OPEN' });
      const evt = await eventsOf(t, 'payment.reconciliation_required', attempt.id);
      expect(evt).toHaveLength(1);
      expect(evt[0].payload).toEqual({ paymentAttemptId: attempt.id, checkoutId: checkout.id, reason: 'LATE_PAYMENT' });

      const listed = await supportClient.get(`/v1/admin/regions/${s.regionId}/reconciliation-cases`);
      expect(listed.status).toBe(200);
      const mine = listed.body.data.find((c: { id: string }) => c.id === kase.id);
      expect(mine).toMatchObject({ checkoutId: checkout.id, paymentAttemptId: attempt.id, kind: 'LATE_PAYMENT', status: 'OPEN' });
      expect(mine.evidenceSummary).toContain('checkoutStatus=EXPIRED');
      expect((await s.merchant.get(`/v1/admin/regions/${s.regionId}/reconciliation-cases`)).status).toBe(404);
      const view = await customer.get(`/v1/payment-attempts/${attempt.id}`);
      expect(view.body.data.actionRequired).toBe('RECONCILIATION');

      // Recheck: the provider confirms the capture, but the expired checkout cannot accept it (no manual PAID).
      const recheck = await supportClient.post(`/v1/admin/regions/${s.regionId}/reconciliation-cases/${kase.id}/recheck`, undefined, { idempotencyKey: 'recheck-key-0001' });
      expect(recheck.status).toBe(202);
      expect(recheck.body.data).toMatchObject({ id: kase.id, status: 'INVESTIGATING' });
      expect(recheck.body.data.resolution).toContain('refund');
      const replay = await supportClient.post(`/v1/admin/regions/${s.regionId}/reconciliation-cases/${kase.id}/recheck`, undefined, { idempotencyKey: 'recheck-key-0001' });
      expect(replay.status).toBe(202);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(await count(t, `SELECT 1 FROM orders WHERE checkout_id = $1`, [checkout.id])).toBe(0);
    });

    it('routes a payment pending past the bound to ONE reconciliation case without declaring it failed; recheck applies the success', async () => {
      const support = await createUser(t.db);
      await addRegionMember(t.db, { regionId: s.regionId, userId: support.id, role: 'SUPPORT' });
      const supportClient = await t.client().actAs(support.id);
      const { checkout, attempt } = await providerSale(s);
      await ageCheckout(t, checkout.id, 1801);
      await t.jobs.runNow(PENDING_TIMEOUT_JOB);
      await t.jobs.runNow(PENDING_TIMEOUT_JOB);
      await t.jobs.runNow(CHECKOUT_EXPIRY_JOB);
      expect((await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [checkout.id])).status).toBe('PAYMENT_PENDING');
      expect((await t.db.one(`SELECT status FROM payment_attempts WHERE id = $1`, [attempt.id])).status).toBe('PENDING');
      expect(await t.db.query(`SELECT status FROM inventory_reservations WHERE checkout_id = $1`, [checkout.id])).toEqual([{ status: 'HELD' }]);
      const cases = await t.db.query(`SELECT id, kind, status FROM reconciliation_cases WHERE payment_attempt_id = $1`, [attempt.id]);
      expect(cases).toEqual([{ id: expect.any(String), kind: 'PAYMENT_PENDING_TIMEOUT', status: 'OPEN' }]);
      expect(await eventsOf(t, 'payment.reconciliation_required', attempt.id)).toHaveLength(1);

      const ref = (await t.db.one(`SELECT provider_reference FROM payment_attempts WHERE id = $1`, [attempt.id])).provider_reference;
      simulator(t).settle(ref, 'SUCCEEDED');
      const recheck = await supportClient.post(`/v1/admin/regions/${s.regionId}/reconciliation-cases/${cases[0].id}/recheck`, undefined, { idempotencyKey: true });
      expect(recheck.status).toBe(202);
      expect(recheck.body.data.status).toBe('RESOLVED');
      expect((await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [checkout.id])).status).toBe('PAID');
      expect(await count(t, `SELECT 1 FROM orders WHERE checkout_id = $1`, [checkout.id])).toBe(1);
    });

    it('resumes a provider attempt whose creation call hit an outage, so the checkout can be resolved instead of frozen', async () => {
      const support = await createUser(t.db);
      await addRegionMember(t.db, { regionId: s.regionId, userId: support.id, role: 'SUPPORT' });
      const supportClient = await t.client().actAs(support.id);
      const customer = await newCustomer(t);
      const o = await openAndClaim(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      simulator(t).simulatePaymentOutage(true);
      const res = await startProviderPayment(customer, o.checkout.id, o.checkout.version);
      simulator(t).simulatePaymentOutage(false);
      expect(res.status).toBe(503);
      const stuck = await t.db.one(`SELECT id, status, provider_reference FROM payment_attempts WHERE checkout_id = $1`, [o.checkout.id]);
      expect(stuck).toMatchObject({ status: 'CREATED', provider_reference: null });

      await ageCheckout(t, o.checkout.id, 1801);
      await t.jobs.runNow(PENDING_TIMEOUT_JOB);
      const resumed = await t.db.one(`SELECT status, provider_reference FROM payment_attempts WHERE id = $1`, [stuck.id]);
      expect(resumed.status).toBe('PENDING');
      expect(resumed.provider_reference).toMatch(/^sim_pay_/);
      const kase = await t.db.one(`SELECT id, kind FROM reconciliation_cases WHERE payment_attempt_id = $1`, [stuck.id]);
      expect(kase.kind).toBe('PAYMENT_PENDING_TIMEOUT');

      // The provider now reports the never-completed payment as cancelled: recheck resolves it and frees the checkout.
      simulator(t).settle(resumed.provider_reference, 'CANCELLED');
      const recheck = await supportClient.post(`/v1/admin/regions/${s.regionId}/reconciliation-cases/${kase.id}/recheck`, undefined, {
        idempotencyKey: true,
      });
      expect(recheck.status).toBe(202);
      expect(recheck.body.data.status).toBe('RESOLVED');
      expect((await t.db.one(`SELECT status FROM payment_attempts WHERE id = $1`, [stuck.id])).status).toBe('CANCELLED');
      expect((await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [o.checkout.id])).status).not.toBe('PAYMENT_PENDING');
      expect(await count(t, `SELECT 1 FROM orders WHERE checkout_id = $1`, [o.checkout.id])).toBe(0);
    });

    it('expires an unconfirmed cash selection pending past the bound (no money moved)', async () => {
      const customer = await newCustomer(t);
      const o = await openAndClaim(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      const sel = await startProviderPayment(customer, o.checkout.id, o.checkout.version, { method: 'CASH' });
      await ageCheckout(t, o.checkout.id, 1801);
      await t.jobs.runNow(PENDING_TIMEOUT_JOB);
      expect((await t.db.one(`SELECT status FROM payment_attempts WHERE id = $1`, [sel.body.data.id])).status).toBe('CANCELLED');
      expect((await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [o.checkout.id])).status).toBe('EXPIRED');
      expect(await t.db.query(`SELECT status FROM inventory_reservations WHERE checkout_id = $1`, [o.checkout.id])).toEqual([{ status: 'EXPIRED' }]);
      expect(await eventsOf(t, 'checkout.expired', o.checkout.id)).toHaveLength(1);
    });

    it('drives the simulator through the demo endpoint only for the bound payer', async () => {
      const { customer, checkout, attempt } = await providerSale(s);
      const stranger = await newCustomer(t);
      expect((await stranger.post(`/v1/demo/payment-simulator/attempts/${attempt.id}/complete`, { outcome: 'SUCCEEDED' })).status).toBe(404);
      const res = await customer.post(`/v1/demo/payment-simulator/attempts/${attempt.id}/complete`, { outcome: 'SUCCEEDED' });
      expect(res.status).toBe(201);
      expect(res.body.data.accepted).toBe(true);
      expect((await customer.get(`/v1/checkouts/${checkout.id}`)).body.data.status).toBe('PAID');
    });

    it('the demo driver gives a finished simulated payment no second outcome (no capture on an unpaid checkout)', async () => {
      const { customer, checkout, attempt } = await providerSale(s);
      const path = `/v1/demo/payment-simulator/attempts/${attempt.id}/complete`;
      expect((await customer.post(path, { outcome: 'FAILED' })).status).toBe(201);
      expect((await customer.get(`/v1/checkouts/${checkout.id}`)).body.data.status).toBe('OPEN');
      const second = await customer.post(path, { outcome: 'SUCCEEDED' });
      expect(second.status).toBe(409);
      expect(second.body.error.code).toBe('PAYMENT_STATE_CONFLICT');
      expect(second.body.error.details).toEqual([{ status: 'FAILED' }]);
      expect((await t.db.one(`SELECT status, applied_to_checkout FROM payment_attempts WHERE id = $1`, [attempt.id]))).toEqual({
        status: 'FAILED',
        applied_to_checkout: false,
      });
      const after = await customer.get(`/v1/checkouts/${checkout.id}`);
      expect(after.body.data.status).toBe('OPEN');
      expect(after.body.data.orderIds ?? []).toEqual([]);
      expect(await t.db.query(`SELECT 1 FROM reconciliation_cases WHERE checkout_id = $1`, [checkout.id])).toHaveLength(0);
    });

    it('lets a guest pay through the provider and see the attempt; merchants read it, strangers cannot', async () => {
      const guest = await newGuest(t);
      const { attempt } = await providerSale(s, guest);
      expect((await guest.get(`/v1/payment-attempts/${attempt.id}`)).status).toBe(200);
      expect((await s.merchant.get(`/v1/payment-attempts/${attempt.id}`)).status).toBe(200);
      expect((await (await newCustomer(t)).get(`/v1/payment-attempts/${attempt.id}`)).status).toBe(404);
    });
  });

  describe('createRealtimeTicket', () => {
    it('issues a hashed, single-use, short-lived ticket only for readable resources', async () => {
      const s = await createSaleSetup(t);
      const payer = await newCustomer(t);
      const o = await openAndClaim(t, s, payer, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      const res = await payer.post('/v1/realtime/ticket', { resourceType: 'CHECKOUT', resourceId: o.checkout.id });
      expect(res.status).toBe(201);
      const { ticket, expiresAt } = res.body.data;
      expect(Date.parse(expiresAt) - Date.now()).toBeLessThanOrEqual(60_000);
      expect(JSON.stringify(await t.db.query(`SELECT * FROM realtime_tickets`))).not.toContain(ticket);
      const stranger = await newCustomer(t);
      expect((await stranger.post('/v1/realtime/ticket', { resourceType: 'CHECKOUT', resourceId: o.checkout.id })).status).toBe(404);
      expect((await s.merchant.post('/v1/realtime/ticket', { resourceType: 'CHECKOUT', resourceId: o.checkout.id })).status).toBe(201);
      expect((await payer.post('/v1/realtime/ticket', { resourceType: 'PASSPORT', resourceId: o.checkout.id })).status).toBe(404);
      expect((await payer.post('/v1/realtime/ticket', { resourceType: 'CHECKOUT', resourceId: o.checkout.id }, { noCsrf: true })).status).toBe(403);

      const realtime = t.app.get(RealtimeService);
      expect(await realtime.consume(ticket)).toMatchObject({ resourceType: 'CHECKOUT', resourceId: o.checkout.id, userId: payer.userId });
      expect(await realtime.consume(ticket)).toBeNull();
      const expired = (await payer.post('/v1/realtime/ticket', { resourceType: 'CHECKOUT', resourceId: o.checkout.id })).body.data.ticket;
      await t.db.exec(`UPDATE realtime_tickets SET expires_at = now() - interval '1 second' WHERE consumed_at IS NULL`);
      expect(await realtime.consume(expired)).toBeNull();
    });
  });
});
