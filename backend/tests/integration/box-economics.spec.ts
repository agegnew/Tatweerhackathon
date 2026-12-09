import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { CampaignEconomicsService } from '../../src/features/campaigns/campaign-economics.service';
import { allocateBoxMerchandise, BoxQuoteSnapshotSchema, boxSelectionHash } from '../../src/features/liwa-box/box-quote.contract';
import {
  acceptanceProducts,
  economicsWorld,
  MerchantTerms,
  orderBodyFor,
  proposedCampaign,
  quoteBody,
  quoteBox,
  quoteRow,
  validateCampaign,
  validatePath,
} from '../support/factories/box-economics';
import { accept, adminBase, commitFunding, createCampaignWorld, participationId, participationsBase, publish } from '../support/factories/campaigns';
import { addRegionMember, createRegion, createUser } from '../support/factories/identity';
import { BoxWorld, boxCounters, payBox, productsOf, QuoteItem, threeShopSelection } from '../support/factories/liwa-box';
import { newCustomer, newGuest } from '../support/factories/sale';
import { createTestApp, TestApp } from '../support/harness';

/** Merchant 0 accepts its second SKU at a 9000 fils payout; everything else pays 1500 (T-038). */
const EXPENSIVE_SKU: MerchantTerms[] = [{ payouts: [1500, 9000] }, {}, {}];

/**
 * BE-030 box economics against real PostgreSQL: the worst-case funding proof (validateCampaignEconomics) and the box
 * quote (quoteBox) feeding BE-031's prepareBoxOrder. Campaigns are created, accepted, validated and published through
 * the real APIs; nothing on the BE-030 side is simulated. Covers T-038 (worst basket decides, average is not proof),
 * the quote side of T-039 (limits, stock, funding re-checked) and T-040 (exact, reproducible allocations).
 */
describe('BE-030 box economics and selection constraints', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.app.get(RateLimiter).reset());

  const count = async (sql: string, params: unknown[] = []) => (await t.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM (${sql}) x`, params)).n;
  const errorOf = (res: { status: number; body: { error?: { code: string } } }) => ({ status: res.status, code: res.body.error?.code });

  /** The most expensive allowed basket of the EXPENSIVE_SKU world: 2 x 9000 + one 1500 unit from two other shops. */
  const worstBasket = (w: BoxWorld): QuoteItem[] => [
    { product: productsOf(w, 0)[1], quantity: 2 },
    { product: productsOf(w, 1)[0], quantity: 1 },
    { product: productsOf(w, 2)[0], quantity: 1 },
  ];

  // ============================================================================================== validateCampaignEconomics
  describe('validateCampaignEconomics', () => {
    it('proves the worst allowed box, records it through the seam, and only then lets the campaign publish', async () => {
      const w = await createCampaignWorld(t, { merchants: 3 });
      const c = await proposedCampaign(w, { fundingMinor: null });
      expect(errorOf(await publish(w, c.id, 1))).toEqual({ status: 409, code: 'ECONOMICS_NOT_VALIDATED' });

      const res = await validateCampaign(w, c.id);
      expect(res.status).toBe(200);
      const versionId = (await t.db.one<{ id: string }>(`SELECT id FROM campaign_versions WHERE campaign_id = $1`, [c.id])).id;
      const hash = await t.app.get(CampaignEconomicsService).economicsInputsHash(versionId);
      // 4 items x 1500 payout + 2000 configured per-box costs (packaging 1000, provider fee 500, reserve 500) <= 20000.
      expect(res.body.data).toEqual({
        valid: true,
        campaignVersion: 1,
        maximumMerchantPayoutMinor: 6000,
        otherCostsUpperBoundMinor: 2000,
        committedFundingMinor: 0,
        guaranteedRevenueMinor: 20000,
        safeBoxCap: 50,
        inputHash: hash,
        issues: [],
      });
      const cap = await t.db.one(`SELECT cost_upper_bound_minor, proof_input_hash, validated_at FROM campaign_capacity WHERE campaign_version_id = $1`, [versionId]);
      expect({ bound: Number(cap.cost_upper_bound_minor), hash: cap.proof_input_hash, validated: !!cap.validated_at }).toEqual({ bound: 8000, hash, validated: true });
      expect(await t.db.one(`SELECT status FROM campaigns WHERE id = $1`, [c.id])).toEqual({ status: 'READY' });
      const audit = await t.db.one(`SELECT actor_user_id, region_id, detail FROM audit_events WHERE action = 'campaign.economics_validated' AND resource_id = $1`, [c.id]);
      expect(audit).toMatchObject({ actor_user_id: w.adminId, region_id: w.regionId, detail: { valid: true, recorded: true, costUpperBoundMinor: 8000, inputHash: hash } });

      expect((await publish(w, c.id, 1)).status).toBe(201);
    });

    it('T-038: one expensive SKU makes the worst basket unfunded although the average box is profitable; publication waits for enough funding', async () => {
      const w = await createCampaignWorld(t, { merchants: 3 });
      const c = await proposedCampaign(w, { terms: EXPENSIVE_SKU, fundingMinor: 50_000 });

      // One unit of each of four SKUs pays 1500 + 9000 + 1500 + 1500 = 13500; +2000 costs is well under the 20000 price.
      // The worst allowed box (2 x 9000 + 2 x 1500 + 2000 costs = 23000) needs 3000 of sponsor money per box: 150000 for 50 boxes.
      const unfunded = await validateCampaign(w, c.id);
      expect(unfunded.status).toBe(200);
      expect(unfunded.body.data).toMatchObject({
        valid: false,
        maximumMerchantPayoutMinor: 21000,
        otherCostsUpperBoundMinor: 2000,
        committedFundingMinor: 50_000,
        guaranteedRevenueMinor: 20000,
        safeBoxCap: 16,
      });
      expect(unfunded.body.data.issues).toHaveLength(1);
      expect(unfunded.body.data.issues[0]).toMatch(/^WORST_CASE_UNFUNDED: .*3000 fils of sponsor funding.*150000 fils.*cap the campaign at 16 boxes/);
      const versionId = (await t.db.one<{ id: string }>(`SELECT id FROM campaign_versions WHERE campaign_id = $1`, [c.id])).id;
      const cap = await t.db.one(`SELECT cost_upper_bound_minor, validated_at FROM campaign_capacity WHERE campaign_version_id = $1`, [versionId]);
      expect({ bound: Number(cap.cost_upper_bound_minor), validated: cap.validated_at }).toEqual({ bound: 23000, validated: null });
      expect(errorOf(await publish(w, c.id, 1))).toEqual({ status: 409, code: 'ECONOMICS_NOT_VALIDATED' });

      // The remaining 100000 makes every box of the cap safe; the new commitment made the old proof stale first.
      expect((await commitFunding(w, c.id, 100_000)).status).toBe(201);
      expect(errorOf(await publish(w, c.id, 1))).toEqual({ status: 409, code: 'ECONOMICS_NOT_VALIDATED' });
      const funded = await validateCampaign(w, c.id);
      expect(funded.body.data).toMatchObject({ valid: true, committedFundingMinor: 150_000, safeBoxCap: 50, issues: [] });
      expect((await publish(w, c.id, 1)).status).toBe(201);
    });

    it('a proof goes stale when a merchant changes its accepted payouts', async () => {
      const w = await createCampaignWorld(t, { merchants: 3 });
      const c = await proposedCampaign(w);
      expect((await validateCampaign(w, c.id)).body.data.valid).toBe(true);
      const m = w.merchants[0];
      const reaccept = await accept(m, await participationId(t, c.id, m.businessId), { products: acceptanceProducts(m, { payouts: [1600, 1600] }) });
      expect(reaccept.status).toBe(201);
      expect(errorOf(await publish(w, c.id, 1))).toEqual({ status: 409, code: 'ECONOMICS_NOT_VALIDATED' });
      // Worst box now: three 1600 units from merchant 0 + one 1500 unit from another shop.
      const again = await validateCampaign(w, c.id);
      expect(again.body.data).toMatchObject({ valid: true, maximumMerchantPayoutMinor: 6300 });
      expect((await publish(w, c.id, 1)).status).toBe(201);
    });

    it('reports incomplete pools without recording anything', async () => {
      const w = await createCampaignWorld(t, { merchants: 3 });
      // Every merchant caps each SKU at 1 per box and only two shops may appear: 2 shops x 2 SKUs cannot fill 6 items.
      const c = await proposedCampaign(w, {
        campaign: { rules: { itemCount: 6, minimumDistinctBusinesses: 1, maximumDistinctBusinesses: 2, maximumPerSku: 2, maxBoxes: 10, allowOtherPromotions: false } },
        terms: [{ maxPerBox: 1 }, { maxPerBox: 1 }, { maxPerBox: 1 }],
      });
      const res = await validateCampaign(w, c.id);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ valid: false, maximumMerchantPayoutMinor: 0, safeBoxCap: 0 });
      expect(res.body.data.issues[0]).toMatch(/^NO_ALLOWED_BOX: /);
      expect(await count(`SELECT 1 FROM campaign_capacity cc JOIN campaign_versions v ON v.id = cc.campaign_version_id WHERE v.campaign_id = $1`, [c.id])).toBe(0);
    });

    it('authorization: region-scoped, campaigns.manage only, signed-in users only, no request body', async () => {
      const w = await createCampaignWorld(t, { merchants: 2 });
      const c = await proposedCampaign(w);
      // Another region's administrator: its own region path does not see the campaign; ours is not theirs.
      const other = await createRegion(t.db);
      const otherAdmin = await createUser(t.db, { displayName: 'Other admin (synthetic)' });
      await addRegionMember(t.db, { regionId: other.id, userId: otherAdmin.id, role: 'COMMUNITY_ADMIN' });
      const otherClient = await t.client().actAs(otherAdmin.id);
      expect(errorOf(await otherClient.post(`/v1/admin/regions/${other.id}/campaigns/${c.id}/validate`, {}))).toEqual({ status: 404, code: 'NOT_FOUND' });
      expect(errorOf(await otherClient.post(validatePath(w, c.id), {}))).toEqual({ status: 404, code: 'NOT_FOUND' });
      // A region member without region.campaigns.manage (the SUPPORT operator) is forbidden.
      const support = await t.client().actAs(w.operatorId);
      expect(errorOf(await validateCampaign(w, c.id, support))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      // A merchant owner is not a region member at all.
      expect(errorOf(await validateCampaign(w, c.id, w.merchants[0].client))).toEqual({ status: 404, code: 'NOT_FOUND' });
      expect(errorOf(await (await newGuest(t)).post(validatePath(w, c.id), {}))).toEqual({ status: 401, code: 'SESSION_REQUIRED' });
      expect(errorOf(await w.admin.post(validatePath(w, c.id), { maxBoxes: 10 }))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
      expect(errorOf(await w.admin.post(`${adminBase(w)}/not-a-uuid/validate`, {}))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
      expect(await count(`SELECT 1 FROM campaign_capacity cc JOIN campaign_versions v ON v.id = cc.campaign_version_id WHERE v.campaign_id = $1`, [c.id])).toBe(0);
    });
  });

  // ============================================================================================== quoteBox
  describe('quoteBox', () => {
    let w: BoxWorld;
    beforeAll(async () => {
      // The fixed box price is configuration: a non-round 187.50 AED box.
      w = await economicsWorld(t, { campaign: { priceMinor: 18750 } });
    });

    it('prices a valid selection from the configured price and stores exactly the seam quote', async () => {
      const buyer = await newCustomer(t);
      const res = await quoteBox(buyer, w, threeShopSelection(w));
      expect(res.status).toBe(200);
      const q = res.body.data;
      expect(Object.keys(q).sort()).toEqual(['campaignId', 'campaignVersion', 'expiresAt', 'issues', 'lines', 'money', 'quoteId', 'requiredCount', 'selectedCount', 'valid']);
      expect(q).toMatchObject({ campaignId: w.campaignId, campaignVersion: 1, selectedCount: 4, requiredCount: 4, valid: true, issues: [] });
      expect(q.money).toMatchObject({ currency: 'AED', deliveryMinor: 0, feeMinor: 0, taxIncludedMinor: 0, totalMinor: 18750 });
      expect(q.money.subtotalMinor - q.money.discountMinor).toBe(18750);
      const ttl = Date.parse(q.expiresAt) - Date.now();
      expect(ttl).toBeGreaterThan(14 * 60_000);
      expect(ttl).toBeLessThanOrEqual(15 * 60_000);

      // Buyer allocation: reference weights 3000/3500/3000/3000 of 12500 split 18750 exactly (no payout in the response).
      expect(q.lines).toHaveLength(4);
      expect(q.lines.reduce((s: number, l: { paidAllocationMinor: number }) => s + l.paidAllocationMinor, 0)).toBe(18750);
      for (const l of q.lines) {
        expect(Object.keys(l).sort()).toEqual(['businessId', 'discountMinor', 'id', 'name', 'paidAllocationMinor', 'quantity', 'taxIncludedMinor', 'unitPriceMinor', 'variantId']);
        expect(l.unitPriceMinor * l.quantity - l.discountMinor).toBe(l.paidAllocationMinor);
        expect(l.name).toMatch(/\S/);
      }
      expect(JSON.stringify(q)).not.toMatch(/payout|subsidy|funding/i);

      // The stored row and snapshot are what prepareBoxOrder consumes (box-quote.contract.ts).
      const row = await quoteRow(t, q.quoteId);
      expect(row).toMatchObject({ campaign_version_id: w.versionId, business_id: null, user_id: buyer.userId, guest_session_id: null, region_id: w.regionId });
      expect([row.subtotal_minor, row.discount_minor, row.delivery_minor, row.fee_minor, row.tax_included_minor, row.total_minor].map(Number)).toEqual([18750, 0, 0, 0, 0, 18750]);
      const snap = BoxQuoteSnapshotSchema.parse(row.snapshot);
      expect(snap).toMatchObject({ campaignId: w.campaignId, campaignVersionId: w.versionId, version: 1, fulfillmentMode: 'HUB_PICKUP', payoutTotalMinor: 6000 });
      expect(snap.funding).toEqual({ subsidyMinor: 0, commitments: [] });
      // Contractual payouts and buyer allocations are separate fields: 1500 per unit vs the allocated share of 18750.
      for (const l of snap.lines) {
        expect(l.payoutPerUnitMinor).toBe(1500);
        expect(l.paidAllocationMinor).toBe(q.lines.find((x: { id: string }) => x.id === l.campaignProductId).paidAllocationMinor);
      }
      const expected = allocateBoxMerchandise(18750, snap.lines);
      expect(snap.lines.map((l) => l.paidAllocationMinor)).toEqual(snap.lines.map((l) => expected.get(l.campaignProductId)));
    });

    it('is reproducible: the same selection in another order gives the same lines, allocations and selection hash', async () => {
      const buyer = await newCustomer(t);
      const a = await quoteBox(buyer, w, threeShopSelection(w));
      const b = await quoteBox(buyer, w, [...threeShopSelection(w)].reverse());
      expect(b.status).toBe(200);
      expect(b.body.data.lines).toEqual(a.body.data.lines);
      expect(b.body.data.quoteId).not.toBe(a.body.data.quoteId);
      const [sa, sb] = [(await quoteRow(t, a.body.data.quoteId)).snapshot, (await quoteRow(t, b.body.data.quoteId)).snapshot];
      expect(sb.selectionHash).toBe(sa.selectionHash);
      expect(sa.selectionHash).toBe(boxSelectionHash({ version: 1, fulfillmentMode: 'HUB_PICKUP', items: sa.lines }));
    });

    it('a guest quote is bound to its guest session: only that guest can reserve it', async () => {
      const guest = await newGuest(t);
      const res = await quoteBox(guest, w, threeShopSelection(w));
      expect(res.status).toBe(200);
      const row = await quoteRow(t, res.body.data.quoteId);
      expect(row.user_id).toBeNull();
      expect(row.guest_session_id).toEqual(expect.any(String));

      const body = orderBodyFor(w, res.body.data);
      const stranger = await newGuest(t);
      expect(errorOf(await stranger.post(`/v1/campaigns/${w.campaignId}/orders`, body, { idempotencyKey: true }))).toEqual({ status: 404, code: 'NOT_FOUND' });
      const user = await newCustomer(t);
      expect(errorOf(await user.post(`/v1/campaigns/${w.campaignId}/orders`, body, { idempotencyKey: true }))).toEqual({ status: 404, code: 'NOT_FOUND' });
      // The same payer can re-quote against it; another payer cannot even reference it.
      expect(errorOf(await quoteBox(user, w, threeShopSelection(w), { acceptedQuoteId: res.body.data.quoteId }))).toEqual({ status: 404, code: 'NOT_FOUND' });
      const prepared = await guest.post(`/v1/campaigns/${w.campaignId}/orders`, body, { idempotencyKey: true });
      expect(prepared.status).toBe(201);
      expect(prepared.body.data.quoteId).toBe(res.body.data.quoteId);
    });

    it('rejects selections that break the box rules with precise guidance, storing nothing', async () => {
      const buyer = await newCustomer(t);
      const before = await count(`SELECT 1 FROM quotes WHERE campaign_version_id = $1`, [w.versionId]);
      const [a0, a1] = productsOf(w, 0);
      const [b0] = productsOf(w, 1);
      const [c0] = productsOf(w, 2);
      const invalid = async (items: QuoteItem[]) => {
        const res = await quoteBox(buyer, w, items);
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe('BOX_SELECTION_INVALID');
        return res.body.error.details;
      };
      // 3 or 5 units for a 4-item box.
      expect(await invalid([{ product: a0, quantity: 1 }, { product: b0, quantity: 1 }, { product: c0, quantity: 1 }])).toEqual([
        { field: 'items', code: 'ITEM_COUNT', selected: 3, required: 4 },
      ]);
      expect(await invalid([{ product: a0, quantity: 2 }, { product: b0, quantity: 2 }, { product: c0, quantity: 1 }])).toEqual([
        { field: 'items', code: 'ITEM_COUNT', selected: 5, required: 4 },
      ]);
      // Three of one SKU (cap 2) and only one shop (minimum 2).
      expect(await invalid([{ product: a0, quantity: 3 }, { product: a1, quantity: 1 }])).toEqual([
        { field: 'items', code: 'MAX_PER_BOX', campaignProductId: a0.campaignProductId, maximum: 2 },
        { field: 'items', code: 'DISTINCT_BUSINESSES', selected: 1, minimum: 2, maximum: 3 },
      ]);
      // A product that is not in this box.
      const stray = { ...b0, campaignProductId: '0b1c2d3e-0000-4000-8000-00000000abcd' };
      expect(await invalid([{ product: a0, quantity: 2 }, { product: stray, quantity: 1 }, { product: c0, quantity: 1 }])).toEqual([
        { field: 'items', code: 'NOT_IN_CAMPAIGN', campaignProductId: stray.campaignProductId },
      ]);

      // Wrong mode, stale version, malformed requests, unknown campaign.
      expect(errorOf(await quoteBox(buyer, w, threeShopSelection(w), { fulfillmentMode: 'SPLIT_SHIPPING' }))).toEqual({ status: 422, code: 'FULFILLMENT_UNAVAILABLE' });
      const stale = await quoteBox(buyer, w, threeShopSelection(w), { campaignVersion: 2 });
      expect(stale.status).toBe(412);
      expect(stale.body.error).toMatchObject({ code: 'VERSION_CONFLICT', details: [{ currentVersion: 1 }] });
      const dup = quoteBody(w, threeShopSelection(w));
      (dup.items as unknown[]).push((dup.items as unknown[])[0]);
      expect(errorOf(await buyer.post(`/v1/campaigns/${w.campaignId}/quote`, dup))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
      expect(errorOf(await quoteBox(buyer, w, threeShopSelection(w), { totalMinor: 1 }))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
      expect(errorOf(await quoteBox(buyer, w, threeShopSelection(w), { address: 'Villa 7, Liwa (synthetic)' }))).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
      expect(errorOf(await buyer.post(`/v1/campaigns/0b1c2d3e-0000-4000-8000-00000000ffff/quote`, quoteBody(w, threeShopSelection(w))))).toEqual({ status: 404, code: 'NOT_FOUND' });
      expect(errorOf(await buyer.post(`/v1/campaigns/not-a-uuid/quote`, quoteBody(w, threeShopSelection(w))))).toEqual({ status: 404, code: 'NOT_FOUND' });

      expect(await count(`SELECT 1 FROM quotes WHERE campaign_version_id = $1`, [w.versionId])).toBe(before);
    });

    it('a campaign that is not published (draft or paused) cannot be quoted', async () => {
      const cw = await createCampaignWorld(t, { merchants: 2 });
      const draft = await proposedCampaign(cw);
      const buyer = await newCustomer(t);
      expect(errorOf(await buyer.post(`/v1/campaigns/${draft.id}/quote`, { campaignVersion: 1, items: [{ campaignProductId: w.products[0].campaignProductId, quantity: 4 }], fulfillmentMode: 'HUB_PICKUP' }))).toEqual({
        status: 404,
        code: 'NOT_FOUND',
      });

      const paused = await economicsWorld(t, { merchants: 3 });
      const quote = await quoteBox(buyer, paused, threeShopSelection(paused));
      expect(quote.status).toBe(200);
      expect((await paused.admin.post(`${adminBase(paused)}/${paused.campaignId}/pause`, { reason: 'Hub closed (synthetic)' }, { idempotencyKey: true })).status).toBe(201);
      const res = await quoteBox(buyer, paused, threeShopSelection(paused));
      expect(res.status).toBe(422);
      expect(res.body.error).toMatchObject({ code: 'CAMPAIGN_UNAVAILABLE', details: [{ status: 'PAUSED' }] });
      // The quote taken before the pause cannot be reserved either.
      expect(errorOf(await buyer.post(`/v1/campaigns/${paused.campaignId}/orders`, orderBodyFor(paused, quote.body.data), { idempotencyKey: true }))).toEqual({
        status: 422,
        code: 'CAMPAIGN_UNAVAILABLE',
      });
    });

    it('re-checks stock and a merchant withdrawal at quote time', async () => {
      const ww = await economicsWorld(t, { merchants: 3 });
      const buyer = await newCustomer(t);
      // Physical stock of merchant 2's item is gone (sold in store).
      const scarce = productsOf(ww, 2)[0];
      await t.db.exec(`UPDATE inventory_balances SET on_hand = reserved WHERE branch_id = $1 AND variant_id = $2`, [scarce.branchId, scarce.variantId]);
      const short = await quoteBox(buyer, ww, threeShopSelection(ww));
      expect(short.status).toBe(409);
      expect(short.body.error).toMatchObject({ code: 'STOCK_CHANGED', details: [{ campaignProductId: scarce.campaignProductId, available: 0 }] });

      // Merchant 1 withdraws: its products leave the box; the campaign stays published with two shops.
      const m = ww.merchants[1];
      const withdrawn = await m.client.post(`${participationsBase(m.businessId)}/${await participationId(t, ww.campaignId, m.businessId)}/withdraw`, { reason: 'Harvest shortfall (synthetic)' }, { idempotencyKey: true });
      expect(withdrawn.status).toBe(201);
      const gone = await quoteBox(buyer, ww, [
        { product: productsOf(ww, 0)[0], quantity: 2 },
        { product: productsOf(ww, 1)[0], quantity: 2 },
      ]);
      expect(gone.status).toBe(422);
      // The withdrawn product no longer counts as a shop either.
      expect(gone.body.error.details).toEqual([
        { field: 'items', code: 'NOT_IN_CAMPAIGN', campaignProductId: productsOf(ww, 1)[0].campaignProductId },
        { field: 'items', code: 'DISTINCT_BUSINESSES', selected: 1, minimum: 2, maximum: 3 },
      ]);
      const ok = await quoteBox(buyer, ww, [
        { product: productsOf(ww, 0)[0], quantity: 2 },
        { product: productsOf(ww, 2)[1], quantity: 2 },
      ]);
      expect(ok.status).toBe(200);
    });

    it('re-checks box capacity: a sold-out campaign cannot be quoted', async () => {
      const one = await economicsWorld(t, {
        merchants: 3,
        campaign: { rules: { itemCount: 4, minimumDistinctBusinesses: 2, maximumDistinctBusinesses: 3, maximumPerSku: 2, maxBoxes: 1, allowOtherPromotions: false } },
      });
      const first = await newCustomer(t);
      const second = await newCustomer(t);
      const q1 = await quoteBox(first, one, threeShopSelection(one));
      const q2 = await quoteBox(second, one, threeShopSelection(one));
      expect([q1.status, q2.status]).toEqual([200, 200]);
      expect((await first.post(`/v1/campaigns/${one.campaignId}/orders`, orderBodyFor(one, q1.body.data), { idempotencyKey: true })).status).toBe(201);
      expect(errorOf(await quoteBox(second, one, threeShopSelection(one)))).toEqual({ status: 409, code: 'CAMPAIGN_SOLD_OUT' });
      expect(errorOf(await second.post(`/v1/campaigns/${one.campaignId}/orders`, orderBodyFor(one, q2.body.data), { idempotencyKey: true }))).toEqual({
        status: 409,
        code: 'CAMPAIGN_SOLD_OUT',
      });
    });

    it('acceptedQuoteId: a re-quote reports what changed since the accepted quote', async () => {
      const buyer = await newCustomer(t);
      const first = await quoteBox(buyer, w, threeShopSelection(w));
      const same = await quoteBox(buyer, w, threeShopSelection(w), { acceptedQuoteId: first.body.data.quoteId });
      expect(same.body.data.issues).toEqual([]);
      const other = await quoteBox(
        buyer,
        w,
        [
          { product: productsOf(w, 0)[0], quantity: 2 },
          { product: productsOf(w, 1)[0], quantity: 2 },
        ],
        { acceptedQuoteId: first.body.data.quoteId },
      );
      expect(other.status).toBe(200);
      expect(other.body.data.issues).toEqual(['SELECTION_CHANGED: this selection differs from the accepted quote']);
      expect(errorOf(await quoteBox(buyer, w, threeShopSelection(w), { acceptedQuoteId: '0b1c2d3e-0000-4000-8000-00000000eeee' }))).toEqual({ status: 404, code: 'NOT_FOUND' });
    });

    it('counts the plan delivery charge in the customer total and in revenue', async () => {
      const dw = await economicsWorld(t, {
        merchants: 3,
        campaign: {
          fulfillmentPlan: {
            mode: 'HUB_DELIVERY',
            operatorName: 'Liwa hub delivery (simulated)',
            customerInstructions: 'Delivered from the festival hub',
            coverage: ['Liwa'],
            deliveryMinor: 1500,
            isSimulated: true,
          },
        },
      });
      const buyer = await newCustomer(t);
      const res = await quoteBox(buyer, dw, threeShopSelection(dw), { contactPhone: '+971501112233' });
      expect(res.status).toBe(200);
      expect(res.body.data.money).toMatchObject({ deliveryMinor: 1500, totalMinor: 21500 });
      const row = await quoteRow(t, res.body.data.quoteId);
      expect([Number(row.delivery_minor), Number(row.total_minor)]).toEqual([1500, 21500]);
      expect(JSON.stringify(row.snapshot)).not.toContain('+971501112233');
    });
  });

  // ============================================================================================== worst basket and funding at runtime
  describe('highest-cost baskets and sponsor funding', () => {
    it('the most expensive allowed basket gets exactly its sponsor subsidy; a typical basket needs none', async () => {
      const w = await economicsWorld(t, { terms: EXPENSIVE_SKU, fundingMinor: 150_000 });
      const buyer = await newCustomer(t);
      const worst = await quoteBox(buyer, w, worstBasket(w));
      expect(worst.status).toBe(200);
      expect(worst.body.data.money.totalMinor).toBe(20000);
      const snap = BoxQuoteSnapshotSchema.parse((await quoteRow(t, worst.body.data.quoteId)).snapshot);
      expect(snap.payoutTotalMinor).toBe(21000);
      // 21000 payouts + 2000 costs - 20000 paid = 3000 from the sponsor commitment.
      expect(snap.funding).toEqual({ subsidyMinor: 3000, commitments: [{ campaignFundingId: w.fundingIds[0], amountMinor: 3000 }] });

      const typical = await quoteBox(buyer, w, threeShopSelection(w));
      expect(BoxQuoteSnapshotSchema.parse((await quoteRow(t, typical.body.data.quoteId)).snapshot).funding).toEqual({ subsidyMinor: 0, commitments: [] });

      // BE-031 reserves exactly the quoted subsidy.
      const prepared = await buyer.post(`/v1/campaigns/${w.campaignId}/orders`, orderBodyFor(w, worst.body.data), { idempotencyKey: true });
      expect(prepared.status).toBe(201);
      const held = await t.db.one(`SELECT campaign_funding_id, amount_minor FROM box_reservation_funding WHERE checkout_id = $1`, [prepared.body.data.checkout.id]);
      expect({ id: held.campaign_funding_id, amount: Number(held.amount_minor) }).toEqual({ id: w.fundingIds[0], amount: 3000 });
    });

    it('funding withdrawal: a quote that no longer fits the remaining sponsor money is refused at quote and at reservation', async () => {
      const w = await economicsWorld(t, { terms: EXPENSIVE_SKU, fundingMinor: 150_000 });
      // There is no API to withdraw a sponsor commitment: simulate the sponsor cutting it to 4000 fils (one worst box).
      await t.db.exec(`UPDATE campaign_funding SET committed_minor = 4000 WHERE id = $1`, [w.fundingIds[0]]);
      const first = await newCustomer(t);
      const second = await newCustomer(t);
      const q1 = await quoteBox(first, w, worstBasket(w));
      const q2 = await quoteBox(second, w, worstBasket(w));
      expect([q1.status, q2.status]).toEqual([200, 200]);

      expect((await first.post(`/v1/campaigns/${w.campaignId}/orders`, orderBodyFor(w, q1.body.data), { idempotencyKey: true })).status).toBe(201);
      // 1000 fils left: the second quote is stale and its reservation fails as a whole.
      const before = await boxCounters(t, w);
      expect(errorOf(await second.post(`/v1/campaigns/${w.campaignId}/orders`, orderBodyFor(w, q2.body.data), { idempotencyKey: true }))).toEqual({
        status: 409,
        code: 'FUNDING_EXHAUSTED',
      });
      expect(await boxCounters(t, w)).toMatchObject({ reservedBoxes: before.reservedBoxes, reservedUnits: before.reservedUnits, fundingReserved: 3000 });
      // A fresh quote of the same basket is refused; a basket that needs no subsidy is still offered.
      const requote = await quoteBox(second, w, worstBasket(w));
      expect(requote.status).toBe(409);
      expect(requote.body.error.code).toBe('FUNDING_EXHAUSTED');
      // The customer is not shown sponsor amounts.
      expect(requote.body.error.details).toBeUndefined();
      expect((await quoteBox(second, w, threeShopSelection(w))).status).toBe(200);
    });

    it('seam: quote → prepareBoxOrder → payment keeps buyer allocations and contractual payouts separate and exact', async () => {
      const w = await economicsWorld(t, { terms: EXPENSIVE_SKU, fundingMinor: 150_000, campaign: { priceMinor: 20001 } });
      const buyer = await newCustomer(t);
      const quoted = await quoteBox(buyer, w, worstBasket(w));
      expect(quoted.status).toBe(200);
      const snap = BoxQuoteSnapshotSchema.parse((await quoteRow(t, quoted.body.data.quoteId)).snapshot);
      // 21000 + 2000 - 20001 = 2999 from the sponsor.
      expect(snap.funding.subsidyMinor).toBe(2999);

      const prepared = await buyer.post(`/v1/campaigns/${w.campaignId}/orders`, orderBodyFor(w, quoted.body.data), { idempotencyKey: true });
      expect(prepared.status).toBe(201);
      expect(prepared.body.data.quoteId).toBe(quoted.body.data.quoteId);
      expect(prepared.body.data.checkout.money).toMatchObject({ totalMinor: 20001 });
      const { group } = await payBox(t, buyer, prepared.body.data.checkout);
      expect(group).not.toBeNull();
      expect({ merchandise: Number(group!.merchandise_minor), subsidy: Number(group!.subsidy_minor), quote: group!.quote_id }).toEqual({
        merchandise: 20001,
        subsidy: 2999,
        quote: quoted.body.data.quoteId,
      });

      const children = await t.db.query(`SELECT id, business_id, total_minor FROM orders WHERE order_group_id = $1 ORDER BY business_id`, [group!.id]);
      expect(children).toHaveLength(3);
      expect(children.reduce((s, c) => s + Number(c.total_minor), 0)).toBe(20001);
      for (const child of children) {
        const quotedLines = snap.lines.filter((l) => l.businessId === child.business_id);
        expect(Number(child.total_minor)).toBe(quotedLines.reduce((s, l) => s + l.paidAllocationMinor, 0));
        const lines = await t.db.query(`SELECT variant_id, quantity, merchant_payout_minor, paid_minor FROM order_lines WHERE order_id = $1`, [child.id]);
        for (const l of lines) {
          const q = quotedLines.find((x) => x.variantId === l.variant_id)!;
          expect(Number(l.merchant_payout_minor)).toBe(q.payoutPerUnitMinor * l.quantity);
          expect(Number(l.paid_minor)).toBe(q.paidAllocationMinor);
        }
      }
      // The merchant with the expensive SKU is owed its full contractual payout, not a share of the box price.
      const expensive = children.find((c) => c.business_id === w.merchants[0].businessId)!;
      const owed = await t.db.one<{ n: number }>(`SELECT COALESCE(sum(merchant_payout_minor), 0)::bigint AS n FROM order_lines WHERE order_id = $1`, [expensive.id]);
      expect(Number(owed.n)).toBe(18000);
      expect(Number(expensive.total_minor)).toBeLessThan(18000);

      // A second reservation of the same quote is refused.
      expect(errorOf(await buyer.post(`/v1/campaigns/${w.campaignId}/orders`, orderBodyFor(w, quoted.body.data), { idempotencyKey: true }))).toEqual({
        status: 409,
        code: 'QUOTE_ALREADY_USED',
      });
    });
  });
});
