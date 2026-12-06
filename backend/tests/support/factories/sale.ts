import request from 'supertest';
import { PaymentProvider, ProviderOutcome } from '../../../src/core/integrations/payments/payment-provider';
import {
  buildSimulatorWebhook,
  SimulatorPaymentProvider,
  SimulatorWebhookSpec,
  signSimulatorWebhook as signRaw,
} from '../../../src/core/integrations/payments/simulator-payment-provider';
import { TestClient } from '../client';
import type { TestApp } from '../harness';
import { createProduct } from './catalog';
import { addMember, createMerchantWorld, createUser } from './identity';
import { createPassportProgram } from './orders-fixtures';

/**
 * Sale-loop helpers (BE-010..BE-015) for integration tests: they drive the REAL HTTP API (no SQL shortcuts) so later
 * builders (refunds BE-020, offers BE-022, online orders BE-025) get paid orders exactly as production creates them.
 *
 *   const s = await createSaleSetup(t);                     // verified merchant, branch, product (4500 fils, stock 20)
 *   const o = await openCheckoutFor(t, s);                  // DRAFT → OPEN: stock held, QR token issued
 *   const customer = await newCustomer(t);
 *   await claimAs(customer, o.token, o.checkout.version);   // binds the payer
 *   const paid = await payByCash(s, o.checkout);            // cash + handover → PAID, order COMPLETED
 *   await t.drainOutbox();                                  // passport stamp, notifications…
 *
 * Provider path: `startProviderPayment(customer, checkoutId, version)` then
 * `deliverProviderOutcome(t, attempt.id, 'SUCCEEDED')` (signed simulator webhook through the real endpoint).
 */

export const SIMULATOR_WEBHOOK_PATH = '/v1/webhooks/payments/simulator';

export interface SaleSetup {
  regionId: string;
  businessId: string;
  branchId: string;
  owner: { id: string; phone: string };
  /** Client signed in as the business owner (all permissions, all branches, recent auth). */
  merchant: TestClient;
  productId: string;
  variantId: string;
  priceMinor: number;
}

/** Verified merchant world with one stocked product and a signed-in owner client. */
export async function createSaleSetup(
  t: TestApp,
  opts: { regionId?: string; priceMinor?: number; stock?: number; passportProgram?: boolean } = {},
): Promise<SaleSetup> {
  const w = await createMerchantWorld(t.db, { regionId: opts.regionId });
  const priceMinor = opts.priceMinor ?? 4500;
  const p = await createProduct(t.db, { businessId: w.businessId, priceMinor, stock: { branchId: w.branchId, onHand: opts.stock ?? 20 } });
  if (opts.passportProgram) await createPassportProgram(t.db, { regionId: w.regionId });
  const merchant = await t.client().actAs(w.owner.id);
  return { regionId: w.regionId, businessId: w.businessId, branchId: w.branchId, owner: w.owner, merchant, productId: p.productId, variantId: p.variantId, priceMinor };
}

/** Adds another stocked product to the setup's business; returns its variant id. */
export async function addStockedVariant(t: TestApp, s: SaleSetup, opts: { priceMinor?: number; stock?: number; nameEn?: string } = {}) {
  const p = await createProduct(t.db, { businessId: s.businessId, priceMinor: opts.priceMinor ?? 1200, nameEn: opts.nameEn, stock: { branchId: s.branchId, onHand: opts.stock ?? 20 } });
  return p.variantId;
}

/** A signed-in staff client with the given extra permissions (STAFF defaults include checkout.create/read). */
export async function newStaff(t: TestApp, s: SaleSetup, opts: { permissions?: string[]; branchIds?: string[]; allBranches?: boolean } = {}) {
  const u = await createUser(t.db, { displayName: 'Cashier (synthetic)' });
  await addMember(t.db, {
    businessId: s.businessId,
    userId: u.id,
    role: 'STAFF',
    permissions: opts.permissions ?? [],
    allBranches: opts.allBranches ?? !opts.branchIds,
    branchIds: opts.branchIds,
  });
  return t.client().actAs(u.id);
}

/** A signed-in customer client (fresh user). */
export async function newCustomer(t: TestApp): Promise<TestClient> {
  const u = await createUser(t.db, { displayName: 'Visitor (synthetic)' });
  return t.client().actAs(u.id);
}

/** An anonymous guest client (guest session cookie + CSRF). */
export async function newGuest(t: TestApp): Promise<TestClient> {
  return t.client().asGuest();
}

export type Lines = Array<{ variantId: string; quantity: number }>;

/** createCheckout → DRAFT. Throws unless 201. */
export async function createDraftCheckout(s: SaleSetup, opts: { lines?: Lines; merchant?: TestClient; branchId?: string } = {}) {
  const res = await (opts.merchant ?? s.merchant).post(
    `/v1/businesses/${s.businessId}/checkouts`,
    { branchId: opts.branchId ?? s.branchId, lines: opts.lines ?? [{ variantId: s.variantId, quantity: 2 }] },
    { idempotencyKey: true },
  );
  if (res.status !== 201) throw new Error(`createCheckout failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data;
}

export interface OpenedSale {
  checkout: { id: string; version: number; status: string; money: { totalMinor: number }; [k: string]: unknown };
  checkoutUrl: string;
  /** Raw QR secret (URL fragment). */
  token: string;
  qrExpiresAt: string;
}

/** createCheckout + openCheckout: stock is held and a QR link issued. Throws unless both succeed. */
export async function openCheckoutFor(t: TestApp, s: SaleSetup, opts: { lines?: Lines; merchant?: TestClient } = {}): Promise<OpenedSale> {
  const draft = await createDraftCheckout(s, opts);
  const res = await (opts.merchant ?? s.merchant).post(`/v1/businesses/${s.businessId}/checkouts/${draft.id}/open`, undefined, {
    idempotencyKey: true,
    ifMatch: draft.version,
  });
  if (res.status !== 201) throw new Error(`openCheckout failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { ...res.body.data, token: tokenOf(res.body.data.checkoutUrl) };
}

/** Extracts the opaque secret from a checkout/claim URL (`…#<token>`). */
export function tokenOf(url: string): string {
  return url.slice(url.indexOf('#') + 1);
}

/** claimCheckout as `client` (user or guest). Returns the raw response. */
export function claimAs(client: TestClient, token: string, acceptedVersion: number, opts: { idempotencyKey?: string } = {}) {
  return client.post(`/v1/checkout-links/${token}/claim`, { acceptedVersion, confirmedMerchantAndTotal: true }, { idempotencyKey: opts.idempotencyKey ?? true });
}

/** Opens a checkout and binds `payer` to it. Returns the opened sale with the claimed checkout. */
export async function openAndClaim(t: TestApp, s: SaleSetup, payer: TestClient, opts: { lines?: Lines } = {}) {
  const o = await openCheckoutFor(t, s, opts);
  const res = await claimAs(payer, o.token, o.checkout.version);
  if (res.status !== 201) throw new Error(`claimCheckout failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { ...o, checkout: res.body.data };
}

/**
 * confirmManualPayment with handover (cash by default, exact tender). Returns the raw response; on 201
 * `body.data.checkout.orderIds[0]` is the COMPLETED order and `body.data.receiptClaim` the proof for unclaimed sales.
 */
export function payByCash(
  s: SaleSetup,
  checkout: { id: string; version: number; money: { totalMinor: number } },
  opts: { merchant?: TestClient; tenderedMinor?: number; idempotencyKey?: string; method?: 'CASH' | 'EXTERNAL_CARD'; terminalReference?: string; paymentAttemptId?: string } = {},
) {
  const method = opts.method ?? 'CASH';
  const body: Record<string, unknown> = { method, handoverConfirmed: true, acceptedVersion: checkout.version };
  if (method === 'CASH') body.tenderedMinor = opts.tenderedMinor ?? checkout.money.totalMinor;
  if (method === 'EXTERNAL_CARD') body.terminalReference = opts.terminalReference ?? 'TERM-0001 (synthetic)';
  if (opts.paymentAttemptId) body.paymentAttemptId = opts.paymentAttemptId;
  return (opts.merchant ?? s.merchant).post(`/v1/businesses/${s.businessId}/checkouts/${checkout.id}/confirm-manual-payment`, body, {
    idempotencyKey: opts.idempotencyKey ?? true,
  });
}

/** Full happy path: open, (optionally) claim, pay cash with handover. Returns order id and the paid checkout. */
export async function completeCashSale(t: TestApp, s: SaleSetup, payer?: TestClient, opts: { lines?: Lines } = {}) {
  const o = payer ? await openAndClaim(t, s, payer, opts) : await openCheckoutFor(t, s, opts);
  const res = await payByCash(s, o.checkout);
  if (res.status !== 201) throw new Error(`confirmManualPayment failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { orderId: res.body.data.checkout.orderIds[0] as string, checkout: res.body.data.checkout, receiptClaim: res.body.data.receiptClaim, opened: o };
}

/** createPaymentAttempt by the bound payer (PROVIDER_CARD by default). Returns the raw response. */
export function startProviderPayment(payer: TestClient, checkoutId: string, acceptedVersion: number, opts: { method?: string; idempotencyKey?: string } = {}) {
  return payer.post(
    `/v1/checkouts/${checkoutId}/payment-attempts`,
    { method: opts.method ?? 'PROVIDER_CARD', acceptedVersion },
    { idempotencyKey: opts.idempotencyKey ?? true },
  );
}

/** The application's simulator instance (in-memory provider ledger). */
export function simulator(t: TestApp): SimulatorPaymentProvider {
  const p = t.app.get(PaymentProvider);
  if (!(p instanceof SimulatorPaymentProvider)) throw new Error('PAYMENT_PROVIDER is not the simulator');
  return p;
}

export const TEST_WEBHOOK_SECRET = () => process.env.PAYMENT_SIMULATOR_WEBHOOK_SECRET ?? 'test-simulator-webhook-secret';

/** `x-liwa-simulator-signature` value for raw bytes (defaults to the test secret and the current time). */
export function signSimulatorWebhook(rawBody: string, opts: { secret?: string; timestampSeconds?: number } = {}) {
  return signRaw(opts.secret ?? TEST_WEBHOOK_SECRET(), rawBody, opts.timestampSeconds);
}

/** Builds a signed simulator webhook (raw body + headers) for arbitrary facts. */
export function simulatorWebhook(spec: SimulatorWebhookSpec, secret = TEST_WEBHOOK_SECRET()) {
  return buildSimulatorWebhook(secret, spec);
}

/** POSTs raw webhook bytes to the provider endpoint exactly as a provider would (no cookies, no CSRF). */
export function deliverWebhook(t: TestApp, rawBody: string, headers: Record<string, string>, path = SIMULATOR_WEBHOOK_PATH) {
  let req = request(t.app.getHttpServer()).post(path).set('Content-Type', 'application/json');
  for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
  return req.send(rawBody);
}

/**
 * Settles a simulated provider payment and delivers its signed webhook. `attemptId` must have a provider reference.
 * Overrides (eventId, amountMinor, merchantAccount…) let tests forge mismatches or duplicates.
 */
export async function deliverProviderOutcome(t: TestApp, attemptId: string, outcome: ProviderOutcome, overrides: Partial<SimulatorWebhookSpec> = {}) {
  const a = await t.db.one<{ provider_reference: string }>(`SELECT provider_reference FROM payment_attempts WHERE id = $1`, [attemptId]);
  const sim = simulator(t);
  if (outcome !== 'PENDING') sim.settle(a.provider_reference, outcome);
  const hook = sim.webhookFor(a.provider_reference, outcome, overrides);
  return deliverWebhook(t, hook.rawBody, hook.headers);
}

/** Outbox events of a type for one aggregate (or all when omitted). */
export async function eventsOf(t: TestApp, type: string, aggregateId?: string) {
  return t.db.query<{ id: string; payload: Record<string, unknown> }>(
    `SELECT id, payload FROM outbox_events WHERE event_type = $1 AND ($2::uuid IS NULL OR aggregate_id = $2::uuid) ORDER BY created_at, id`,
    [type, aggregateId ?? null],
  );
}

/** Moves a checkout's clocks into the past (expiry / pending-bound tests). */
export async function ageCheckout(t: TestApp, checkoutId: string, seconds: number) {
  await t.db.exec(
    `UPDATE checkouts SET opened_at = opened_at - make_interval(secs => $2), reservation_expires_at = reservation_expires_at - make_interval(secs => $2),
            snapshot = CASE WHEN snapshot ? 'holdExpiresAt'
                            THEN jsonb_set(snapshot, '{holdExpiresAt}', to_jsonb(to_char(((snapshot->>'holdExpiresAt')::timestamptz - make_interval(secs => $2)) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
                            ELSE snapshot END
      WHERE id = $1`,
    [checkoutId, seconds],
  );
  await t.db.exec(`UPDATE inventory_reservations SET expires_at = expires_at - make_interval(secs => $2) WHERE checkout_id = $1`, [checkoutId, seconds]);
  await t.db.exec(`UPDATE checkout_links SET expires_at = expires_at - make_interval(secs => $2) WHERE checkout_id = $1`, [checkoutId, seconds]);
}
