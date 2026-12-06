import { AppConfig } from '../../src/core/config/app-config';
import { buildReconciliationReport } from '../../src/core/ops/reconciliation-report';
import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { DemoWalletPrivacyContributor } from '../../src/features/demo-wallet/demo-wallet.privacy';
import { TestClient } from '../support/client';
import { confirmCashReturn, fullRefundBody, orderLinesOf, requestRefund, saleState } from '../support/factories/refunds';
import { createDraftCheckout, createSaleSetup, eventsOf, newCustomer, newGuest, openAndClaim, SaleSetup, startProviderPayment } from '../support/factories/sale';
import { createTestApp, TestApp } from '../support/harness';
import { urlFor } from '../support/test-db';

/** BE-033 AirPay demo wallet: simulated balances, wallet payments through the shared finalization, wallet refunds. */
describe('BE-033 demo wallet', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.app.get(RateLimiter).reset());

  const WALLET = '/v1/me/demo-wallet';
  const credit = (c: TestClient, amountMinor: number, idempotencyKey: string | true = true) =>
    c.post(`${WALLET}/credits`, { amountMinor }, { idempotencyKey });
  const payWithWallet = (c: TestClient, checkout: { id: string; version: number }, idempotencyKey?: string) =>
    startProviderPayment(c, checkout.id, checkout.version, { method: 'DEMO_WALLET', idempotencyKey });
  const balanceOf = async (c: TestClient) => (await c.get(WALLET)).body.data.balanceMinor as number;
  const merchantBalance = async (businessId: string) =>
    Number(
      (
        await t.db.one<{ b: number }>(
          `SELECT COALESCE((SELECT sum(amount_minor) FROM demo_wallet_transfers WHERE credit_account_id = a.id), 0)
                - COALESCE((SELECT sum(amount_minor) FROM demo_wallet_transfers WHERE debit_account_id = a.id), 0) AS b
             FROM demo_wallet_accounts a WHERE a.kind = 'MERCHANT' AND a.business_id = $1`,
          [businessId],
        )
      ).b,
    );
  const transfersOfAttempt = (attemptId: string) =>
    t.db.query(`SELECT amount_minor, refund_id, reversal_of FROM demo_wallet_transfers WHERE payment_attempt_id = $1 ORDER BY created_at, id`, [attemptId]);

  /** Runs `fn` with temporarily changed environment flags (restored afterwards). */
  async function withEnv(overrides: { APP_ENV?: 'staging' | 'production' | 'test'; DEMO_FEATURES_ENABLED?: boolean }, fn: () => Promise<void>) {
    const env = t.app.get(AppConfig).env;
    const saved = { APP_ENV: env.APP_ENV, DEMO_FEATURES_ENABLED: env.DEMO_FEATURES_ENABLED };
    Object.assign(env, overrides);
    try {
      await fn();
    } finally {
      Object.assign(env, saved);
    }
  }

  describe('wallet balance, history and demo credit', () => {
    it('starts empty, simulated, and only for a signed-in user', async () => {
      const c = await newCustomer(t);
      const res = await c.get(WALLET);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ currency: 'AED', balanceMinor: 0, isSimulated: true, transactions: [] });
      expect(res.body.data.accountId).toEqual(expect.any(String));
      expect((await t.client().get(WALLET)).status).toBe(401);
      expect((await (await newGuest(t)).get(WALLET)).status).toBe(401);
    });

    it('adds demo credit idempotently, lists history and audits each credit', async () => {
      const c = await newCustomer(t);
      const first = await credit(c, 25_000, 'wallet-credit-key-0001');
      expect(first.status).toBe(201);
      expect(first.body.data).toMatchObject({ balanceMinor: 25_000, isSimulated: true });
      expect(first.body.data.transactions).toEqual([
        { id: expect.any(String), amountMinor: 25_000, reason: expect.stringContaining('simulated'), createdAt: expect.any(String) },
      ]);
      const replay = await credit(c, 25_000, 'wallet-credit-key-0001');
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.balanceMinor).toBe(25_000);
      // Same key, different body: refused, never a second credit.
      expect((await credit(c, 30_000, 'wallet-credit-key-0001')).status).toBe(409);

      const second = await credit(c, 5_000);
      expect(second.body.data.balanceMinor).toBe(30_000);
      const wallet = (await c.get(WALLET)).body.data;
      expect(wallet.balanceMinor).toBe(30_000);
      expect(wallet.transactions.map((x: { amountMinor: number }) => x.amountMinor)).toEqual([5_000, 25_000]);

      const audits = await t.db.query(`SELECT actor_user_id, detail FROM audit_events WHERE action = 'demo_wallet.credited' AND actor_user_id = $1`, [c.userId]);
      expect(audits).toHaveLength(2);
      expect(audits[0].detail).toMatchObject({ isSimulated: true, source: 'DEMO_ISSUER' });
      const issued = await t.db.query(
        `SELECT t.amount_minor FROM demo_wallet_transfers t JOIN demo_wallet_accounts d ON d.id = t.debit_account_id
           JOIN demo_wallet_accounts u ON u.id = t.credit_account_id
          WHERE d.kind = 'DEMO_ISSUER' AND u.user_id = $1`,
        [c.userId],
      );
      expect(issued.map((r) => Number(r.amount_minor)).sort((a, b) => a - b)).toEqual([5_000, 25_000]);
    });

    it('validates the amount, requires an Idempotency-Key and CSRF, and caps the balance', async () => {
      const c = await newCustomer(t);
      for (const amountMinor of [0, -1, 100_001, 1.5]) expect((await credit(c, amountMinor)).status).toBe(400);
      expect((await c.post(`${WALLET}/credits`, { amountMinor: 1_000, extra: true }, { idempotencyKey: true })).status).toBe(400);
      expect((await c.post(`${WALLET}/credits`, { amountMinor: 1_000 })).status).toBe(400);
      expect((await c.post(`${WALLET}/credits`, { amountMinor: 1_000 }, { idempotencyKey: true, noCsrf: true })).status).toBe(403);
      for (let i = 0; i < 5; i++) expect((await credit(c, 100_000)).status).toBe(201);
      const over = await credit(c, 1);
      expect(over.status).toBe(422);
      expect(over.body.error.code).toBe('DEMO_CREDIT_LIMIT');
      expect(await balanceOf(c)).toBe(500_000);
    });

    it('is hidden (404) and not offered outside demo environments', async () => {
      const c = await newCustomer(t);
      const s = await createSaleSetup(t);
      const o = await openAndClaim(t, s, c, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      for (const overrides of [{ DEMO_FEATURES_ENABLED: false }, { APP_ENV: 'staging' as const }]) {
        await withEnv(overrides, async () => {
          expect((await c.get(WALLET)).status).toBe(404);
          expect((await credit(c, 1_000)).status).toBe(404);
          // New sales do not offer it; a sale frozen earlier with it still cannot be paid from the wallet.
          expect((await createDraftCheckout(s)).allowedMethods).not.toContain('DEMO_WALLET');
          const pay = await payWithWallet(c, o.checkout);
          expect(pay.status).toBe(403);
          expect(pay.body.error.code).toBe('FEATURE_DISABLED');
        });
      }
      expect((await t.db.query(`SELECT 1 FROM demo_wallet_accounts WHERE user_id = $1`, [c.userId]))).toHaveLength(0);
      expect((await c.get(`/v1/checkouts/${o.checkout.id}`)).body.data.allowedMethods).toContain('DEMO_WALLET');
    });
  });

  describe('paying a checkout with the demo wallet', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { passportProgram: true, stock: 200 });
    });

    it('pays through the shared finalization: PAID checkout, order, receipt, one stamp, balanced ledger', async () => {
      const customer = await newCustomer(t);
      await credit(customer, 20_000);
      const merchantBefore = await t.db.maybeOne(`SELECT 1 FROM demo_wallet_accounts WHERE business_id = $1`, [s.businessId]);
      const startMerchant = merchantBefore ? await merchantBalance(s.businessId) : 0;
      const o = await openAndClaim(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 2 }] });
      expect(o.checkout.allowedMethods).toContain('DEMO_WALLET');

      const res = await payWithWallet(customer, o.checkout, 'wallet-pay-key-0001');
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ method: 'DEMO_WALLET', status: 'SUCCEEDED', assurance: 'SIMULATED', isSimulated: true, amountMinor: 9000, actionRequired: 'NONE' });
      const attemptId = res.body.data.id as string;

      const checkout = (await customer.get(`/v1/checkouts/${o.checkout.id}`)).body.data;
      expect(checkout.status).toBe('PAID');
      const orderId = checkout.orderIds[0] as string;
      expect(await saleState(t, orderId)).toMatchObject({ checkout_status: 'PAID', attempt_status: 'SUCCEEDED', financial_status: 'PAID', order_status: 'CONFIRMED' });
      const order = await customer.get(`/v1/orders/${orderId}`);
      expect(order.body.data).toMatchObject({ status: 'CONFIRMED', financialStatus: 'PAID', assurance: 'SIMULATED' });
      const receipt = await customer.get(`/v1/orders/${orderId}/receipt`);
      expect(receipt.status).toBe(200);
      expect(receipt.body.data).toMatchObject({ isDemo: true, refunds: [], order: { id: orderId, money: { totalMinor: 9000 } } });

      // Money moved once: payer → merchant, linked to the attempt; stock consumed; events once.
      expect(await balanceOf(customer)).toBe(11_000);
      expect(await merchantBalance(s.businessId)).toBe(startMerchant + 9000);
      expect(await transfersOfAttempt(attemptId)).toEqual([{ amount_minor: 9000, refund_id: null, reversal_of: null }]);
      expect(await eventsOf(t, 'payment.succeeded', attemptId)).toHaveLength(1);
      expect(await eventsOf(t, 'order.confirmed', orderId)).toHaveLength(1);
      const history = (await customer.get(WALLET)).body.data.transactions;
      expect(history[0]).toMatchObject({ amountMinor: -9000, reason: expect.stringContaining('Payment to') });
      const audit = await t.db.one(`SELECT actor_user_id, detail FROM audit_events WHERE action = 'payment.demo_wallet_paid' AND resource_id = $1`, [attemptId]);
      expect(audit).toMatchObject({ actor_user_id: customer.userId, detail: { assurance: 'SIMULATED', orderIds: [orderId] } });

      // Replay of the same submission returns the same attempt and never debits twice.
      const replay = await payWithWallet(customer, o.checkout, 'wallet-pay-key-0001');
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.id).toBe(attemptId);
      // A second submission with another key finds the checkout paid.
      const again = await payWithWallet(customer, o.checkout);
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('CHECKOUT_ALREADY_PAID');
      expect(await balanceOf(customer)).toBe(11_000);

      // Merchant handover completes the order: the purchase stamp follows exactly once (same path as card sales).
      const version = (await t.db.one(`SELECT version FROM orders WHERE id = $1`, [orderId])).version;
      const done = await s.merchant.post(
        `/v1/businesses/${s.businessId}/orders/${orderId}/fulfillment`,
        { toStatus: 'COMPLETED', evidence: 'Handed over at the counter (synthetic)' },
        { idempotencyKey: true, ifMatch: version },
      );
      expect(done.status).toBe(201);
      await t.drainOutbox();
      await t.drainOutbox();
      const stamps = await t.db.query(`SELECT status, user_id, assurance FROM stamps WHERE order_id = $1`, [orderId]);
      expect(stamps).toEqual([{ status: 'ACTIVE', user_id: customer.userId, assurance: 'SIMULATED' }]);
    });

    it('refuses an insufficient balance with a clear code and applies nothing; the same key works after a top-up', async () => {
      const customer = await newCustomer(t);
      await credit(customer, 1_000);
      const o = await openAndClaim(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 2 }] });
      const res = await payWithWallet(customer, o.checkout, 'wallet-pay-key-0002');
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('INSUFFICIENT_DEMO_BALANCE');
      expect(res.body.error.details).toEqual([{ balanceMinor: 1_000, requiredMinor: 9000 }]);
      expect(await t.db.query(`SELECT id FROM payment_attempts WHERE checkout_id = $1`, [o.checkout.id])).toHaveLength(0);
      expect((await customer.get(`/v1/checkouts/${o.checkout.id}`)).body.data.status).toBe('OPEN');
      expect(await balanceOf(customer)).toBe(1_000);

      await credit(customer, 8_000);
      const retry = await payWithWallet(customer, o.checkout, 'wallet-pay-key-0002');
      expect(retry.status).toBe(201);
      expect(retry.body.data.status).toBe('SUCCEEDED');
      expect(await balanceOf(customer)).toBe(0);
    });

    it('serializes two simultaneous spends from one wallet: only the covered one succeeds', async () => {
      const customer = await newCustomer(t);
      await credit(customer, 10_000);
      const a = await openAndClaim(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 2 }] });
      const b = await openAndClaim(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 2 }] });
      const results = await Promise.all([payWithWallet(customer, a.checkout), payWithWallet(customer, b.checkout)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
      expect(results.find((r) => r.status === 422)!.body.error.code).toBe('INSUFFICIENT_DEMO_BALANCE');
      expect(await balanceOf(customer)).toBe(1_000);
      const debits = await t.db.query(
        `SELECT t.amount_minor FROM demo_wallet_transfers t JOIN demo_wallet_accounts u ON u.id = t.debit_account_id WHERE u.user_id = $1`,
        [customer.userId],
      );
      expect(debits).toEqual([{ amount_minor: 9000 }]);
    });

    it('debits once for concurrent duplicate submissions (same key or different keys)', async () => {
      const customer = await newCustomer(t);
      await credit(customer, 50_000);
      const o = await openAndClaim(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 2 }] });
      const same = await Promise.all([payWithWallet(customer, o.checkout, 'wallet-dup-key-0003'), payWithWallet(customer, o.checkout, 'wallet-dup-key-0003')]);
      expect(same.map((r) => r.status)).toEqual([201, 201]);
      expect(same[0].body.data.id).toBe(same[1].body.data.id);

      const p = await openAndClaim(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 2 }] });
      const different = await Promise.all([payWithWallet(customer, p.checkout), payWithWallet(customer, p.checkout)]);
      expect(different.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await balanceOf(customer)).toBe(50_000 - 2 * 9000);
      const applied = await t.db.query(`SELECT id FROM payment_attempts WHERE checkout_id = ANY($1::uuid[]) AND applied_to_checkout`, [[o.checkout.id, p.checkout.id]]);
      expect(applied).toHaveLength(2);
    });

    it('needs a signed-in bound payer: guests and strangers cannot pay from a wallet', async () => {
      const guest = await newGuest(t);
      const g = await openAndClaim(t, s, guest, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      const res = await payWithWallet(guest, g.checkout);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('METHOD_UNAVAILABLE');
      const customer = await newCustomer(t);
      const o = await openAndClaim(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 1 }] });
      const stranger = await newCustomer(t);
      await credit(stranger, 10_000);
      expect((await payWithWallet(stranger, o.checkout)).status).toBe(404);
      expect(await balanceOf(stranger)).toBe(10_000);
    });
  });

  describe('refunds of wallet payments (BE-020)', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 200 });
    });

    async function walletSale(customer: TestClient) {
      await credit(customer, 9000);
      const o = await openAndClaim(t, s, customer, { lines: [{ variantId: s.variantId, quantity: 2 }] });
      const paid = await payWithWallet(customer, o.checkout);
      if (paid.status !== 201) throw new Error(`wallet payment failed: ${paid.status} ${JSON.stringify(paid.body)}`);
      const order = await t.db.one<{ id: string }>(`SELECT id FROM orders WHERE checkout_id = $1`, [o.checkout.id]);
      return { attemptId: paid.body.data.id as string, orderId: order.id };
    }

    it('returns partial then full refunds to the wallet at once, retry-safe, never more than paid', async () => {
      const customer = await newCustomer(t);
      const sale = await walletSale(customer);
      expect(await balanceOf(customer)).toBe(0);
      const merchantAfterSale = await merchantBalance(s.businessId);
      const [line] = await orderLinesOf(t, sale.orderId);

      const partialBody = {
        lines: [{ orderLineId: line.id, kind: 'MERCHANDISE' as const, quantity: 1, amountMinor: 4500 }],
        reason: 'One box damaged (synthetic)',
        restockPolicy: 'NONE' as const,
      };
      const partial = await requestRefund(s.merchant, s.businessId, sale.orderId, partialBody, { idempotencyKey: 'wallet-refund-key-0001' });
      expect(partial.status).toBe(202);
      expect(partial.body.data).toMatchObject({ amountMinor: 4500, status: 'SUCCEEDED' });
      const partialId = partial.body.data.id as string;
      expect(await balanceOf(customer)).toBe(4500);
      expect(await merchantBalance(s.businessId)).toBe(merchantAfterSale - 4500);
      expect(await saleState(t, sale.orderId)).toMatchObject({ financial_status: 'PARTIALLY_REFUNDED', attempt_status: 'PARTIALLY_REFUNDED' });
      expect(await eventsOf(t, 'refund.succeeded', partialId)).toHaveLength(1);
      const requested = await t.db.one(`SELECT detail FROM audit_events WHERE action = 'refund.requested' AND resource_id = $1`, [partialId]);
      expect(requested.detail).toMatchObject({ channel: 'DEMO_WALLET' });

      // Retry (same key) is replayed: no second reversal.
      const replay = await requestRefund(s.merchant, s.businessId, sale.orderId, partialBody, { idempotencyKey: 'wallet-refund-key-0001' });
      expect(replay.status).toBe(202);
      expect(replay.body.data.id).toBe(partialId);
      expect(await balanceOf(customer)).toBe(4500);

      // The rest, then nothing more.
      const rest = await requestRefund(s.merchant, s.businessId, sale.orderId, partialBody);
      expect(rest.status).toBe(202);
      expect(rest.body.data).toMatchObject({ amountMinor: 4500, status: 'SUCCEEDED' });
      expect(await balanceOf(customer)).toBe(9000);
      expect(await saleState(t, sale.orderId)).toMatchObject({ financial_status: 'REFUNDED', attempt_status: 'REFUNDED' });
      const over = await requestRefund(s.merchant, s.businessId, sale.orderId, partialBody);
      expect(over.status).toBe(409);
      expect(await balanceOf(customer)).toBe(9000);

      const transfers = await transfersOfAttempt(sale.attemptId);
      expect(transfers).toHaveLength(3);
      expect(transfers.filter((x) => x.reversal_of).map((x) => x.amount_minor)).toEqual([4500, 4500]);
      const receipt = (await customer.get(`/v1/orders/${sale.orderId}/receipt`)).body.data;
      expect(receipt.refunds.map((r: { status: string }) => r.status)).toEqual(['SUCCEEDED', 'SUCCEEDED']);
    });

    it('full refund in one request; the merchant confirmation route does not apply', async () => {
      const customer = await newCustomer(t);
      const sale = await walletSale(customer);
      const res = await requestRefund(s.merchant, s.businessId, sale.orderId, fullRefundBody(await orderLinesOf(t, sale.orderId)));
      expect(res.status).toBe(202);
      expect(res.body.data).toMatchObject({ amountMinor: 9000, status: 'SUCCEEDED' });
      expect(await balanceOf(customer)).toBe(9000);
      const confirm = await confirmCashReturn(s.merchant, s.businessId, res.body.data.id, 9000);
      expect(confirm.status).toBe(409);
      expect(await balanceOf(customer)).toBe(9000);
    });
  });

  describe('ledger invariants, immutability and privacy export', () => {
    it('keeps the ledger balanced and passes the reconciliation wallet checks', async () => {
      const { sum } = await t.db.one<{ sum: number }>(
        `SELECT COALESCE(sum(b), 0)::bigint AS sum FROM (
           SELECT COALESCE((SELECT sum(amount_minor) FROM demo_wallet_transfers WHERE credit_account_id = a.id), 0)
                - COALESCE((SELECT sum(amount_minor) FROM demo_wallet_transfers WHERE debit_account_id = a.id), 0) AS b
             FROM demo_wallet_accounts a) x`,
      );
      expect(Number(sum)).toBe(0);
      const { n } = await t.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM demo_wallet_transfers`);
      expect(n).toBeGreaterThan(10);
      const report = await buildReconciliationReport(urlFor(t.dbName));
      const wallet = report.checks.filter((c) => c.name.startsWith('demo_wallet_'));
      expect(wallet.map((c) => c.name).sort()).toEqual([
        'demo_wallet_negative_balance',
        'demo_wallet_payment_transfer',
        'demo_wallet_refund_transfer',
        'demo_wallet_reversals_within_payment',
      ]);
      expect(wallet.every((c) => c.count === 0)).toBe(true);
    });

    it('rejects updates and deletes of transfers (append-only)', async () => {
      const row = await t.db.one<{ id: string }>(`SELECT id FROM demo_wallet_transfers LIMIT 1`);
      await expect(t.db.exec(`UPDATE demo_wallet_transfers SET amount_minor = 1 WHERE id = $1`, [row.id])).rejects.toThrow(/append-only/);
      await expect(t.db.exec(`DELETE FROM demo_wallet_transfers WHERE id = $1`, [row.id])).rejects.toThrow(/append-only/);
    });

    it('exports the user’s own wallet history and retains transfers on erasure', async () => {
      const customer = await newCustomer(t);
      await credit(customer, 7_000);
      const contributor = t.app.get(DemoWalletPrivacyContributor);
      const exported = await contributor.export(customer.userId!);
      expect(exported).toMatchObject({ currency: 'AED', isSimulated: true, balanceMinor: 7_000 });
      expect(exported!.transactions).toEqual([expect.objectContaining({ kind: 'DEMO_CREDIT', amountMinor: 7_000 })]);
      expect(await contributor.export((await newCustomer(t)).userId!)).toBeUndefined();
      expect(await contributor.erase(customer.userId!)).toEqual({ walletTransfersRetained: 1 });
      expect(await balanceOf(customer)).toBe(7_000);
    });
  });
});
