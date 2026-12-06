import type { TestApp } from '../harness';
import { TestClient } from '../client';
import { Db } from '../../../src/core/database/db';
import { addMember, createBranch, createUser } from './identity';
import { createOrder, createPassportProgram, createSaleWorld, SaleWorld } from './orders-fixtures';

/**
 * Loyalty fixtures (BE-017/BE-018/BE-021): merchant worlds with a passport program, staff, customers, and API
 * helpers that create/activate/publish challenges and rewards through the real endpoints. Synthetic data only.
 */

/** Replaces a branch's weekly hours with full 24h windows (no 23:59-00:00 gap that could flake time-based tests). */
export async function makeAlwaysOpen(db: Db, branchId: string): Promise<void> {
  await db.exec(`DELETE FROM branch_hours WHERE branch_id = $1`, [branchId]);
  for (let d = 0; d < 7; d++) {
    await db.exec(
      `INSERT INTO branch_hours(branch_id, weekday, opens_local, closes_local, closes_next_day) VALUES ($1,$2,'00:00','00:00', true)`,
      [branchId, d],
    );
  }
}

/** Removes all opening hours (branch is closed at any instant). */
export async function makeClosed(db: Db, branchId: string): Promise<void> {
  await db.exec(`DELETE FROM branch_hours WHERE branch_id = $1`, [branchId]);
}

export interface LoyaltyWorld extends SaleWorld {
  programId: string;
  ownerClient: TestClient;
}

/** A verified merchant (own region unless given) with an always-open branch, a product and an active program. */
export async function createLoyaltyWorld(t: TestApp, opts: { regionId?: string; programId?: string } = {}): Promise<LoyaltyWorld> {
  const w = await createSaleWorld(t, { regionId: opts.regionId });
  await makeAlwaysOpen(t.db, w.branchId);
  const programId = opts.programId ?? (await createPassportProgram(t.db, { regionId: w.regionId })).id;
  const ownerClient = await t.client().actAs(w.owner.id);
  return { ...w, programId, ownerClient };
}

/** A staff member of the world's business with explicit grants, limited to the given branches (default: main branch). */
export async function createStaff(t: TestApp, w: { businessId: string; branchId: string }, permissions: string[], opts: { branchIds?: string[]; role?: 'STAFF' | 'MANAGER' } = {}) {
  const user = await createUser(t.db, { displayName: 'Staff (synthetic)' });
  await addMember(t.db, {
    businessId: w.businessId,
    userId: user.id,
    role: opts.role ?? 'STAFF',
    permissions,
    branchIds: opts.branchIds ?? [w.branchId],
  });
  const client = await t.client().actAs(user.id);
  return { id: user.id, client };
}

export async function createCustomer(t: TestApp, name = 'Visitor (synthetic)') {
  const user = await createUser(t.db, { displayName: name });
  const client = await t.client().actAs(user.id);
  return { id: user.id, client };
}

export async function createExtraBranch(t: TestApp, w: { businessId: string; regionId: string }, name = 'Second stall') {
  const b = await createBranch(t.db, { businessId: w.businessId, regionId: w.regionId, name, alwaysOpen: false });
  await makeAlwaysOpen(t.db, b.id);
  return b.id;
}

export interface RulesSpec {
  eligibleStampKinds?: Array<'PURCHASE' | 'VISIT' | 'EXPERIENCE'>;
  eligibleBusinessIds?: string[];
  minimumNetMerchandiseMinor?: number;
  minimumDistinctBusinesses?: number;
  targetCount?: number;
  allowedAssurance?: Array<'MERCHANT_CONFIRMED' | 'PROVIDER_VERIFIED' | 'SIMULATED'>;
  allowHistoricalStamps?: boolean;
}

export function challengeInput(programId: string, rules: RulesSpec = {}, opts: { title?: string; startsAt?: Date; endsAt?: Date } = {}) {
  const startsAt = opts.startsAt ?? new Date(Date.now() - 24 * 3600_000);
  const endsAt = opts.endsAt ?? new Date(Date.now() + 30 * 24 * 3600_000);
  return {
    programId,
    title: { en: opts.title ?? 'Taste of Liwa (synthetic)', ar: 'تذوق ليوا' },
    rules: {
      eligibleStampKinds: rules.eligibleStampKinds ?? ['PURCHASE'],
      ...(rules.eligibleBusinessIds ? { eligibleBusinessIds: rules.eligibleBusinessIds } : {}),
      ...(rules.minimumNetMerchandiseMinor !== undefined ? { minimumNetMerchandiseMinor: rules.minimumNetMerchandiseMinor } : {}),
      ...(rules.minimumDistinctBusinesses !== undefined ? { minimumDistinctBusinesses: rules.minimumDistinctBusinesses } : {}),
      targetCount: rules.targetCount ?? 2,
      allowedAssurance: rules.allowedAssurance ?? ['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED', 'SIMULATED'],
      allowHistoricalStamps: rules.allowHistoricalStamps ?? false,
      repeatable: false,
      ruleVersion: 1,
    },
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
  };
}

export interface RewardSpec {
  challengeId?: string;
  kind?: 'DISCOUNT' | 'PRODUCT' | 'EXPERIENCE';
  quantityCap?: number;
  fundingReference?: string;
  validUntil?: Date;
  eligibleVariantIds?: string[];
  discountMinor?: number;
  discountPercentBps?: number;
  title?: string;
}

export function rewardInput(businessId: string, spec: RewardSpec = {}) {
  const kind = spec.kind ?? 'PRODUCT';
  return {
    ...(spec.challengeId ? { challengeId: spec.challengeId } : {}),
    title: { en: spec.title ?? 'Small coffee gift (synthetic)' },
    kind,
    terms: {
      ...(spec.eligibleVariantIds ? { eligibleVariantIds: spec.eligibleVariantIds } : {}),
      ...(spec.discountMinor !== undefined ? { discountMinor: spec.discountMinor } : {}),
      ...(spec.discountPercentBps !== undefined ? { discountPercentBps: spec.discountPercentBps } : {}),
      redeemingBusinessIds: [businessId],
      redemptionInstructions: 'Show the one-time code at the counter. Demonstration only.',
    },
    quantityCap: spec.quantityCap ?? 20,
    fundingReference: spec.fundingReference ?? 'SIMULATED-MERCHANT-COMMITMENT-001',
    validUntil: (spec.validUntil ?? new Date(Date.now() + 60 * 24 * 3600_000)).toISOString(),
  };
}

function expectStatus(res: { status: number; body: unknown }, status: number, what: string) {
  if (res.status !== status) throw new Error(`${what} failed: ${res.status} ${JSON.stringify(res.body)}`);
}

/** Creates, funds (reward created + activated) and publishes a merchant challenge through the API. */
export async function publishFundedMerchantChallenge(
  w: LoyaltyWorld,
  rules: RulesSpec = {},
  reward: RewardSpec = {},
  opts: { title?: string; startsAt?: Date; endsAt?: Date } = {},
): Promise<{ challengeId: string; rewardDefinitionId: string }> {
  const c = w.ownerClient;
  const created = await c.post(`/v1/businesses/${w.businessId}/challenges`, challengeInput(w.programId, rules, opts), { idempotencyKey: true });
  expectStatus(created, 201, 'createMerchantChallenge');
  const challengeId = created.body.data.id as string;
  const rewardDefinitionId = await createActiveReward(w, { eligibleVariantIds: [w.variantId], ...reward, challengeId });
  const published = await c.post(`/v1/businesses/${w.businessId}/challenges/${challengeId}/publish`, undefined, { idempotencyKey: true });
  expectStatus(published, 201, 'publishMerchantChallenge');
  return { challengeId, rewardDefinitionId };
}

/** Creates and activates a reward definition through the API. */
export async function createActiveReward(w: { businessId: string; ownerClient: TestClient; variantId: string }, spec: RewardSpec = {}): Promise<string> {
  const body = rewardInput(w.businessId, { eligibleVariantIds: spec.kind && spec.kind !== 'PRODUCT' ? undefined : [w.variantId], ...spec });
  const created = await w.ownerClient.post(`/v1/businesses/${w.businessId}/rewards`, body, { idempotencyKey: true });
  expectStatus(created, 201, 'createMerchantReward');
  const id = created.body.data.id as string;
  const activated = await w.ownerClient.post(`/v1/businesses/${w.businessId}/rewards/${id}/activate`, undefined, { idempotencyKey: true });
  expectStatus(activated, 201, 'activateMerchantReward');
  return id;
}

/** A completed, paid purchase by `customerId` (passport stamp + challenge evaluation happen on drain). */
export async function purchase(
  t: TestApp,
  w: SaleWorld,
  customerId: string,
  opts: { amountMinor?: number; assurance?: 'MERCHANT_CONFIRMED' | 'PROVIDER_VERIFIED' | 'SIMULATED'; drain?: boolean; publish?: boolean } = {},
) {
  const order = await createOrder(t, w, {
    customerUserId: customerId,
    assurance: opts.assurance,
    lines: [{ unitPriceMinor: opts.amountMinor ?? 4500, quantity: 1 }],
    publish: opts.publish,
  });
  if (opts.drain !== false) await t.drainOutbox();
  return order;
}

export async function grantsOf(db: Db, userId: string) {
  return db.query(`SELECT * FROM reward_grants WHERE user_id = $1 ORDER BY created_at, id`, [userId]);
}

export async function progressOf(db: Db, challengeId: string, userId: string) {
  return db.maybeOne(`SELECT * FROM challenge_progress WHERE challenge_id = $1 AND user_id = $2`, [challengeId, userId]);
}

/** Simulates a crash after the effect but before acknowledgement: forget inbox rows and redeliver. */
export async function redeliver(t: TestApp, consumer: string, eventIds: string[]): Promise<void> {
  await t.db.exec(`DELETE FROM consumer_inbox WHERE consumer_name = $1 AND event_id = ANY($2::uuid[])`, [consumer, eventIds]);
  await t.db.exec(`UPDATE outbox_events SET status = 'PENDING', available_at = now() WHERE id = ANY($1::uuid[])`, [eventIds]);
  await t.drainOutbox();
}

export async function eventsOf(db: Db, type: string, key: string, value: string) {
  return db.query(`SELECT * FROM outbox_events WHERE event_type = $1 AND payload->>$2 = $3 ORDER BY created_at, id`, [type, key, value]);
}

export { createOrder };
