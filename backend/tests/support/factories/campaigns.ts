import { CampaignEconomicsService } from '../../../src/features/campaigns/campaign-economics.service';
import { TestClient } from '../client';
import type { TestApp } from '../harness';
import { createProduct } from './catalog';
import { addRegionMember, createBranch, createBusiness, createRegion, createUser } from './identity';

/**
 * Community campaign helpers (BE-029) for integration tests. Campaigns, invitations and acceptances go through the
 * REAL API; only the BE-030 economics validation is simulated (its owner is a separate module):
 *
 *   const w = await createCampaignWorld(t, { merchants: 2 });
 *   const c = await createCampaign(w);
 *   await invite(w, c.id, w.merchants.map((m) => m.businessId));
 *   await acceptAll(w, c.id);
 *   await assignOperator(w, c.id); await commitFunding(w, c.id);
 *   await simulateEconomicsValidation(t, c.id);          // what BE-030 records after a passing validation
 *   await publish(w, c.id, 1);
 */

export interface CampaignMerchant {
  businessId: string;
  ownerId: string;
  branchId: string;
  variants: Array<{ variantId: string; priceMinor: number }>;
  client: TestClient;
}

export interface CampaignWorld {
  t: TestApp;
  regionId: string;
  adminId: string;
  /** COMMUNITY_ADMIN with region.campaigns.finance and region.fulfillment.manage. */
  admin: TestClient;
  /** Active SUPPORT member of the region (eligible fulfillment operator). */
  operatorId: string;
  merchants: CampaignMerchant[];
}

export async function addCampaignMerchant(t: TestApp, regionId: string, opts: { products?: number; basePriceMinor?: number } = {}): Promise<CampaignMerchant> {
  const owner = await createUser(t.db, { displayName: 'Campaign merchant owner (synthetic)' });
  const business = await createBusiness(t.db, { ownerId: owner.id, regionId, nameEn: 'Synthetic Box Merchant (demo)' });
  const branch = await createBranch(t.db, { businessId: business.id, regionId });
  const variants: CampaignMerchant['variants'] = [];
  for (let i = 0; i < (opts.products ?? 2); i++) {
    const priceMinor = (opts.basePriceMinor ?? 3000) + i * 500;
    const p = await createProduct(t.db, { businessId: business.id, priceMinor, stock: { branchId: branch.id, onHand: 100 } });
    variants.push({ variantId: p.variantId, priceMinor });
  }
  return { businessId: business.id, ownerId: owner.id, branchId: branch.id, variants, client: await t.client().actAs(owner.id) };
}

export async function createCampaignWorld(t: TestApp, opts: { merchants?: number } = {}): Promise<CampaignWorld> {
  const region = await createRegion(t.db);
  const adminUser = await createUser(t.db, { displayName: 'Community admin (synthetic)' });
  await addRegionMember(t.db, {
    regionId: region.id,
    userId: adminUser.id,
    role: 'COMMUNITY_ADMIN',
    permissions: ['region.campaigns.finance', 'region.fulfillment.manage'],
  });
  const operator = await createUser(t.db, { displayName: 'Hub operator (synthetic)' });
  await addRegionMember(t.db, { regionId: region.id, userId: operator.id, role: 'SUPPORT' });
  const merchants: CampaignMerchant[] = [];
  for (let i = 0; i < (opts.merchants ?? 2); i++) merchants.push(await addCampaignMerchant(t, region.id));
  return { t, regionId: region.id, adminId: adminUser.id, admin: await t.client().actAs(adminUser.id), operatorId: operator.id, merchants };
}

/** A complete BOX proposal: 4 items for AED 200 from at least 2 shops, hub pickup (simulated). Override any part. */
export function campaignInput(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: { en: 'Liwa Date Box (synthetic)' },
    kind: 'BOX',
    priceMinor: 20000,
    rules: { itemCount: 4, minimumDistinctBusinesses: 2, maximumDistinctBusinesses: 3, maximumPerSku: 2, maxBoxes: 50, allowOtherPromotions: false },
    fulfillmentPlan: {
      mode: 'HUB_PICKUP',
      operatorName: 'Liwa festival hub (simulated)',
      customerInstructions: 'Collect your box at the festival hub',
      coverage: ['Liwa'],
      deliveryMinor: 0,
      isSimulated: true,
    },
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    endsAt: new Date(Date.now() + 14 * 86_400_000).toISOString(),
    costPolicy: { packagingUpperBoundMinor: 1000, deliveryUpperBoundMinor: 0, providerFeeUpperBoundMinor: 500, otherCostUpperBoundMinor: 0, reserveMinor: 500 },
    ...over,
  };
}

export const adminBase = (w: CampaignWorld) => `/v1/admin/regions/${w.regionId}/campaigns`;
export const participationsBase = (businessId: string) => `/v1/businesses/${businessId}/campaign-participations`;

export async function createCampaign(w: CampaignWorld, body: Record<string, unknown> = campaignInput()) {
  const res = await w.admin.post(adminBase(w), body, { idempotencyKey: true });
  if (res.status !== 201) throw new Error(`createCampaign failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; version: number; status: string };
}

export async function invite(w: CampaignWorld, campaignId: string, businessIds = w.merchants.map((m) => m.businessId)) {
  const res = await w.admin.post(`${adminBase(w)}/${campaignId}/invitations`, { businessIds }, { idempotencyKey: true });
  if (res.status !== 201) throw new Error(`invite failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as Array<{ id: string; businessId: string; status: string; termsHash: string; campaignVersion: number }>;
}

/** Participation id of a business in a campaign version (latest version by default). */
export async function participationId(t: TestApp, campaignId: string, businessId: string, version?: number): Promise<string> {
  const row = await t.db.one<{ id: string }>(
    `SELECT p.id FROM campaign_participations p JOIN campaign_versions v ON v.id = p.campaign_version_id
      WHERE v.campaign_id = $1 AND p.business_id = $2
        AND v.version = COALESCE($3::int, (SELECT max(version) FROM campaign_versions WHERE campaign_id = $1))`,
    [campaignId, businessId, version ?? null],
  );
  return row.id;
}

export function productsFor(m: CampaignMerchant, opts: { payoutPerUnitMinor?: number; allocatedQuantity?: number; maxPerBox?: number } = {}) {
  return m.variants.map((v) => ({
    variantId: v.variantId,
    branchId: m.branchId,
    allocatedQuantity: opts.allocatedQuantity ?? 10,
    payoutPerUnitMinor: opts.payoutPerUnitMinor ?? 1500,
    maxPerBox: opts.maxPerBox ?? 2,
  }));
}

export async function termsOf(client: TestClient, businessId: string, participation: string) {
  return client.get(`${participationsBase(businessId)}/${participation}`);
}

/** Accept as `client` (the merchant owner by default) using the version and terms hash read from the terms view. */
export async function accept(
  m: CampaignMerchant,
  participation: string,
  opts: { client?: TestClient; products?: unknown[]; campaignVersion?: number; termsHash?: string; idempotencyKey?: string } = {},
) {
  const client = opts.client ?? m.client;
  let { campaignVersion, termsHash } = opts;
  if (campaignVersion === undefined || termsHash === undefined) {
    const terms = await termsOf(m.client, m.businessId, participation);
    campaignVersion ??= terms.body.data.participation.campaignVersion;
    termsHash ??= terms.body.data.participation.termsHash;
  }
  return client.post(
    `${participationsBase(m.businessId)}/${participation}/accept`,
    { campaignVersion, termsHash, products: opts.products ?? productsFor(m) },
    { idempotencyKey: opts.idempotencyKey ?? true },
  );
}

export async function acceptAll(w: CampaignWorld, campaignId: string, merchants = w.merchants) {
  for (const m of merchants) {
    const res = await accept(m, await participationId(w.t, campaignId, m.businessId));
    if (res.status !== 201) throw new Error(`accept failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
}

export async function assignOperator(w: CampaignWorld, campaignId: string, userId = w.operatorId) {
  return w.admin.post(`${adminBase(w)}/${campaignId}/operators`, { userId, permissions: ['fulfillment.read', 'fulfillment.operate'] }, { idempotencyKey: true });
}

let commitmentCounter = 0;
export async function commitFunding(w: CampaignWorld, campaignId: string, committedMinor = 50_000) {
  commitmentCounter += 1;
  return w.admin.post(
    `${adminBase(w)}/${campaignId}/funding`,
    { funderName: 'Liwa Community Fund (simulated)', commitmentReference: `SIM-${commitmentCounter}-${Date.now()}`, committedMinor, isSimulated: true },
    { idempotencyKey: true },
  );
}

/**
 * Simulates BE-030 recording a validation for the latest version: writes campaign_capacity with the CURRENT economics
 * inputs hash (validated_at set only when valid), exactly as the seam documents, then refreshes INVITING ⇄ READY.
 */
export async function simulateEconomicsValidation(t: TestApp, campaignId: string, opts: { costUpperBoundMinor?: number; valid?: boolean } = {}) {
  const econ = t.app.get(CampaignEconomicsService);
  const v = await t.db.one<{ id: string }>(`SELECT id FROM campaign_versions WHERE campaign_id = $1 ORDER BY version DESC LIMIT 1`, [campaignId]);
  const hash = await econ.economicsInputsHash(v.id);
  await t.db.exec(
    `INSERT INTO campaign_capacity(campaign_version_id, cost_upper_bound_minor, proof_input_hash, validated_at)
     VALUES ($1,$2,$3, CASE WHEN $4::boolean THEN now() END)
     ON CONFLICT (campaign_version_id) DO UPDATE SET cost_upper_bound_minor = EXCLUDED.cost_upper_bound_minor,
       proof_input_hash = EXCLUDED.proof_input_hash, validated_at = EXCLUDED.validated_at, updated_at = now()`,
    [v.id, opts.costUpperBoundMinor ?? 18_000, hash, opts.valid ?? true],
  );
  await econ.refreshReadiness(campaignId);
  return { campaignVersionId: v.id, hash };
}

export async function publish(w: CampaignWorld, campaignId: string, version: number) {
  return w.admin.post(`${adminBase(w)}/${campaignId}/publish`, undefined, { idempotencyKey: true, ifMatch: version });
}

/** The whole happy path: create → invite → accept → operator + funding → validation → publish (version 1). */
export async function publishedCampaign(w: CampaignWorld, body: Record<string, unknown> = campaignInput()) {
  const c = await createCampaign(w, body);
  await invite(w, c.id);
  await acceptAll(w, c.id);
  await assignOperator(w, c.id);
  await commitFunding(w, c.id);
  await simulateEconomicsValidation(w.t, c.id);
  const res = await publish(w, c.id, 1);
  if (res.status !== 201) throw new Error(`publish failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; version: number; status: string };
}
