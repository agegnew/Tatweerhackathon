import { createHash } from 'node:crypto';
import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { CampaignEconomicsService } from '../../src/features/campaigns/campaign-economics.service';
import { canonicalJson } from '../../src/features/campaigns/campaign-terms';
import { CampaignsPrivacyContributor } from '../../src/features/campaigns/campaigns.privacy';
import { CAMPAIGNS_END_JOB } from '../../src/features/campaigns/campaigns.service';
import {
  accept,
  acceptAll,
  addCampaignMerchant,
  adminBase,
  assignOperator,
  campaignInput,
  CampaignWorld,
  commitFunding,
  createCampaign,
  createCampaignWorld,
  invite,
  participationId,
  participationsBase,
  productsFor,
  publish,
  publishedCampaign,
  simulateEconomicsValidation,
  termsOf,
} from '../support/factories/campaigns';
import { contractProblems } from '../support/contract';
import { createProduct } from '../support/factories/catalog';
import { addMember, addRegionMember, createBranch, createBusiness, createRegion, createUser } from '../support/factories/identity';
import { eventsOf } from '../support/factories/sale';
import { createTestApp, TestApp } from '../support/harness';

type Res = { status: number; body: { error?: { code?: string; details?: Array<Record<string, unknown>> } } };
const errorOf = (res: Res) => ({ status: res.status, code: res.body.error?.code });
const gates = (res: Res) => (res.body.error?.details ?? []).map((d) => `${d.gate}:${d.reason}`);

describe('BE-029 community campaign proposals and merchant consent', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.app.get(RateLimiter).reset());

  async function auditActions(resourceId: string): Promise<string[]> {
    const rows = await t.db.query<{ action: string }>(`SELECT action FROM audit_events WHERE resource_id = $1 ORDER BY created_at, id`, [resourceId]);
    return rows.map((r) => r.action);
  }
  async function campaignStatus(campaignId: string) {
    return t.db.one<{ status: string; version: number; published_version_id: string | null; status_reason: string | null }>(
      `SELECT status, version, published_version_id, status_reason FROM campaigns WHERE id = $1`,
      [campaignId],
    );
  }

  // ============================================================================================ happy path (T-037)
  describe('lifecycle DRAFT → INVITING → READY → PUBLISHED', () => {
    let w: CampaignWorld;
    beforeAll(async () => {
      w = await createCampaignWorld(t, { merchants: 2 });
    });

    it('runs the full proposal, consent and publication flow with idempotent retries, notices and audit', async () => {
      // create (idempotent)
      const body = campaignInput();
      const created = await w.admin.post(adminBase(w), body, { idempotencyKey: 'campaign-create-0001' });
      expect(created.status).toBe(201);
      expect(created.headers.etag).toBe('"1"');
      expect(created.body.data).toMatchObject({ regionId: w.regionId, kind: 'BOX', status: 'DRAFT', version: 1, priceMinor: 20000, eligibleProducts: [] });
      expect(created.body.data.rules.allowOtherPromotions).toBe(false);
      expect(created.body.data.fulfillmentPlan.isSimulated).toBe(true);
      expect(created.body.data.costPolicy).toMatchObject({ packagingUpperBoundMinor: 1000 });
      const replay = await w.admin.post(adminBase(w), body, { idempotencyKey: 'campaign-create-0001' });
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.id).toBe(created.body.data.id);
      const id = created.body.data.id as string;
      expect((await t.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM campaigns WHERE region_id = $1`, [w.regionId])).n).toBe(1);

      // invite (idempotent); nothing is accepted on the merchants' behalf
      const ids = w.merchants.map((m) => m.businessId);
      const inv = await w.admin.post(`${adminBase(w)}/${id}/invitations`, { businessIds: ids }, { idempotencyKey: 'campaign-invite-0001' });
      expect(inv.status).toBe(201);
      expect(inv.body.page).toEqual({ nextCursor: null });
      expect(inv.body.data).toHaveLength(2);
      for (const p of inv.body.data) {
        expect(p).toMatchObject({ campaignId: id, campaignVersion: 1, status: 'INVITED', products: [] });
        expect(p.termsHash).toMatch(/^[0-9a-f]{64}$/);
      }
      const invReplay = await w.admin.post(`${adminBase(w)}/${id}/invitations`, { businessIds: ids }, { idempotencyKey: 'campaign-invite-0001' });
      expect(invReplay.headers['idempotent-replayed']).toBe('true');
      expect((await campaignStatus(id)).status).toBe('INVITING');
      expect(await eventsOf(t, 'campaign.participation.invited')).toHaveLength(2);

      // transactional in-app notice to each owner
      await t.drainOutbox();
      const inbox = await w.merchants[0].client.get('/v1/me/notifications');
      expect(inbox.status).toBe(200);
      expect(inbox.body.data.map((n: { title: string }) => n.title)).toContain('Community campaign invitation');

      // T-037: before acceptance nothing is eligible and the campaign cannot publish
      const early = await publish(w, id, 1);
      expect(errorOf(early)).toEqual({ status: 409, code: 'CAMPAIGN_NOT_READY' });
      expect(gates(early)).toEqual(expect.arrayContaining(['ACCEPTANCES:PENDING', 'OPERATOR:NOT_ASSIGNED', 'ECONOMICS:NOT_VALIDATED']));
      expect((await w.admin.get(`${adminBase(w)}/${id}`)).body.data.eligibleProducts).toEqual([]);

      // merchant reads the exact terms of the unpublished version (no cost policy, no other merchant terms)
      const [m1, m2] = w.merchants;
      const p1 = await participationId(t, id, m1.businessId);
      const terms = await termsOf(m1.client, m1.businessId, p1);
      expect(terms.status).toBe(200);
      expect(terms.body.data.participation).toMatchObject({ id: p1, status: 'INVITED', campaignVersion: 1 });
      expect(terms.body.data.campaignTerms).toMatchObject({ id, version: 1, priceMinor: 20000, status: 'INVITING' });
      expect(terms.body.data.campaignTerms.costPolicy).toBeUndefined();
      expect(typeof terms.body.data.fundingAssuranceSummary).toBe('string');

      // acceptance (idempotent) records exact version, hash, products, payouts and the accepting authority
      const acc = await accept(m1, p1, { idempotencyKey: 'campaign-accept-0001' });
      expect(acc.status).toBe(201);
      expect(acc.body.data).toMatchObject({ id: p1, status: 'ACCEPTED', campaignVersion: 1, termsHash: terms.body.data.participation.termsHash });
      expect(acc.body.data.products).toHaveLength(2);
      expect(acc.body.data.products[0]).toMatchObject({ branchId: m1.branchId, allocatedQuantity: 10, payoutPerUnitMinor: 1500, maxPerBox: 2 });
      const accReplay = await accept(m1, p1, { idempotencyKey: 'campaign-accept-0001' });
      expect(accReplay.status).toBe(201);
      expect(accReplay.headers['idempotent-replayed']).toBe('true');
      const evidence = await t.db.one(
        `SELECT p.accepted_by, p.terms_hash, m.role FROM campaign_participations p JOIN business_memberships m ON m.id = p.accepted_membership_id WHERE p.id = $1`,
        [p1],
      );
      expect(evidence).toMatchObject({ accepted_by: m1.ownerId, terms_hash: terms.body.data.participation.termsHash, role: 'OWNER' });
      const refs = await t.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM campaign_products cp WHERE participation_id = $1 AND reference_price_minor = ANY($2::bigint[])`, [
        p1,
        m1.variants.map((v) => v.priceMinor),
      ]);
      expect(refs.n).toBe(2);
      expect((await accept(m2, await participationId(t, id, m2.businessId))).status).toBe(201);

      // operator + funding + simulated BE-030 validation → READY
      const op = await assignOperator(w, id);
      expect(op.status).toBe(201);
      expect(op.body.data).toMatchObject({ accepted: true });
      const fund = await commitFunding(w, id, 40_000);
      expect(fund.status).toBe(201);
      expect(fund.body.data.accepted).toBe(true);
      expect((await campaignStatus(id)).status).toBe('INVITING');
      const blocked = await publish(w, id, 1);
      expect(errorOf(blocked)).toEqual({ status: 409, code: 'ECONOMICS_NOT_VALIDATED' });
      await simulateEconomicsValidation(t, id);
      expect((await campaignStatus(id)).status).toBe('READY');
      const managed = await w.admin.get(`${adminBase(w)}/${id}`);
      expect(managed.body.data.status).toBe('READY');
      expect(managed.body.data.eligibleProducts).toHaveLength(4);
      expect(managed.body.data.eligibleProducts[0]).toMatchObject({ maximumPerBox: 2, availableQuantity: 10 });

      // publication needs the exact version
      expect(errorOf(await publish(w, id, 7))).toEqual({ status: 412, code: 'VERSION_CONFLICT' });
      const noIfMatch = await w.admin.post(`${adminBase(w)}/${id}/publish`, undefined, { idempotencyKey: true });
      expect(errorOf(noIfMatch)).toEqual({ status: 400, code: 'IF_MATCH_REQUIRED' });
      const pub = await w.admin.post(`${adminBase(w)}/${id}/publish`, undefined, { idempotencyKey: 'campaign-publish-0001', ifMatch: 1 });
      expect(pub.status).toBe(201);
      expect(pub.headers.etag).toBe('"1"');
      expect(pub.body.data).toMatchObject({ status: 'PUBLISHED', version: 1 });
      const pubReplay = await w.admin.post(`${adminBase(w)}/${id}/publish`, undefined, { idempotencyKey: 'campaign-publish-0001', ifMatch: 1 });
      expect(pubReplay.headers['idempotent-replayed']).toBe('true');
      expect((await publish(w, id, 1)).status).toBe(201); // already served: no-op
      expect(await eventsOf(t, 'campaign.published', id)).toHaveLength(1);
      const v1 = await t.db.one(`SELECT published_at, sealed_at FROM campaign_versions WHERE campaign_id = $1 AND version = 1`, [id]);
      expect(v1.published_at).not.toBeNull();
      expect(v1.sealed_at).not.toBeNull();

      // every admin and merchant decision is audited
      expect(await auditActions(id)).toEqual([
        'campaign.created',
        'campaign.businesses_invited',
        'campaign.operator_assigned',
        'campaign.funding_committed',
        'campaign.published',
      ]);
      expect(await auditActions(p1)).toEqual(['campaign.participation.accepted']);
    });

    it('public projection lists published campaigns with eligible products and never exposes payouts or funding', async () => {
      const c = await publishedCampaign(w);
      const listRes = await t.client().get(`/v1/campaigns?regionId=${w.regionId}`);
      expect(listRes.status).toBe(200);
      expect(listRes.headers['cache-control']).toBe('public, max-age=60');
      const listed = listRes.body.data.find((x: { id: string }) => x.id === c.id);
      expect(listed).toMatchObject({ status: 'PUBLISHED', version: 1, priceMinor: 20000, kind: 'BOX' });
      expect(listed.rules.itemCount).toBe(4);
      const one = await t.client().get(`/v1/campaigns/${c.id}`);
      expect(one.status).toBe(200);
      expect(one.body.data.eligibleProducts).toHaveLength(4);
      const item = one.body.data.eligibleProducts[0];
      expect(Object.keys(item).sort()).toEqual(['availableQuantity', 'businessId', 'campaignProductId', 'maximumPerBox', 'variant']);
      expect(item.variant).toMatchObject({ currency: 'AED', active: true });
      expect(new Set(one.body.data.eligibleProducts.map((p: { businessId: string }) => p.businessId))).toEqual(new Set(w.merchants.map((m) => m.businessId)));
      const json = JSON.stringify([listRes.body, one.body]);
      for (const secret of ['payout', 'costPolicy', 'funding', 'committed', 'SIM-', 'Community Fund', 'termsHash', 'reserveMinor']) expect(json).not.toContain(secret);

      // drafts and unpublished campaigns are invisible publicly
      const draft = await createCampaign(w);
      expect((await t.client().get(`/v1/campaigns/${draft.id}`)).status).toBe(404);
      expect((await t.client().get(`/v1/campaigns?regionId=${w.regionId}`)).body.data.map((x: { id: string }) => x.id)).not.toContain(draft.id);
    });

    it('DRAFT edits rewrite the single draft version and still move the ETag; If-Match is enforced', async () => {
      const c = await createCampaign(w);
      const missing = await w.admin.patch(`${adminBase(w)}/${c.id}`, campaignInput({ priceMinor: 21000 }));
      expect(errorOf(missing)).toEqual({ status: 400, code: 'IF_MATCH_REQUIRED' });
      const revised = campaignInput({ priceMinor: 21000 });
      const edited = await w.admin.patch(`${adminBase(w)}/${c.id}`, revised, { ifMatch: 1 });
      expect(edited.status).toBe(200);
      expect(edited.headers.etag).toBe('"2"');
      expect(edited.body.data).toMatchObject({ version: 2, priceMinor: 21000, status: 'DRAFT' });
      expect((await t.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM campaign_versions WHERE campaign_id = $1`, [c.id])).n).toBe(1);
      expect(errorOf(await w.admin.patch(`${adminBase(w)}/${c.id}`, campaignInput({ priceMinor: 22000 }), { ifMatch: 1 }))).toEqual({
        status: 412,
        code: 'VERSION_CONFLICT',
      });
      // a name-only edit is not material: same version
      const renamed = await w.admin.patch(`${adminBase(w)}/${c.id}`, { ...revised, name: { en: 'Renamed box (synthetic)' } }, { ifMatch: 2 });
      expect(renamed.body.data).toMatchObject({ version: 2, name: { en: 'Renamed box (synthetic)' } });
      expect(await auditActions(c.id)).toEqual(['campaign.created', 'campaign.draft_revised', 'campaign.renamed']);
      // inconsistent rules are rejected
      const bad = await w.admin.patch(
        `${adminBase(w)}/${c.id}`,
        campaignInput({ rules: { itemCount: 2, minimumDistinctBusinesses: 3, maximumDistinctBusinesses: 3, maximumPerSku: 1, maxBoxes: 5, allowOtherPromotions: false } }),
        { ifMatch: 2 },
      );
      expect(errorOf(bad)).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
      const live = await w.admin.post(adminBase(w), campaignInput({ fulfillmentPlan: { ...(campaignInput().fulfillmentPlan as object), isSimulated: false } }), {
        idempotencyKey: true,
      });
      expect(errorOf(live)).toEqual({ status: 422, code: 'SIMULATION_ONLY' });
    });

    it('refuses invitations for incomplete terms, non-box kinds and ineligible businesses', async () => {
      const incomplete = await createCampaign(w, campaignInput({ costPolicy: undefined }));
      const r1 = await w.admin.post(`${adminBase(w)}/${incomplete.id}/invitations`, { businessIds: [w.merchants[0].businessId] }, { idempotencyKey: true });
      expect(errorOf(r1)).toEqual({ status: 422, code: 'CAMPAIGN_TERMS_INCOMPLETE' });
      const promo = await createCampaign(w, campaignInput({ kind: 'PROMOTION' }));
      const r2 = await w.admin.post(`${adminBase(w)}/${promo.id}/invitations`, { businessIds: [w.merchants[0].businessId] }, { idempotencyKey: true });
      expect(errorOf(r2)).toEqual({ status: 422, code: 'CAMPAIGN_KIND_UNSUPPORTED' });

      const c = await createCampaign(w);
      const otherRegion = await createRegion(t.db);
      const outsider = await addCampaignMerchant(t, otherRegion.id);
      const owner = await createUser(t.db);
      const pending = await createBusiness(t.db, { ownerId: owner.id, regionId: w.regionId, status: 'PENDING_REVIEW' });
      const r3 = await w.admin.post(`${adminBase(w)}/${c.id}/invitations`, { businessIds: [outsider.businessId, pending.id, w.merchants[0].businessId] }, { idempotencyKey: true });
      expect(errorOf(r3)).toEqual({ status: 422, code: 'BUSINESS_NOT_ELIGIBLE' });
      expect(r3.body.error.details).toEqual(
        expect.arrayContaining([
          { businessId: outsider.businessId, reason: 'NOT_IN_REGION' },
          { businessId: pending.id, reason: 'NOT_VERIFIED' },
        ]),
      );
      expect((await campaignStatus(c.id)).status).toBe('DRAFT');
      // the kind cannot change once offered to merchants
      await invite(w, c.id, [w.merchants[0].businessId]);
      const kind = await w.admin.patch(`${adminBase(w)}/${c.id}`, campaignInput({ kind: 'PROMOTION' }), { ifMatch: 1 });
      expect(errorOf(kind)).toEqual({ status: 409, code: 'CAMPAIGN_STATE_CONFLICT' });
    });
  });

  // ============================================================================================ publication gates
  describe('publication gates and the BE-030 economics seam', () => {
    let w: CampaignWorld;
    beforeAll(async () => {
      w = await createCampaignWorld(t, { merchants: 2 });
    });

    it('readiness: any administrator device reads the live publication checklist, without side effects', async () => {
      const c = await createCampaign(w);
      const path = `${adminBase(w)}/${c.id}/readiness`;
      const before = await w.admin.get(path);
      expect(before.status).toBe(200);
      expect(before.headers['cache-control']).toBe('no-store');
      expect(before.body.data).toMatchObject({
        campaignId: c.id,
        version: 1,
        ready: false,
        code: 'CAMPAIGN_NOT_READY',
        operatorAssigned: false,
        funding: { committedMinor: 0, commitments: 0 },
        economics: { status: 'NOT_VALIDATED', validatedAt: null, costUpperBoundMinor: null },
      });
      expect(before.body.data.issues.map((i: { gate: string }) => i.gate)).toEqual(expect.arrayContaining(['ACCEPTANCES', 'OPERATOR', 'ECONOMICS']));
      expect(contractProblems('CampaignReadiness', before.body.data)).toEqual([]);

      await invite(w, c.id);
      await acceptAll(w, c.id);
      expect((await assignOperator(w, c.id)).status).toBe(201);
      expect((await commitFunding(w, c.id, 40_000)).status).toBe(201);
      await simulateEconomicsValidation(t, c.id);
      const after = await w.admin.get(path);
      expect(after.body.data).toMatchObject({
        ready: true,
        code: null,
        operatorAssigned: true,
        funding: { committedMinor: 40_000, commitments: 1 },
        economics: { status: 'VALIDATED', validatedAt: expect.any(String), costUpperBoundMinor: 18_000 },
        issues: [],
      });
      expect(contractProblems('CampaignReadiness', after.body.data)).toEqual([]);
      expect((await t.db.one(`SELECT status FROM campaigns WHERE id = $1`, [c.id])).status).not.toBe('PUBLISHED');

      // A material edit after validation makes the proof stale (same evaluation as publishCampaign).
      const current = await w.admin.get(`${adminBase(w)}/${c.id}`);
      const edited = await w.admin.patch(`${adminBase(w)}/${c.id}`, campaignInput({ priceMinor: 22000 }), { ifMatch: current.body.data.version });
      expect(edited.status).toBe(200);
      const stale = await w.admin.get(path);
      expect(stale.body.data.ready).toBe(false);
      expect(stale.body.data.economics.status).not.toBe('VALIDATED');

      expect((await w.merchants[0].client.get(path)).status).toBe(404);
      expect((await t.client().get(path)).status).toBe(401);
      expect((await w.admin.get(`${adminBase(w)}/00000000-0000-4000-8000-00000000dead/readiness`)).status).toBe(404);
    });

    it('blocks publication below the minimum distinct businesses after a rejected invitation', async () => {
      const c = await createCampaign(w);
      await invite(w, c.id);
      await acceptAll(w, c.id, [w.merchants[0]]);
      const [, m2] = w.merchants;
      const declined = await m2.client.post(`${participationsBase(m2.businessId)}/${await participationId(t, c.id, m2.businessId)}/decline`, { reason: 'Stock committed elsewhere' }, { idempotencyKey: true });
      expect(declined.status).toBe(201);
      await assignOperator(w, c.id);
      await simulateEconomicsValidation(t, c.id);
      const res = await publish(w, c.id, 1);
      expect(errorOf(res)).toEqual({ status: 409, code: 'CAMPAIGN_NOT_READY' });
      expect(gates(res)).toEqual(['ACCEPTANCES:BELOW_MINIMUM_BUSINESSES']);
      expect((await campaignStatus(c.id)).status).toBe('INVITING');
    });

    it('requires an authorized operator for consolidated fulfillment (not for declared split shipping)', async () => {
      const c = await createCampaign(w);
      await invite(w, c.id);
      await acceptAll(w, c.id);
      await simulateEconomicsValidation(t, c.id);
      const res = await publish(w, c.id, 1);
      expect(errorOf(res)).toEqual({ status: 409, code: 'CAMPAIGN_NOT_READY' });
      expect(gates(res)).toEqual(['OPERATOR:NOT_ASSIGNED']);
      // a grant to someone who later loses region membership does not count
      const temp = await createUser(t.db);
      const membership = await addRegionMember(t.db, { regionId: w.regionId, userId: temp.id, role: 'SUPPORT' });
      expect((await assignOperator(w, c.id, temp.id)).status).toBe(201);
      await t.db.exec(`UPDATE region_memberships SET status = 'REVOKED' WHERE id = $1`, [membership.id]);
      expect(gates(await publish(w, c.id, 1))).toEqual(['OPERATOR:NOT_ASSIGNED']);

      const split = await createCampaign(
        w,
        campaignInput({ fulfillmentPlan: { mode: 'SPLIT_SHIPPING', operatorName: 'Each merchant ships (simulated)', customerInstructions: '2 parcels', coverage: ['Liwa'], deliveryMinor: 1500, isSimulated: true } }),
      );
      await invite(w, split.id);
      await acceptAll(w, split.id);
      await simulateEconomicsValidation(t, split.id);
      expect((await publish(w, split.id, 1)).status).toBe(201);
    });

    it('requires a fresh validation: any material change after validation makes it stale', async () => {
      const c = await createCampaign(w);
      await invite(w, c.id);
      await acceptAll(w, c.id);
      await assignOperator(w, c.id);
      await simulateEconomicsValidation(t, c.id);
      expect((await campaignStatus(c.id)).status).toBe('READY');

      // a merchant changes its payout (re-acceptance) → proof stale, READY falls back to INVITING
      const m = w.merchants[0];
      const again = await accept(m, await participationId(t, c.id, m.businessId), { products: productsFor(m, { payoutPerUnitMinor: 1900 }) });
      expect(again.status).toBe(201);
      expect((await campaignStatus(c.id)).status).toBe('INVITING');
      const res = await publish(w, c.id, 1);
      expect(errorOf(res)).toEqual({ status: 409, code: 'ECONOMICS_NOT_VALIDATED' });
      expect(gates(res)).toEqual(['ECONOMICS:STALE']);

      // revalidated, then new sponsor funding → stale again
      await simulateEconomicsValidation(t, c.id);
      expect((await commitFunding(w, c.id)).status).toBe(201);
      expect(gates(await publish(w, c.id, 1))).toEqual(['ECONOMICS:STALE']);

      // a failed validation (validated_at NULL) never authorizes publication
      await simulateEconomicsValidation(t, c.id, { valid: false });
      expect(gates(await publish(w, c.id, 1))).toEqual(['ECONOMICS:NOT_VALIDATED']);
      await simulateEconomicsValidation(t, c.id);
      expect((await publish(w, c.id, 1)).status).toBe(201);
    });

    it('requires committed funding when the proven worst case exceeds the price', async () => {
      const c = await createCampaign(w);
      await invite(w, c.id);
      await acceptAll(w, c.id);
      await assignOperator(w, c.id);
      await simulateEconomicsValidation(t, c.id, { costUpperBoundMinor: 23_000 });
      const res = await publish(w, c.id, 1);
      expect(errorOf(res)).toEqual({ status: 422, code: 'UNFUNDED_CAMPAIGN' });
      expect(gates(res)).toEqual(['FUNDING:REQUIRED']);
      expect((await commitFunding(w, c.id, 150_000)).status).toBe(201);
      expect(errorOf(await publish(w, c.id, 1))).toEqual({ status: 409, code: 'ECONOMICS_NOT_VALIDATED' });
      await simulateEconomicsValidation(t, c.id, { costUpperBoundMinor: 23_000 });
      expect((await publish(w, c.id, 1)).status).toBe(201);
    });

    it('counts the delivery charge the customer pays toward the worst case before requiring funding', async () => {
      const plan = { mode: 'SPLIT_SHIPPING', operatorName: 'Each merchant ships (simulated)', customerInstructions: '2 parcels', coverage: ['Liwa'], deliveryMinor: 1500, isSimulated: true };
      // price 20000 + delivery 1500 = 21500 collected per box: a 21000 worst case is covered without a sponsor
      const covered = await createCampaign(w, campaignInput({ fulfillmentPlan: plan }));
      await invite(w, covered.id);
      await acceptAll(w, covered.id);
      await simulateEconomicsValidation(t, covered.id, { costUpperBoundMinor: 21_000 });
      expect((await publish(w, covered.id, 1)).status).toBe(201);

      // 22000 exceeds price + delivery, so funding is still required
      const short = await createCampaign(w, campaignInput({ fulfillmentPlan: plan }));
      await invite(w, short.id);
      await acceptAll(w, short.id);
      await simulateEconomicsValidation(t, short.id, { costUpperBoundMinor: 22_000 });
      const res = await publish(w, short.id, 1);
      expect(errorOf(res)).toEqual({ status: 422, code: 'UNFUNDED_CAMPAIGN' });
      expect(res.body.error.details).toEqual([
        { gate: 'FUNDING', reason: 'REQUIRED', costUpperBoundMinor: 22_000, priceMinor: 20_000, deliveryMinor: 1500 },
      ]);
    });

    it('exposes canonical economics inputs and refuses a proof computed from changed inputs', async () => {
      const econ = t.app.get(CampaignEconomicsService);
      const c = await createCampaign(w);
      await invite(w, c.id);
      await acceptAll(w, c.id, [w.merchants[0]]);
      const { campaignVersionId, version } = await econ.latestVersion(w.regionId, c.id);
      expect(version).toBe(1);
      const before = await econ.economicsInputs(campaignVersionId);
      expect(before.inputs).toMatchObject({ campaignId: c.id, version: 1, kind: 'BOX', priceMinor: 20000, itemCount: 4, maxBoxes: 50, committedFundingMinor: 0 });
      expect(before.inputs.products).toHaveLength(2); // only the accepted merchant
      expect(before.inputs.products[0]).toMatchObject({ businessId: w.merchants[0].businessId, payoutPerUnitMinor: 1500, allocatedQuantity: 10, maxPerBox: 2 });
      expect(before.inputHash).toBe(createHash('sha256').update(canonicalJson(before.inputs)).digest('hex'));
      expect(await econ.economicsInputsHash(campaignVersionId)).toBe(before.inputHash);
      await expect(econ.latestVersion(w.regionId, '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ code: 'NOT_FOUND' });

      await acceptAll(w, c.id, [w.merchants[1]]);
      const after = await econ.economicsInputs(campaignVersionId);
      expect(after.inputHash).not.toBe(before.inputHash);
      await expect(econ.recordEconomicsValidation(campaignVersionId, { inputHash: before.inputHash, costUpperBoundMinor: 15000, valid: true })).rejects.toMatchObject({
        code: 'ECONOMICS_INPUTS_CHANGED',
      });
      await assignOperator(w, c.id);
      const cap = await econ.recordEconomicsValidation(campaignVersionId, { inputHash: after.inputHash, costUpperBoundMinor: 15000, valid: true });
      expect(cap).toMatchObject({ proof_input_hash: after.inputHash, cost_upper_bound_minor: 15000 });
      expect(cap.validated_at).not.toBeNull();
      expect((await campaignStatus(c.id)).status).toBe('READY');
    });
  });

  // ============================================================================================ merchant authority
  describe('merchant consent authority (owner/delegated only, never the admin)', () => {
    let w: CampaignWorld;
    let campaignId: string;
    beforeAll(async () => {
      w = await createCampaignWorld(t, { merchants: 2 });
      campaignId = (await createCampaign(w)).id;
      await invite(w, campaignId);
    });

    it('staff and managers without campaigns.accept_terms are refused; a delegated manager can accept', async () => {
      const m = w.merchants[0];
      const p = await participationId(t, campaignId, m.businessId);
      const staffUser = await createUser(t.db);
      await addMember(t.db, { businessId: m.businessId, userId: staffUser.id, role: 'STAFF', allBranches: true });
      const staff = await t.client().actAs(staffUser.id);
      expect(errorOf(await accept(m, p, { client: staff }))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      expect(errorOf(await staff.get(participationsBase(m.businessId)))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });

      const managerUser = await createUser(t.db);
      await addMember(t.db, { businessId: m.businessId, userId: managerUser.id, role: 'MANAGER', allBranches: true });
      const manager = await t.client().actAs(managerUser.id);
      expect((await manager.get(participationsBase(m.businessId))).status).toBe(200); // campaigns.read is a manager default
      expect(errorOf(await accept(m, p, { client: manager }))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      const declineByManager = await manager.post(`${participationsBase(m.businessId)}/${p}/decline`, { reason: 'no' }, { idempotencyKey: true });
      expect(errorOf(declineByManager)).toEqual({ status: 403, code: 'PERMISSION_DENIED' });

      const stranger = await t.client().actAs((await createUser(t.db)).id);
      expect(errorOf(await accept(m, p, { client: stranger }))).toEqual({ status: 404, code: 'NOT_FOUND' });
      expect(errorOf(await termsOf(stranger, m.businessId, p))).toEqual({ status: 404, code: 'NOT_FOUND' });
      // another merchant cannot reach this participation through its own business either
      const other = w.merchants[1];
      expect(errorOf(await other.client.get(`${participationsBase(other.businessId)}/${p}`))).toEqual({ status: 404, code: 'NOT_FOUND' });

      const delegateUser = await createUser(t.db);
      const delegate = await addMember(t.db, { businessId: m.businessId, userId: delegateUser.id, role: 'MANAGER', permissions: ['campaigns.accept_terms'], allBranches: true });
      const delegated = await t.client().actAs(delegateUser.id);
      const ok = await accept(m, p, { client: delegated });
      expect(ok.status).toBe(201);
      const row = await t.db.one(`SELECT accepted_by, accepted_membership_id FROM campaign_participations WHERE id = $1`, [p]);
      expect(row).toEqual({ accepted_by: delegateUser.id, accepted_membership_id: delegate.id });
    });

    it('a branch-limited delegate cannot commit stock of a branch outside its membership', async () => {
      const m = w.merchants[1];
      const otherBranch = await createBranch(t.db, { businessId: m.businessId, regionId: w.regionId, name: 'Second stall' });
      const ownBranch = await createBranch(t.db, { businessId: m.businessId, regionId: w.regionId, name: 'Limited stall' });
      const user = await createUser(t.db);
      await addMember(t.db, { businessId: m.businessId, userId: user.id, role: 'MANAGER', permissions: ['campaigns.accept_terms'], branchIds: [ownBranch.id] });
      const limited = await t.client().actAs(user.id);
      const p = await participationId(t, campaignId, m.businessId);
      const products = [{ variantId: m.variants[0].variantId, branchId: otherBranch.id, allocatedQuantity: 5, payoutPerUnitMinor: 1000, maxPerBox: 1 }];
      expect(errorOf(await accept(m, p, { client: limited, products }))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      expect((await accept(m, p, { client: limited, products: [{ ...products[0], branchId: ownBranch.id }] })).status).toBe(201);
    });

    it('rejects foreign or unsellable products and per-box caps above the campaign rule', async () => {
      const m = w.merchants[0];
      const p = await participationId(t, campaignId, m.businessId);
      const foreign = w.merchants[1];
      const res = await accept(m, p, { products: [{ variantId: foreign.variants[0].variantId, branchId: m.branchId, allocatedQuantity: 5, payoutPerUnitMinor: 1000, maxPerBox: 1 }] });
      expect(errorOf(res)).toEqual({ status: 422, code: 'INVALID_CAMPAIGN_PRODUCT' });
      expect(res.body.error.details).toEqual([{ variantId: foreign.variants[0].variantId, reason: 'UNKNOWN_VARIANT' }]);
      const draft = await createProduct(t.db, { businessId: m.businessId, status: 'DRAFT' });
      const res2 = await accept(m, p, {
        products: [
          { variantId: draft.variantId, branchId: m.branchId, allocatedQuantity: 5, payoutPerUnitMinor: 1000, maxPerBox: 1 },
          { variantId: m.variants[0].variantId, branchId: m.branchId, allocatedQuantity: 5, payoutPerUnitMinor: 1000, maxPerBox: 3 },
        ],
      });
      expect(errorOf(res2)).toEqual({ status: 422, code: 'INVALID_CAMPAIGN_PRODUCT' });
      expect(res2.body.error.details).toEqual([
        { variantId: draft.variantId, reason: 'VARIANT_NOT_SELLABLE' },
        { variantId: m.variants[0].variantId, reason: 'MAX_PER_BOX_ABOVE_RULE', maximumPerSku: 2 },
      ]);
    });

    it('the administrator can never accept on a merchant’s behalf', async () => {
      const m = w.merchants[0];
      const fresh = await createCampaign(w);
      await invite(w, fresh.id, [m.businessId]);
      const p = await participationId(t, fresh.id, m.businessId);
      const terms = await termsOf(m.client, m.businessId, p);
      const body = { campaignVersion: 1, termsHash: terms.body.data.participation.termsHash, products: productsFor(m) };
      const res = await w.admin.post(`${participationsBase(m.businessId)}/${p}/accept`, body, { idempotencyKey: true });
      expect(errorOf(res)).toEqual({ status: 404, code: 'NOT_FOUND' });
      expect((await w.admin.post(`${adminBase(w)}/${fresh.id}/participations/${p}/accept`, body, { idempotencyKey: true })).status).toBe(404);
      expect((await t.db.one(`SELECT status, accepted_by FROM campaign_participations WHERE id = $1`, [p])).status).toBe('INVITED');
      // the admin list shows the invitation, never as accepted
      const listRes = await w.admin.get(`${adminBase(w)}/${fresh.id}/participations`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toEqual([expect.objectContaining({ id: p, status: 'INVITED' })]);
    });

    it('B12: each listed participation carries the campaign name, kind, observed status and window', async () => {
      const m = await addCampaignMerchant(t, w.regionId);
      const input = campaignInput({ name: { en: 'Eid Date Box (synthetic)', ar: 'صندوق تمور العيد' } });
      const fresh = await createCampaign(w, input);
      await invite(w, fresh.id, [m.businessId]);
      const p = await participationId(t, fresh.id, m.businessId);
      const listed = await m.client.get(participationsBase(m.businessId));
      expect(listed.status).toBe(200);
      const item = listed.body.data.find((x: { id: string }) => x.id === p);
      expect(item.campaign).toEqual({
        name: { en: 'Eid Date Box (synthetic)', ar: 'صندوق تمور العيد' },
        kind: 'BOX',
        status: 'INVITING',
        startsAt: new Date(input.startsAt as string).toISOString(),
        endsAt: new Date(input.endsAt as string).toISOString(),
      });
      expect(contractProblems('Participation', item)).toEqual([]);
      // Both lists name the business (admin rows need no extra lookup).
      const biz = await t.db.one<{ name_en: string; name_ar: string | null }>(`SELECT name_en, name_ar FROM businesses WHERE id = $1`, [m.businessId]);
      const businessName = biz.name_ar ? { en: biz.name_en, ar: biz.name_ar } : { en: biz.name_en };
      expect(item.businessName).toEqual(businessName);
      const adminList = await w.admin.get(`${adminBase(w)}/${fresh.id}/participations`);
      expect(adminList.status).toBe(200);
      const adminItem = adminList.body.data.find((x: { id: string }) => x.id === p);
      expect(adminItem.businessName).toEqual(businessName);
      expect(contractProblems('Participation', adminItem)).toEqual([]);
      // List items only: the single read keeps its shape.
      expect((await m.client.get(`${participationsBase(m.businessId)}/${p}`)).body.data.campaign).toBeUndefined();

      // A published campaign past its served end reads ENDED before the end job records it.
      const v1 = await t.db.one<{ id: string }>(`SELECT id FROM campaign_versions WHERE campaign_id = $1 AND version = 1`, [fresh.id]);
      await t.db.exec(`ALTER TABLE campaign_versions DISABLE TRIGGER campaign_versions_immutable`);
      try {
        await t.db.exec(`UPDATE campaign_versions SET starts_at = now() - interval '2 days', ends_at = now() - interval '1 day' WHERE id = $1`, [v1.id]);
      } finally {
        await t.db.exec(`ALTER TABLE campaign_versions ENABLE TRIGGER campaign_versions_immutable`);
      }
      await t.db.exec(`UPDATE campaigns SET status = 'PUBLISHED', published_version_id = $2 WHERE id = $1`, [fresh.id, v1.id]);
      const ended = (await m.client.get(participationsBase(m.businessId))).body.data.find((x: { id: string }) => x.id === p);
      expect(ended.campaign).toMatchObject({ status: 'ENDED', endsAt: expect.any(String) });
      expect(new Date(ended.campaign.endsAt).getTime()).toBeLessThan(Date.now());
    });

    it('a rejected invitation is final for that version and leaves marketplace visibility untouched', async () => {
      const m = await addCampaignMerchant(t, w.regionId);
      const fresh = await createCampaign(w);
      await invite(w, fresh.id, [m.businessId]);
      const p = await participationId(t, fresh.id, m.businessId);
      const url = `${participationsBase(m.businessId)}/${p}/decline`;
      const declined = await m.client.post(url, { reason: 'Not this season' }, { idempotencyKey: 'campaign-decline-0001' });
      expect(declined.status).toBe(201);
      expect(declined.body.data).toMatchObject({ status: 'DECLINED', products: [] });
      expect((await m.client.post(url, { reason: 'Not this season' }, { idempotencyKey: 'campaign-decline-0001' })).headers['idempotent-replayed']).toBe('true');
      expect((await m.client.post(url, { reason: 'again' }, { idempotencyKey: true })).body.data.status).toBe('DECLINED');
      expect(errorOf(await accept(m, p))).toEqual({ status: 409, code: 'INVALID_TRANSITION' });
      expect(errorOf(await m.client.post(`${participationsBase(m.businessId)}/${p}/withdraw`, { reason: 'x' }, { idempotencyKey: true }))).toEqual({
        status: 409,
        code: 'INVALID_TRANSITION',
      });
      const row = await t.db.one(`SELECT decided_by, decision_reason FROM campaign_participations WHERE id = $1`, [p]);
      expect(row).toEqual({ decided_by: m.ownerId, decision_reason: 'Not this season' });
      expect(await auditActions(p)).toEqual(['campaign.participation.declined']);
      const storefront = await t.client().get(`/v1/businesses/${m.businessId}`);
      expect(storefront.status).toBe(200);
      expect((await t.db.one(`SELECT status FROM businesses WHERE id = $1`, [m.businessId])).status).toBe('VERIFIED');
    });
  });

  // ============================================================================================ stale versions
  describe('versioned terms: stale acceptance and successor versions', () => {
    let w: CampaignWorld;
    beforeAll(async () => {
      w = await createCampaignWorld(t, { merchants: 2 });
    });

    it('refuses acceptance of a superseded version, a wrong version number or a wrong terms hash', async () => {
      const c = await createCampaign(w);
      await invite(w, c.id);
      const [m1, m2] = w.merchants;
      await acceptAll(w, c.id, [m1]);
      const oldP1 = await participationId(t, c.id, m1.businessId, 1);
      const oldP2 = await participationId(t, c.id, m2.businessId, 1);
      const oldTerms = await termsOf(m2.client, m2.businessId, oldP2);

      const edited = await w.admin.patch(`${adminBase(w)}/${c.id}`, campaignInput({ priceMinor: 22000 }), { ifMatch: 1 });
      expect(edited.status).toBe(200);
      expect(edited.body.data).toMatchObject({ version: 2, priceMinor: 22000, status: 'INVITING' });
      expect(await eventsOf(t, 'campaign.version_created', c.id)).toHaveLength(1);

      const stale = await accept(m2, oldP2, { campaignVersion: 1, termsHash: oldTerms.body.data.participation.termsHash });
      expect(errorOf(stale)).toEqual({ status: 409, code: 'CAMPAIGN_VERSION_STALE' });
      expect(stale.body.error.details).toEqual([{ currentVersion: 2 }]);
      const staleDecline = await m2.client.post(`${participationsBase(m2.businessId)}/${oldP2}/decline`, { reason: 'old' }, { idempotencyKey: true });
      expect(errorOf(staleDecline)).toEqual({ status: 409, code: 'CAMPAIGN_VERSION_STALE' });

      const newP2 = await participationId(t, c.id, m2.businessId, 2);
      const newTerms = await termsOf(m2.client, m2.businessId, newP2);
      expect(newTerms.body.data.participation).toMatchObject({ status: 'INVITED', campaignVersion: 2 });
      expect(newTerms.body.data.participation.termsHash).not.toBe(oldTerms.body.data.participation.termsHash);
      expect(newTerms.body.data.campaignTerms).toMatchObject({ version: 2, priceMinor: 22000 });
      expect(errorOf(await accept(m2, newP2, { campaignVersion: 1, termsHash: newTerms.body.data.participation.termsHash }))).toEqual({
        status: 409,
        code: 'CAMPAIGN_VERSION_STALE',
      });
      expect(errorOf(await accept(m2, newP2, { campaignVersion: 2, termsHash: oldTerms.body.data.participation.termsHash }))).toEqual({
        status: 409,
        code: 'TERMS_HASH_MISMATCH',
      });

      // m1's earlier acceptance is history; v2 carries it only as a PROPOSED pre-fill that m1 must accept again
      expect((await t.db.one(`SELECT status FROM campaign_participations WHERE id = $1`, [oldP1])).status).toBe('ACCEPTED');
      const newP1 = await participationId(t, c.id, m1.businessId, 2);
      const proposal = await termsOf(m1.client, m1.businessId, newP1);
      expect(proposal.body.data.participation).toMatchObject({ status: 'PROPOSED', campaignVersion: 2 });
      expect(proposal.body.data.participation.products).toHaveLength(2);
      expect(proposal.body.data.campaignTerms.eligibleProducts).toEqual([]); // nothing eligible before acceptance
      const v1 = await t.db.one(`SELECT price_minor FROM campaign_versions WHERE campaign_id = $1 AND version = 1`, [c.id]);
      expect(v1.price_minor).toBe(20000); // offered version untouched
      await expect(t.db.exec(`UPDATE campaign_versions SET price_minor = 1 WHERE campaign_id = $1 AND version = 1`, [c.id])).rejects.toThrow(/sealed/);

      await acceptAll(w, c.id);
      await assignOperator(w, c.id);
      await simulateEconomicsValidation(t, c.id);
      expect(errorOf(await publish(w, c.id, 1))).toEqual({ status: 412, code: 'VERSION_CONFLICT' });
      const pub = await publish(w, c.id, 2);
      expect(pub.status).toBe(201);
      expect(pub.body.data).toMatchObject({ status: 'PUBLISHED', version: 2, priceMinor: 22000 });
    });
  });

  // ============================================================================================ post-publication
  describe('after publication: immutable served version, allocation reductions and withdrawal', () => {
    let w: CampaignWorld;
    let campaignId: string;
    beforeAll(async () => {
      w = await createCampaignWorld(t, { merchants: 2 });
      campaignId = (await publishedCampaign(w)).id;
    });

    it('a post-publication edit creates version 2 for renewed acceptance while version 1 keeps serving customers', async () => {
      const edit = await w.admin.patch(`${adminBase(w)}/${campaignId}`, campaignInput({ priceMinor: 19000 }), { ifMatch: 1 });
      expect(edit.status).toBe(200);
      expect(edit.headers.etag).toBe('"2"');
      expect(edit.body.data).toMatchObject({ version: 2, priceMinor: 19000, status: 'PUBLISHED', eligibleProducts: [] });
      const pub = await t.client().get(`/v1/campaigns/${campaignId}`);
      expect(pub.body.data).toMatchObject({ version: 1, priceMinor: 20000, status: 'PUBLISHED' });
      expect(pub.body.data.eligibleProducts).toHaveLength(4);
      const parts = await w.admin.get(`${adminBase(w)}/${campaignId}/participations`);
      const byVersion = (v: number) => parts.body.data.filter((p: { campaignVersion: number }) => p.campaignVersion === v).map((p: { status: string }) => p.status);
      expect(byVersion(1)).toEqual(['ACCEPTED', 'ACCEPTED']);
      expect(byVersion(2)).toEqual(['PROPOSED', 'PROPOSED']);
      // the merchant list shows the served and the pending version
      const mine = await w.merchants[0].client.get(participationsBase(w.merchants[0].businessId));
      expect(mine.body.data.map((p: { campaignVersion: number }) => p.campaignVersion).sort()).toEqual([1, 2]);
      // operator grants are copied, funding is not (it backs the live version)
      const v2 = await t.db.one<{ id: string }>(`SELECT id FROM campaign_versions WHERE campaign_id = $1 AND version = 2`, [campaignId]);
      expect((await t.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM campaign_operator_grants WHERE campaign_version_id = $1`, [v2.id])).n).toBe(1);
      expect((await t.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM campaign_funding WHERE campaign_version_id = $1`, [v2.id])).n).toBe(0);
      // published products are immutable in the database too
      await expect(
        t.db.exec(
          `UPDATE campaign_products SET payout_per_unit_minor = 1 WHERE participation_id = (SELECT p.id FROM campaign_participations p JOIN campaign_versions v ON v.id = p.campaign_version_id WHERE v.campaign_id = $1 AND v.version = 1 LIMIT 1)`,
          [campaignId],
        ),
      ).rejects.toThrow(/published version/);
      const notYet = await publish(w, campaignId, 2);
      expect(errorOf(notYet)).toEqual({ status: 409, code: 'CAMPAIGN_NOT_READY' });
      expect(gates(notYet)).toContain('ACCEPTANCES:PENDING');
    });

    it('allocations of the served version shrink only down to reserved + sold; nothing else may change', async () => {
      const m = w.merchants[0];
      const p1 = await participationId(t, campaignId, m.businessId, 1);
      const target = m.variants[0].variantId;
      await t.db.exec(`UPDATE campaign_products SET reserved_quantity = 3, sold_quantity = 2 WHERE participation_id = $1 AND variant_id = $2`, [p1, target]);
      const terms = await termsOf(m.client, m.businessId, p1);
      const base = { campaignVersion: 1, termsHash: terms.body.data.participation.termsHash };
      const withAllocation = (n: number, extra: Record<string, unknown> = {}) =>
        productsFor(m).map((x) => (x.variantId === target ? { ...x, allocatedQuantity: n, ...extra } : x));

      const below = await accept(m, p1, { ...base, products: withAllocation(4) });
      expect(errorOf(below)).toEqual({ status: 409, code: 'ALLOCATION_BELOW_OBLIGATIONS' });
      expect(below.body.error.details).toEqual([{ variantId: target, branchId: m.branchId, minimumQuantity: 5 }]);
      expect(errorOf(await accept(m, p1, { ...base, products: withAllocation(12) }))).toEqual({ status: 409, code: 'CAMPAIGN_VERSION_IMMUTABLE' });
      expect(errorOf(await accept(m, p1, { ...base, products: withAllocation(10, { payoutPerUnitMinor: 900 }) }))).toEqual({
        status: 409,
        code: 'CAMPAIGN_VERSION_IMMUTABLE',
      });
      expect(errorOf(await accept(m, p1, { ...base, products: withAllocation(10).slice(0, 1) }))).toEqual({ status: 409, code: 'CAMPAIGN_VERSION_IMMUTABLE' });
      const reduced = await accept(m, p1, { ...base, products: withAllocation(6) });
      expect(reduced.status).toBe(201);
      expect(reduced.body.data.products.find((x: { variantId: string }) => x.variantId === target).allocatedQuantity).toBe(6);
      expect(await auditActions(p1)).toEqual(['campaign.participation.accepted', 'campaign.participation.allocation_reduced']);
      // the database CHECK backs the rule even for a direct write
      await expect(t.db.exec(`UPDATE campaign_products SET allocated_quantity = 4 WHERE participation_id = $1 AND variant_id = $2`, [p1, target])).rejects.toThrow();
      const pub = await t.client().get(`/v1/campaigns/${campaignId}`);
      expect(pub.body.data.eligibleProducts.find((x: { variant: { id: string } }) => x.variant.id === target).availableQuantity).toBe(1);
    });

    it('publishing the re-accepted successor replaces the served version and releases the old unreserved allocation', async () => {
      await acceptAll(w, campaignId);
      await commitFunding(w, campaignId);
      await simulateEconomicsValidation(t, campaignId);
      const pub = await publish(w, campaignId, 2);
      expect(pub.status).toBe(201);
      expect(pub.body.data).toMatchObject({ status: 'PUBLISHED', version: 2, priceMinor: 19000 });
      expect((await t.client().get(`/v1/campaigns/${campaignId}`)).body.data).toMatchObject({ version: 2, priceMinor: 19000 });
      const old = await t.db.query<{ allocated_quantity: number; reserved_quantity: number; sold_quantity: number }>(
        `SELECT cp.allocated_quantity, cp.reserved_quantity, cp.sold_quantity FROM campaign_products cp
           JOIN campaign_participations p ON p.id = cp.participation_id JOIN campaign_versions v ON v.id = p.campaign_version_id
          WHERE v.campaign_id = $1 AND v.version = 1`,
        [campaignId],
      );
      for (const r of old) expect(r.allocated_quantity).toBe(r.reserved_quantity + r.sold_quantity);
      expect(old.some((r) => r.allocated_quantity === 5)).toBe(true); // obligations preserved
      const events = await eventsOf(t, 'campaign.published', campaignId);
      expect(events.at(-1)!.payload).toMatchObject({ version: 2, previousVersion: 1 });
    });

    it('withdrawal stops future allocation, keeps obligations and pauses a campaign that falls below its minimum', async () => {
      const m = w.merchants[1];
      const p2 = await participationId(t, campaignId, m.businessId, 2);
      const target = m.variants[1].variantId;
      await t.db.exec(`UPDATE campaign_products SET sold_quantity = 1 WHERE participation_id = $1 AND variant_id = $2`, [p2, target]);
      const res = await m.client.post(`${participationsBase(m.businessId)}/${p2}/withdraw`, { reason: 'Harvest shortfall' }, { idempotencyKey: 'campaign-withdraw-0001' });
      expect(res.status).toBe(201);
      expect(res.body.data.status).toBe('WITHDRAWN');
      const replay = await m.client.post(`${participationsBase(m.businessId)}/${p2}/withdraw`, { reason: 'Harvest shortfall' }, { idempotencyKey: 'campaign-withdraw-0001' });
      expect(replay.headers['idempotent-replayed']).toBe('true');
      const rows = await t.db.query<{ variant_id: string; allocated_quantity: number; sold_quantity: number; active: boolean }>(
        `SELECT variant_id, allocated_quantity, sold_quantity, active FROM campaign_products WHERE participation_id = $1`,
        [p2],
      );
      expect(rows.every((r) => !r.active)).toBe(true);
      expect(rows.find((r) => r.variant_id === target)).toMatchObject({ allocated_quantity: 1, sold_quantity: 1 });
      const state = await campaignStatus(campaignId);
      expect(state).toMatchObject({ status: 'PAUSED', status_reason: 'PARTICIPANT_WITHDRAWN' });
      const pub = await t.client().get(`/v1/campaigns/${campaignId}`);
      expect(pub.body.data.status).toBe('PAUSED');
      expect(pub.body.data.eligibleProducts.every((x: { businessId: string; availableQuantity: number }) => x.businessId !== m.businessId && x.availableQuantity === 0)).toBe(true);
      expect((await t.client().get(`/v1/campaigns?regionId=${w.regionId}`)).body.data).toEqual([]);
      expect(await auditActions(p2)).toEqual(['campaign.participation.accepted', 'campaign.participation.withdrawn']);
      expect(await auditActions(campaignId)).toContain('campaign.paused');
      // resuming re-checks every gate on the served version
      expect(errorOf(await publish(w, campaignId, 2))).toEqual({ status: 409, code: 'CAMPAIGN_NOT_READY' });
    });
  });

  // ============================================================================================ pause / resume / end
  describe('pause, resume and end of the window', () => {
    it('pauses and resumes idempotently, and ENDED campaigns leave the public list', async () => {
      const w = await createCampaignWorld(t, { merchants: 2 });
      const c = await publishedCampaign(w);
      const url = `${adminBase(w)}/${c.id}/pause`;
      const paused = await w.admin.post(url, { reason: 'Hub closed for weather' }, { idempotencyKey: 'campaign-pause-0001' });
      expect(paused.status).toBe(201);
      expect(paused.body.data.status).toBe('PAUSED');
      expect((await w.admin.post(url, { reason: 'Hub closed for weather' }, { idempotencyKey: 'campaign-pause-0001' })).headers['idempotent-replayed']).toBe('true');
      expect((await w.admin.post(url, { reason: 'again' }, { idempotencyKey: true })).body.data.status).toBe('PAUSED');
      expect(await eventsOf(t, 'campaign.paused', c.id)).toHaveLength(1);
      const resumed = await publish(w, c.id, 1);
      expect(resumed.status).toBe(201);
      expect(resumed.body.data.status).toBe('PUBLISHED');
      expect(await auditActions(c.id)).toContain('campaign.resumed');

      await t.db.exec(`ALTER TABLE campaign_versions DISABLE TRIGGER campaign_versions_immutable`);
      try {
        await t.db.exec(
          `UPDATE campaign_versions SET starts_at = now() - interval '3 days', ends_at = now() - interval '1 minute' WHERE campaign_id = $1`,
          [c.id],
        );
      } finally {
        await t.db.exec(`ALTER TABLE campaign_versions ENABLE TRIGGER campaign_versions_immutable`);
      }
      expect((await t.client().get(`/v1/campaigns/${c.id}`)).body.data.status).toBe('ENDED');
      expect((await t.client().get(`/v1/campaigns?regionId=${w.regionId}`)).body.data).toEqual([]);
      await t.jobs.runNow(CAMPAIGNS_END_JOB);
      expect((await campaignStatus(c.id)).status).toBe('ENDED');
      expect(errorOf(await w.admin.post(url, { reason: 'late' }, { idempotencyKey: true }))).toEqual({ status: 409, code: 'INVALID_TRANSITION' });
      expect(errorOf(await w.admin.patch(`${adminBase(w)}/${c.id}`, campaignInput(), { ifMatch: 1 }))).toEqual({ status: 409, code: 'CAMPAIGN_STATE_CONFLICT' });
    });
  });

  // ============================================================================================ region scope (T-047)
  describe('region-scoped administration (T-047)', () => {
    let a: CampaignWorld;
    let b: CampaignWorld;
    let campaignA: string;
    beforeAll(async () => {
      a = await createCampaignWorld(t, { merchants: 1 });
      b = await createCampaignWorld(t, { merchants: 1 });
      campaignA = (await createCampaign(a)).id;
    });

    it('an admin of region B cannot see or manage region A campaigns, by URL or by id', async () => {
      expect(errorOf(await b.admin.get(adminBase(a)))).toEqual({ status: 404, code: 'NOT_FOUND' });
      expect(errorOf(await b.admin.post(adminBase(a), campaignInput(), { idempotencyKey: true }))).toEqual({ status: 404, code: 'NOT_FOUND' });
      expect(errorOf(await b.admin.get(`${adminBase(a)}/${campaignA}`))).toEqual({ status: 404, code: 'NOT_FOUND' });
      // own region path, foreign campaign id
      const own = adminBase(b);
      expect(errorOf(await b.admin.get(`${own}/${campaignA}`))).toEqual({ status: 404, code: 'NOT_FOUND' });
      expect(errorOf(await b.admin.patch(`${own}/${campaignA}`, campaignInput(), { ifMatch: 1 }))).toEqual({ status: 404, code: 'NOT_FOUND' });
      expect(errorOf(await b.admin.post(`${own}/${campaignA}/invitations`, { businessIds: [b.merchants[0].businessId] }, { idempotencyKey: true }))).toEqual({
        status: 404,
        code: 'NOT_FOUND',
      });
      expect(errorOf(await b.admin.post(`${own}/${campaignA}/publish`, undefined, { idempotencyKey: true, ifMatch: 1 }))).toEqual({ status: 404, code: 'NOT_FOUND' });
      expect(errorOf(await b.admin.post(`${own}/${campaignA}/funding`, { funderName: 'x', commitmentReference: 'y', committedMinor: 5, isSimulated: true }, { idempotencyKey: true }))).toEqual({
        status: 404,
        code: 'NOT_FOUND',
      });
      expect(errorOf(await b.admin.get(`${own}/${campaignA}/participations`))).toEqual({ status: 404, code: 'NOT_FOUND' });
      // a region A admin cannot invite a region B business
      const res = await a.admin.post(`${adminBase(a)}/${campaignA}/invitations`, { businessIds: [b.merchants[0].businessId] }, { idempotencyKey: true });
      expect(errorOf(res)).toEqual({ status: 422, code: 'BUSINESS_NOT_ELIGIBLE' });
      // an unauthenticated caller and a plain customer are refused
      expect((await t.client().get(adminBase(a))).status).toBe(401);
      const customer = await t.client().actAs((await createUser(t.db)).id);
      expect(errorOf(await customer.get(adminBase(a)))).toEqual({ status: 404, code: 'NOT_FOUND' });
    });

    it('finance and fulfillment authority are separate explicit grants; operators must belong to the region', async () => {
      const plainAdmin = await createUser(t.db);
      await addRegionMember(t.db, { regionId: a.regionId, userId: plainAdmin.id, role: 'COMMUNITY_ADMIN' });
      const plain = await t.client().actAs(plainAdmin.id);
      expect((await plain.get(`${adminBase(a)}/${campaignA}`)).status).toBe(200);
      const fund = await plain.post(`${adminBase(a)}/${campaignA}/funding`, { funderName: 'x', commitmentReference: 'y', committedMinor: 5, isSimulated: true }, { idempotencyKey: true });
      expect(errorOf(fund)).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      const op = await plain.post(`${adminBase(a)}/${campaignA}/operators`, { userId: a.operatorId, permissions: ['fulfillment.operate'] }, { idempotencyKey: true });
      expect(errorOf(op)).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      const reviewerUser = await createUser(t.db);
      await addRegionMember(t.db, { regionId: a.regionId, userId: reviewerUser.id, role: 'REVIEWER' });
      const reviewer = await t.client().actAs(reviewerUser.id);
      expect(errorOf(await reviewer.post(adminBase(a), campaignInput(), { idempotencyKey: true }))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });

      expect(errorOf(await assignOperator(a, campaignA, b.operatorId))).toEqual({ status: 422, code: 'OPERATOR_NOT_ELIGIBLE' });
      const live = await a.admin.post(`${adminBase(a)}/${campaignA}/funding`, { funderName: 'x', commitmentReference: 'live-1', committedMinor: 5, isSimulated: false }, { idempotencyKey: true });
      expect(errorOf(live)).toEqual({ status: 422, code: 'SIMULATION_ONLY' });
      const body = { funderName: 'Sponsor (simulated)', commitmentReference: 'SIM-DUP-1', committedMinor: 5000, isSimulated: true };
      expect((await a.admin.post(`${adminBase(a)}/${campaignA}/funding`, body, { idempotencyKey: true })).status).toBe(201);
      expect(errorOf(await a.admin.post(`${adminBase(a)}/${campaignA}/funding`, body, { idempotencyKey: true }))).toEqual({ status: 409, code: 'DUPLICATE_COMMITMENT' });
    });
  });

  // ============================================================================================ privacy (BE-036 hook)
  it('exports signed campaign decisions as contractual records and revokes operator grants on erasure', async () => {
    const w = await createCampaignWorld(t, { merchants: 2 });
    const c = await publishedCampaign(w);
    const privacy = t.app.get(CampaignsPrivacyContributor);
    const owner = w.merchants[0];
    const exported = (await privacy.export(owner.ownerId)) as { participationDecisions: Array<Record<string, unknown>> };
    expect(exported.participationDecisions).toEqual([
      expect.objectContaining({ campaignId: c.id, businessId: owner.businessId, campaignVersion: 1, status: 'ACCEPTED', acceptedAt: expect.any(String) }),
    ]);
    expect(JSON.stringify(exported)).not.toContain('payout');
    expect(await privacy.export((await createUser(t.db)).id)).toBeUndefined();
    expect(await privacy.erase(w.operatorId)).toEqual({ operatorGrantsRevoked: 1 });
    expect((await t.db.one(`SELECT accepted_by FROM campaign_participations WHERE id = $1`, [await participationId(t, c.id, owner.businessId)])).accepted_by).toBe(
      owner.ownerId,
    );
  });

  // ============================================================================================ concurrency
  it('parallel retries of the same create are applied once', async () => {
    const w = await createCampaignWorld(t, { merchants: 1 });
    const body = campaignInput();
    const results = await Promise.all([0, 1, 2].map(() => w.admin.post(adminBase(w), body, { idempotencyKey: 'campaign-parallel-0001' })));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(new Set(results.map((r) => r.body.data.id)).size).toBe(1);
    expect((await t.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM campaigns WHERE region_id = $1`, [w.regionId])).n).toBe(1);
  });
});
