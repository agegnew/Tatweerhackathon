import type { Db } from '../../../src/core/database/db';
import { TestClient } from '../client';
import type { SaleSetup } from './sale';

/**
 * Offer and online-order helpers (BE-022, BE-025) for integration tests. Offers are created and published through
 * the REAL API (createOffer → publishOffer) so the stored terms are exactly what production writes.
 *
 *   const offer = await publishOffer(s, offerInput({ rules: { percentBps: 1000 } }));
 *   const o = await openCheckoutWithOffer(s, offer.id);          // in-store: DRAFT (with offerId) → OPEN
 *   const intent = await prepareOrder(customer, orderIntent(s)); // online: POST /v1/orders
 */

export interface OfferBody {
  title: { en: string; ar?: string };
  kind: 'PERCENT' | 'FIXED' | 'BOGO' | 'BUNDLE' | 'PASSPORT' | 'RETURNING_CUSTOMER';
  rules: Record<string, unknown>;
  startsAt: string;
  endsAt: string;
}

/** A valid PERCENT 10% offer for every variant, running from a minute ago for 7 days; override any part. */
export function offerInput(over: Partial<Omit<OfferBody, 'rules'>> & { rules?: Record<string, unknown> } = {}): OfferBody {
  const { rules, ...rest } = over;
  return {
    title: { en: '10% off dates (synthetic)' },
    kind: 'PERCENT',
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    endsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    ...rest,
    rules: {
      eligibleVariantIds: [],
      minimumSpendMinor: 0,
      audience: 'ALL',
      perCustomerLimit: 5,
      maxRedemptions: 100,
      stackable: false,
      ...(over.kind && over.kind !== 'PERCENT' ? {} : { percentBps: 1000 }),
      ...rules,
    },
  };
}

/** createOffer (DRAFT). Throws unless 201. */
export async function createOffer(s: SaleSetup, body: OfferBody, client: TestClient = s.merchant) {
  const res = await client.post(`/v1/businesses/${s.businessId}/offers`, body, { idempotencyKey: true });
  if (res.status !== 201) throw new Error(`createOffer failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; version: number; status: string; [k: string]: unknown };
}

/** createOffer + publishOffer. Throws unless both succeed. */
export async function publishOffer(s: SaleSetup, body: OfferBody, client: TestClient = s.merchant) {
  const draft = await createOffer(s, body, client);
  const res = await client.post(`/v1/businesses/${s.businessId}/offers/${draft.id}/publish`, undefined, { idempotencyKey: true });
  if (res.status !== 201) throw new Error(`publishOffer failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; version: number; status: string; [k: string]: unknown };
}

export function pauseOffer(s: SaleSetup, offerId: string, client: TestClient = s.merchant) {
  return client.post(`/v1/businesses/${s.businessId}/offers/${offerId}/pause`, undefined, { idempotencyKey: true });
}

export function updateOffer(s: SaleSetup, offerId: string, version: number, body: OfferBody, client: TestClient = s.merchant) {
  return client.patch(`/v1/businesses/${s.businessId}/offers/${offerId}`, body, { ifMatch: version });
}

/** createCheckout with an offer (raw response). */
export function draftWithOffer(s: SaleSetup, offerId: string | undefined, lines = [{ variantId: s.variantId, quantity: 2 }], client: TestClient = s.merchant) {
  return client.post(`/v1/businesses/${s.businessId}/checkouts`, { branchId: s.branchId, lines, ...(offerId ? { offerId } : {}) }, { idempotencyKey: true });
}

/** openCheckout of an existing draft (raw response). */
export function openDraft(s: SaleSetup, draft: { id: string; version: number }, client: TestClient = s.merchant) {
  return client.post(`/v1/businesses/${s.businessId}/checkouts/${draft.id}/open`, undefined, { idempotencyKey: true, ifMatch: draft.version });
}

/** Draft + open with an offer. Throws unless both succeed; returns the open payload plus the QR token. */
export async function openCheckoutWithOffer(s: SaleSetup, offerId: string, lines = [{ variantId: s.variantId, quantity: 2 }]) {
  const draft = await draftWithOffer(s, offerId, lines);
  if (draft.status !== 201) throw new Error(`createCheckout failed: ${draft.status} ${JSON.stringify(draft.body)}`);
  const res = await openDraft(s, draft.body.data);
  if (res.status !== 201) throw new Error(`openCheckout failed: ${res.status} ${JSON.stringify(res.body)}`);
  const url: string = res.body.data.checkoutUrl;
  return { ...res.body.data, token: url.slice(url.indexOf('#') + 1) } as {
    checkout: { id: string; version: number; money: { totalMinor: number; discountMinor: number; subtotalMinor: number }; lines: Array<{ discountMinor: number }> };
    token: string;
  };
}

/** OrderIntentInput for the setup's business/branch (pickup, 1 unit by default). */
export function orderIntent(s: SaleSetup, over: Record<string, unknown> = {}) {
  return {
    businessId: s.businessId,
    branchId: s.branchId,
    lines: [{ variantId: s.variantId, quantity: 1 }],
    fulfillment: { mode: 'PICKUP' },
    ...over,
  };
}

/** prepareOnlineOrder (raw response). */
export function prepareOrder(client: TestClient, body: unknown, opts: { idempotencyKey?: string | true } = {}) {
  return client.post('/v1/orders', body, { idempotencyKey: opts.idempotencyKey ?? true });
}

/**
 * Remote fulfillment configuration of a branch. There is no management API for it yet (known gap), so tests write
 * the `branch_fulfillment_options` row (owned by online-orders, migration 0340) directly.
 */
export async function setFulfillmentOptions(db: Db, s: SaleSetup, opts: { pickup?: boolean; delivery?: boolean; deliveryFeeMinor?: number }) {
  await db.exec(
    `INSERT INTO branch_fulfillment_options(branch_id, business_id, pickup_enabled, delivery_enabled, delivery_fee_minor)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (branch_id) DO UPDATE SET pickup_enabled = EXCLUDED.pickup_enabled, delivery_enabled = EXCLUDED.delivery_enabled,
            delivery_fee_minor = EXCLUDED.delivery_fee_minor, version = branch_fulfillment_options.version + 1, updated_at = now()`,
    [s.branchId, s.businessId, opts.pickup ?? true, opts.delivery ?? false, opts.deliveryFeeMinor ?? 0],
  );
}

/** Makes `userId` a passport holder of the setup's region program (creating the program if needed). */
export async function makePassportHolder(db: Db, s: SaleSetup, userId: string) {
  let program = await db.maybeOne<{ id: string }>(`SELECT id FROM passport_programs WHERE region_id = $1 AND active ORDER BY created_at LIMIT 1`, [s.regionId]);
  if (!program) {
    program = await db.one<{ id: string }>(
      `INSERT INTO passport_programs(region_id, name_en, policy_version, policy, active) VALUES ($1,'Liwa Passport (synthetic)',1,$2,true) RETURNING id`,
      [s.regionId, JSON.stringify({ purchaseRule: { minimumNetMerchandiseMinor: 1, completionRequired: true, oneStampPerOrder: true, allowedAssurance: ['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED', 'SIMULATED'] }, historyExpires: false })],
    );
  }
  await db.exec(`INSERT INTO passports(user_id, program_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [userId, program.id]);
}

/** offer_usages of one offer, by status. */
export async function usagesOf(db: Db, offerId: string) {
  return db.query<{ status: string; checkout_id: string; user_id: string | null }>(
    `SELECT u.status, u.checkout_id, u.user_id FROM offer_usages u JOIN offer_versions v ON v.id = u.offer_version_id WHERE v.offer_id = $1 ORDER BY u.created_at`,
    [offerId],
  );
}
