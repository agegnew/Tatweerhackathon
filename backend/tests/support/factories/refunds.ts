import { ProviderOutcome } from '../../../src/core/integrations/payments/payment-provider';
import { SimulatorWebhookSpec } from '../../../src/core/integrations/payments/simulator-payment-provider';
import { REFUND_PROVIDER_SYNC_JOB } from '../../../src/features/refunds/refund-settlement.service';
import { TestClient } from '../client';
import type { TestApp } from '../harness';
import { deliverProviderOutcome, deliverWebhook, Lines, newCustomer, openAndClaim, SaleSetup, simulator, startProviderPayment } from './sale';

/**
 * Refund helpers (BE-020) over the REAL HTTP API:
 *
 *   const sale = await completeCashSale(t, s, customer);                          // sale.ts
 *   const lines = await orderLinesOf(t, sale.orderId);
 *   const res = await requestRefund(s.merchant, s.businessId, sale.orderId, fullRefundBody(lines));
 *   await confirmCashReturn(s.merchant, s.businessId, res.body.data.id, res.body.data.amountMinor);
 *
 * Provider path: `providerCardSale(t, s)` (paid through a signed simulator webhook), `requestRefund(...)`, then
 * `syncProviderRefunds(t)` (submission/recheck job) and `deliverRefundOutcome(t, refundId, 'SUCCEEDED')`.
 */

export interface OrderLineRow {
  id: string;
  variant_id: string;
  quantity: number;
  paid_minor: number;
}

export interface RefundBody {
  lines: Array<{ orderLineId?: string; kind: 'MERCHANDISE' | 'DELIVERY' | 'FEE'; quantity?: number; amountMinor: number }>;
  reason: string;
  restockPolicy: 'NONE' | 'INSPECT' | 'RESTOCK';
}

/** Immutable order lines of an order (refund allocation input), in creation order. */
export function orderLinesOf(t: TestApp, orderId: string) {
  return t.db.query<OrderLineRow>(`SELECT id, variant_id, quantity, paid_minor FROM order_lines WHERE order_id = $1 ORDER BY created_at, id`, [orderId]);
}

/** Every line, full quantity and full paid allocation. */
export function fullRefundBody(lines: OrderLineRow[], opts: { restockPolicy?: RefundBody['restockPolicy']; reason?: string } = {}): RefundBody {
  return {
    lines: lines.map((l) => ({ orderLineId: l.id, kind: 'MERCHANDISE' as const, quantity: l.quantity, amountMinor: l.paid_minor })),
    reason: opts.reason ?? 'Customer returned the goods (synthetic)',
    restockPolicy: opts.restockPolicy ?? 'NONE',
  };
}

/** requestRefund. Returns the raw response (202 + Refund on success). */
export function requestRefund(client: TestClient, businessId: string, orderId: string, body: RefundBody, opts: { idempotencyKey?: string } = {}) {
  return client.post(`/v1/businesses/${businessId}/orders/${orderId}/refunds`, body, { idempotencyKey: opts.idempotencyKey ?? true });
}

/** confirmManualRefund for a cash refund (exact amount, cash handed back). */
export function confirmCashReturn(client: TestClient, businessId: string, refundId: string, returnedMinor: number, opts: { idempotencyKey?: string } = {}) {
  return client.post(
    `/v1/businesses/${businessId}/refunds/${refundId}/confirm-manual-return`,
    { returnedMinor, cashReturnedConfirmed: true, reason: 'Cash handed back at the counter (synthetic)' },
    { idempotencyKey: opts.idempotencyKey ?? true },
  );
}

/** Raw confirmManualRefund. */
export function confirmManualReturn(client: TestClient, businessId: string, refundId: string, body: Record<string, unknown>, opts: { idempotencyKey?: string } = {}) {
  return client.post(`/v1/businesses/${businessId}/refunds/${refundId}/confirm-manual-return`, body, { idempotencyKey: opts.idempotencyKey ?? true });
}

/** Moves the session's authentication time into the past so @RecentAuth operations require a step-up. */
export async function makeAuthStale(t: TestApp, client: TestClient, seconds = 7200) {
  await t.db.exec(`UPDATE sessions SET authenticated_at = now() - make_interval(secs => $2) WHERE user_id = $1`, [client.userId, seconds]);
}

/** A sale paid through the simulated provider (signed webhook): order CONFIRMED, attempt captured and applied. */
export async function providerCardSale(t: TestApp, s: SaleSetup, opts: { payer?: TestClient; lines?: Lines } = {}) {
  const customer = opts.payer ?? (await newCustomer(t));
  const o = await openAndClaim(t, s, customer, { lines: opts.lines ?? [{ variantId: s.variantId, quantity: 2 }] });
  const started = await startProviderPayment(customer, o.checkout.id, o.checkout.version);
  if (started.status !== 201) throw new Error(`createPaymentAttempt failed: ${started.status} ${JSON.stringify(started.body)}`);
  const hook = await deliverProviderOutcome(t, started.body.data.id, 'SUCCEEDED');
  if (hook.status !== 200) throw new Error(`payment webhook failed: ${hook.status} ${JSON.stringify(hook.body)}`);
  const order = await t.db.one<{ id: string }>(`SELECT id FROM orders WHERE checkout_id = $1`, [o.checkout.id]);
  return { customer, checkoutId: o.checkout.id as string, attemptId: started.body.data.id as string, orderId: order.id };
}

/** Runs the refund provider job (awaits in-flight submissions, submits REQUESTED refunds, rechecks PENDING ones). */
export function syncProviderRefunds(t: TestApp) {
  return t.jobs.runNow(REFUND_PROVIDER_SYNC_JOB);
}

/** Provider reference of a submitted refund (null until the provider acknowledged it). */
export async function refundReferenceOf(t: TestApp, refundId: string): Promise<string | null> {
  return (await t.db.one<{ provider_reference: string | null }>(`SELECT provider_reference FROM refunds WHERE id = $1`, [refundId])).provider_reference;
}

/**
 * Settles a simulated provider refund and delivers its signed refund webhook through the real endpoint. Runs the
 * sync job first when the refund has not been submitted yet. Overrides forge mismatches or redeliveries.
 */
export async function deliverRefundOutcome(t: TestApp, refundId: string, outcome: ProviderOutcome, overrides: Partial<SimulatorWebhookSpec> = {}, opts: { settle?: boolean } = {}) {
  let ref = await refundReferenceOf(t, refundId);
  if (!ref) {
    await syncProviderRefunds(t);
    ref = await refundReferenceOf(t, refundId);
  }
  if (!ref) throw new Error(`refund ${refundId} has no provider reference`);
  const sim = simulator(t);
  if (outcome !== 'PENDING' && opts.settle !== false) sim.settleRefund(ref, outcome);
  const hook = sim.refundWebhookFor(ref, outcome, overrides);
  return deliverWebhook(t, hook.rawBody, hook.headers);
}

/** Current refund row. */
export function refundRow(t: TestApp, refundId: string) {
  return t.db.one(`SELECT * FROM refunds WHERE id = $1`, [refundId]);
}

/** Money/fulfillment facts that refunds must (not) change. */
export async function saleState(t: TestApp, orderId: string) {
  return t.db.one<{ order_status: string; financial_status: string; attempt_status: string; checkout_status: string; fulfillment_status: string }>(
    `SELECT o.status AS order_status, o.financial_status, pa.status AS attempt_status, c.status AS checkout_status, f.status AS fulfillment_status
       FROM orders o JOIN checkouts c ON c.id = o.checkout_id
       JOIN payment_attempts pa ON pa.checkout_id = c.id AND pa.applied_to_checkout
       LEFT JOIN fulfillments f ON f.order_id = o.id
      WHERE o.id = $1`,
    [orderId],
  );
}

/** on_hand of a variant at a branch. */
export async function onHand(t: TestApp, branchId: string, variantId: string): Promise<number> {
  const r = await t.db.maybeOne<{ on_hand: number }>(`SELECT on_hand FROM inventory_balances WHERE branch_id = $1 AND variant_id = $2`, [branchId, variantId]);
  return r?.on_hand ?? 0;
}
