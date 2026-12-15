import { AppConfig } from '../../src/core/config/app-config';
import { buildReconciliationReport } from '../../src/core/ops/reconciliation-report';
import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { SettlementsService } from '../../src/features/settlements/settlements.service';
import { addMember, addRegionMember, createBranch, createRegion, createUser } from '../support/factories/identity';
import { acceptedBoxQuote, BoxWorld, payBox, prepareBox, productsOf, QuoteItem } from '../support/factories/liwa-box';
import { deliverRefundOutcome } from '../support/factories/refunds';
import { eventsOf, newCustomer } from '../support/factories/sale';
import {
  adjustmentsOf,
  allocationOf,
  childLines,
  completeBox,
  merchantSettlementsPath,
  paidSettledBox,
  refundAndSettle,
  regionSettlementsPath,
  releasePath,
  releaseSettlement,
  requestChildRefund,
  settleRefund,
  settlementBoxWorld,
  settlementViewOf,
} from '../support/factories/settlements';
import { contractProblems } from '../support/contract';
import { createTestApp, TestApp } from '../support/harness';

/** Accepted payout per unit: merchant i, variant j (ordered by price). Deliberately unequal. */
const PAYOUTS = [
  [1500, 2300],
  [900, 1100],
  [2750, 3000],
];
const SETTLEMENT_KEYS = ['adjustmentMinor', 'amountMinor', 'businessId', 'businessName', 'id', 'isSimulated', 'orderGroupReference', 'orderId', 'orderReference', 'status'];

/**
 * BE-032 settlement statements and payout simulation against real PostgreSQL. Boxes are published, paid, fulfilled
 * and refunded through the real BE-029 / BE-031 / BE-020 APIs (factories/settlements.ts); only the BE-030 quote and
 * economics validation are simulated, as in the box specs. Covers T-040 for payouts (indivisible fils), refunds
 * before and after a simulated release, missing sponsor contributions, duplicate event delivery, scope and labels.
 */
describe('BE-032 settlement statements and payout simulation', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.app.get(RateLimiter).reset());

  async function count(sql: string, params: unknown[] = []) {
    return (await t.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM (${sql}) x`, params)).n;
  }

  /** Display fields of a statement: the business's public name and the child order / box references. */
  async function displayOf(orderId: string) {
    const r = await t.db.one<{ name_en: string; name_ar: string | null; reference: string; group_reference: string }>(
      `SELECT b.name_en, b.name_ar, o.reference, g.reference AS group_reference
         FROM orders o JOIN businesses b ON b.id = o.business_id JOIN order_groups g ON g.id = o.order_group_id WHERE o.id = $1`,
      [orderId],
    );
    return {
      businessName: r.name_ar ? { en: r.name_en, ar: r.name_ar } : { en: r.name_en },
      orderReference: r.reference,
      orderGroupReference: r.group_reference,
    };
  }

  /** Merchant 0 x2 of its cheapest product, merchants 1 and 2 x1: merchant 0's child has one line of two units. */
  function twoUnitSelection(b: BoxWorld): QuoteItem[] {
    return [
      { product: productsOf(b, 0)[0], quantity: 2 },
      { product: productsOf(b, 1)[0], quantity: 1 },
      { product: productsOf(b, 2)[0], quantity: 1 },
    ];
  }

  // ============================================================================================== statements
  describe('statements from paid boxes', () => {
    let b: BoxWorld;
    beforeAll(async () => {
      b = await settlementBoxWorld(t, { payouts: PAYOUTS });
    });

    it('records one statement per merchant child equal to its accepted per-item payouts, never an equal split', async () => {
      const box = await paidSettledBox(t, b, await newCustomer(t));
      const rows = await t.db.query(`SELECT * FROM settlement_allocations WHERE order_group_id = $1 ORDER BY business_id`, [box.groupId]);
      expect(rows).toHaveLength(3);
      const expected = new Map([
        [b.merchants[0].businessId, 1500 + 2300],
        [b.merchants[1].businessId, 900],
        [b.merchants[2].businessId, 2750],
      ]);
      for (const r of rows) {
        expect(Number(r.amount_minor)).toBe(expected.get(r.business_id));
        expect(r).toMatchObject({
          order_id: box.childOf(r.business_id).id,
          region_id: b.regionId,
          campaign_version_id: b.versionId,
          status: 'PENDING',
          is_simulated: true,
          released_at: null,
          released_minor: null,
        });
        expect(Number(r.fee_minor)).toBe(0);
        // The payable is the agreed payout, not the buyer allocation of the box price.
        expect(Number(r.amount_minor)).not.toBe(Number(box.childOf(r.business_id).total_minor));
      }
      expect(new Set(rows.map((r) => Number(r.amount_minor))).size).toBe(3);
      const payoutTotal = box.quoteLines.reduce((s, l) => s + l.payoutPerUnitMinor * l.quantity, 0);
      expect(rows.reduce((s, r) => s + Number(r.amount_minor), 0)).toBe(payoutTotal);

      // Reconciles to the immutable accepted terms and to the raw child order lines.
      const mismatches = await count(
        `SELECT sa.id FROM settlement_allocations sa
          WHERE sa.order_group_id = $1
            AND (sa.amount_minor + sa.fee_minor <> (SELECT sum(cp.payout_per_unit_minor * ol.quantity) FROM order_lines ol
                                                      JOIN checkout_lines cl ON cl.id = ol.checkout_line_id
                                                      JOIN campaign_products cp ON cp.id = cl.campaign_product_id
                                                     WHERE ol.order_id = sa.order_id)
              OR sa.amount_minor + sa.fee_minor <> (SELECT sum(merchant_payout_minor) FROM order_lines WHERE order_id = sa.order_id))`,
        [box.groupId],
      );
      expect(mismatches).toBe(0);

      const m0 = rows.find((r) => r.business_id === b.merchants[0].businessId)!;
      const participation = await t.db.one(`SELECT id, terms_hash FROM campaign_participations WHERE campaign_version_id = $1 AND business_id = $2`, [
        b.versionId,
        b.merchants[0].businessId,
      ]);
      expect(m0.terms_snapshot).toMatchObject({
        schema: 'liwa.settlement.terms/1',
        isSimulated: true,
        campaign: { campaignId: b.campaignId, campaignVersionId: b.versionId, version: 1 },
        acceptance: { participationId: participation.id, termsHash: participation.terms_hash },
        orderGroup: { id: box.groupId, merchandiseMinor: 20000, subsidyMinor: 0, sponsorContributions: [], payoutTotalMinor: payoutTotal, fundingShortfallAtPaymentMinor: 0 },
        payoutMinor: 3800,
        feeMinor: 0,
        refundPolicy: 'liwa.settlement.refund-policy/1',
        reconciliation: { issues: [] },
      });
      const snapshotLines = m0.terms_snapshot.lines.map((l: { payoutPerUnitMinor: number; payoutMinor: number }) => [l.payoutPerUnitMinor, l.payoutMinor]);
      expect(snapshotLines.sort((x: number[], y: number[]) => x[0] - y[0])).toEqual([
        [1500, 1500],
        [2300, 2300],
      ]);

      // The merchant view is exactly the contract Settlement, labelled simulated, private.
      const m = b.merchants[0];
      const res = await m.client.get(merchantSettlementsPath(m.businessId));
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const view = res.body.data.find((s: { orderId: string }) => s.orderId === box.childOf(m.businessId).id);
      expect(Object.keys(view).sort()).toEqual(SETTLEMENT_KEYS);
      expect(view).toEqual({
        id: m0.id,
        businessId: m.businessId,
        orderId: m0.order_id,
        amountMinor: 3800,
        adjustmentMinor: 0,
        status: 'PENDING',
        isSimulated: true,
        ...(await displayOf(m0.order_id)),
      });
      expect(contractProblems('Settlement', view)).toEqual([]);
      expect(res.body.page).toEqual({ nextCursor: null });

      // Fulfillment evidence (hub completion) makes the payables eligible.
      await completeBox(t, b, box);
      expect((await settlementViewOf(m.client, m.businessId, m0.order_id))!.status).toBe('ELIGIBLE');
      expect((await allocationOf(t, m0.order_id))!.status).toBe('ELIGIBLE');
    });

    it('duplicate box.order_group.paid delivery (redelivery, lost inbox row, direct replay) creates nothing new', async () => {
      const box = await paidSettledBox(t, b, await newCustomer(t));
      const before = await t.db.query(`SELECT id, amount_minor FROM settlement_allocations WHERE order_group_id = $1 ORDER BY id`, [box.groupId]);
      expect(before).toHaveLength(3);
      expect(await t.app.get(SettlementsService).recordBoxStatements(box.groupId)).toBe(0);
      const [event] = await eventsOf(t, 'box.order_group.paid', box.groupId);
      await t.db.exec(`DELETE FROM consumer_inbox WHERE consumer_name = 'settlements.box-statements' AND event_id = $1`, [event.id]);
      await t.db.exec(`UPDATE outbox_events SET status = 'PENDING', available_at = now() WHERE id = $1`, [event.id]);
      await t.drainOutbox();
      expect(await t.db.one(`SELECT status FROM outbox_events WHERE id = $1`, [event.id])).toEqual({ status: 'PUBLISHED' });
      const after = await t.db.query(`SELECT id, amount_minor FROM settlement_allocations WHERE order_group_id = $1 ORDER BY id`, [box.groupId]);
      expect(after).toEqual(before);
    });

    it('ordinary single-merchant sales get no settlement (the merchant is paid directly)', async () => {
      expect(await count(`SELECT 1 FROM settlement_allocations sa JOIN orders o ON o.id = sa.order_id WHERE o.channel <> 'BOX'`)).toBe(0);
    });
  });

  // ============================================================================================== scope
  describe('who can read statements', () => {
    let b: BoxWorld;
    beforeAll(async () => {
      b = await settlementBoxWorld(t, { payouts: PAYOUTS });
      for (let i = 0; i < 3; i++) await paidSettledBox(t, b, await newCustomer(t));
    });

    it('a merchant reads only its own statements; managers need finance.read; others get 404; anonymous 401', async () => {
      const [m0, m1] = b.merchants;
      const own = await m0.client.get(`${merchantSettlementsPath(m0.businessId)}?limit=100`);
      expect(own.status).toBe(200);
      expect(own.body.data).toHaveLength(3);
      expect(own.body.data.every((s: { businessId: string; isSimulated: boolean }) => s.businessId === m0.businessId && s.isSimulated === true)).toBe(true);

      // Another merchant of the same box cannot read merchant 0's statements.
      expect((await m1.client.get(merchantSettlementsPath(m0.businessId))).status).toBe(404);
      const manager = await createUser(t.db);
      await addMember(t.db, { businessId: m0.businessId, userId: manager.id, role: 'MANAGER', allBranches: true });
      const managerClient = await t.client().actAs(manager.id);
      const denied = await managerClient.get(merchantSettlementsPath(m0.businessId));
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('PERMISSION_DENIED');
      await t.db.exec(`UPDATE business_memberships SET permissions = ARRAY['finance.read'] WHERE business_id = $1 AND user_id = $2`, [m0.businessId, manager.id]);
      expect((await managerClient.get(merchantSettlementsPath(m0.businessId))).body.data).toHaveLength(3);

      expect((await b.admin.get(merchantSettlementsPath(m0.businessId))).status).toBe(404);
      expect((await t.client().get(merchantSettlementsPath(m0.businessId))).status).toBe(401);
      expect((await m0.client.get(merchantSettlementsPath('not-a-uuid'))).status).toBe(404);
    });

    it('a branch-limited manager reads only the statements of the branches it covers', async () => {
      const m0 = b.merchants[0];
      const other = await createBranch(t.db, { businessId: m0.businessId, regionId: b.regionId, name: 'Second branch (synthetic)' });
      const listAs = async (branchIds: string[]) => {
        const u = await createUser(t.db);
        await addMember(t.db, { businessId: m0.businessId, userId: u.id, role: 'MANAGER', permissions: ['finance.read'], branchIds });
        return (await t.client().actAs(u.id)).get(`${merchantSettlementsPath(m0.businessId)}?limit=100`);
      };
      const elsewhere = await listAs([other.id]);
      expect(elsewhere.status).toBe(200);
      expect(elsewhere.body.data).toHaveLength(0);
      expect((await listAs([m0.branchId])).body.data).toHaveLength(3);
      expect((await listAs([m0.branchId, other.id])).body.data).toHaveLength(3);
    });

    it('pages with an opaque cursor and validates the query', async () => {
      const m = b.merchants[2];
      const first = await m.client.get(`${merchantSettlementsPath(m.businessId)}?limit=2`);
      expect(first.status).toBe(200);
      expect(first.body.data).toHaveLength(2);
      expect(typeof first.body.page.nextCursor).toBe('string');
      const second = await m.client.get(`${merchantSettlementsPath(m.businessId)}?limit=2&cursor=${encodeURIComponent(first.body.page.nextCursor)}`);
      expect(second.body.data).toHaveLength(1);
      expect(second.body.page.nextCursor).toBeNull();
      const ids = [...first.body.data, ...second.body.data].map((s: { id: string }) => s.id);
      expect(new Set(ids).size).toBe(3);
      for (const q of ['limit=0', 'limit=101', 'cursor=garbage', `cursor=${'x'.repeat(201)}`, 'unknown=1']) {
        expect((await m.client.get(`${merchantSettlementsPath(m.businessId)}?${q}`)).status).toBe(400);
      }
    });

    it('a region lists only its own obligations with region.campaigns.finance; other regions and roles are refused', async () => {
      const all = await b.admin.get(`${regionSettlementsPath(b.regionId)}?limit=100`);
      expect(all.status).toBe(200);
      expect(all.headers['cache-control']).toBe('no-store');
      expect(all.body.data).toHaveLength(9);
      const regionIds = await t.db.query(`SELECT DISTINCT region_id FROM settlement_allocations WHERE id = ANY($1::uuid[])`, [all.body.data.map((s: { id: string }) => s.id)]);
      expect(regionIds).toEqual([{ region_id: b.regionId }]);

      // Without the finance permission: 403. Not a member of the region: 404. Merchants: 404. Anonymous: 401.
      const plain = await createUser(t.db);
      await addRegionMember(t.db, { regionId: b.regionId, userId: plain.id, role: 'COMMUNITY_ADMIN' });
      expect((await (await t.client().actAs(plain.id)).get(regionSettlementsPath(b.regionId))).status).toBe(403);
      const otherRegion = await createRegion(t.db);
      const foreign = await createUser(t.db);
      await addRegionMember(t.db, { regionId: otherRegion.id, userId: foreign.id, role: 'COMMUNITY_ADMIN', permissions: ['region.campaigns.finance'] });
      const foreignClient = await t.client().actAs(foreign.id);
      expect((await foreignClient.get(regionSettlementsPath(b.regionId))).status).toBe(404);
      expect((await foreignClient.get(regionSettlementsPath(otherRegion.id))).body.data).toEqual([]);
      expect((await b.merchants[0].client.get(regionSettlementsPath(b.regionId))).status).toBe(404);
      expect((await t.client().get(regionSettlementsPath(b.regionId))).status).toBe(401);
    });
  });

  // ============================================================================================== release
  describe('simulated release', () => {
    let b: BoxWorld;
    beforeAll(async () => {
      b = await settlementBoxWorld(t, { payouts: PAYOUTS });
    });

    it('releases only an ELIGIBLE payable, once, as a labelled simulation that moves no money', async () => {
      const box = await paidSettledBox(t, b, await newCustomer(t));
      const m1 = b.merchants[1];
      const sa = (await allocationOf(t, box.childOf(m1.businessId).id))!;

      const early = await releaseSettlement(b.admin, b.regionId, sa.id);
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('SETTLEMENT_NOT_ELIGIBLE');
      expect(early.body.error.details).toEqual([{ status: 'PENDING', code: 'FULFILLMENT_NOT_COMPLETED' }]);

      await completeBox(t, b, box);
      const money = async () => ({
        transfers: await count(`SELECT 1 FROM demo_wallet_transfers`),
        attempts: await count(`SELECT 1 FROM payment_attempts`),
        refunds: await count(`SELECT 1 FROM refunds`),
      });
      const before = await money();
      const key = 'settlement-release-key-0001';
      const res = await releaseSettlement(b.admin, b.regionId, sa.id, { idempotencyKey: key });
      expect(res.status).toBe(201);
      expect(res.body.data).toEqual({
        id: sa.id,
        businessId: m1.businessId,
        orderId: sa.order_id,
        amountMinor: 900,
        adjustmentMinor: 0,
        status: 'SIMULATED_PAID',
        isSimulated: true,
        ...(await displayOf(sa.order_id)),
      });
      const replay = await releaseSettlement(b.admin, b.regionId, sa.id, { idempotencyKey: key });
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body).toEqual(res.body);
      const again = await releaseSettlement(b.admin, b.regionId, sa.id);
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('SETTLEMENT_ALREADY_RELEASED');

      const row = (await allocationOf(t, sa.order_id))!;
      expect(row).toMatchObject({ status: 'SIMULATED_PAID', released_by: b.adminId, is_simulated: true });
      expect(Number(row.released_minor)).toBe(900);
      expect(await money()).toEqual(before);
      const audit = await t.db.query(`SELECT actor_user_id, detail FROM audit_events WHERE action = 'settlement.simulated_release' AND resource_id = $1`, [sa.id]);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ actor_user_id: b.adminId, detail: { releasedMinor: 900, isSimulated: true, transfer: 'NONE' } });
      const events = await eventsOf(t, 'settlement.simulated_release', sa.id);
      expect(events).toHaveLength(1);
      expect(events[0].payload).toMatchObject({ settlementId: sa.id, releasedMinor: 900, isSimulated: true });
      // The other children of the box are untouched.
      const siblings = await t.db.query(`SELECT status FROM settlement_allocations WHERE order_group_id = $1 AND id <> $2`, [box.groupId, sa.id]);
      expect(siblings.map((s) => s.status)).toEqual(['ELIGIBLE', 'ELIGIBLE']);
      const regionView = await b.admin.get(`${regionSettlementsPath(b.regionId)}?limit=100`);
      expect(regionView.body.data.find((s: { id: string }) => s.id === sa.id).status).toBe('SIMULATED_PAID');
    });

    it('is refused without the finance permission, outside the region, without CSRF or an idempotency key, and to affiliated admins', async () => {
      const box = await paidSettledBox(t, b, await newCustomer(t));
      await completeBox(t, b, box);
      const [m0, m1] = b.merchants;
      const sa0 = (await allocationOf(t, box.childOf(m0.businessId).id))!;
      const sa1 = (await allocationOf(t, box.childOf(m1.businessId).id))!;

      const plain = await createUser(t.db);
      await addRegionMember(t.db, { regionId: b.regionId, userId: plain.id, role: 'COMMUNITY_ADMIN' });
      expect((await releaseSettlement(await t.client().actAs(plain.id), b.regionId, sa0.id)).status).toBe(403);

      const otherRegion = await createRegion(t.db);
      const foreign = await createUser(t.db);
      await addRegionMember(t.db, { regionId: otherRegion.id, userId: foreign.id, role: 'COMMUNITY_ADMIN', permissions: ['region.campaigns.finance'] });
      const foreignClient = await t.client().actAs(foreign.id);
      expect((await releaseSettlement(foreignClient, otherRegion.id, sa0.id)).status).toBe(404);
      expect((await releaseSettlement(foreignClient, b.regionId, sa0.id)).status).toBe(404);
      expect((await releaseSettlement(m0.client, b.regionId, sa0.id)).status).toBe(404);
      expect((await releaseSettlement(b.admin, b.regionId, 'not-a-uuid')).status).toBe(404);
      expect((await releaseSettlement(t.client(), b.regionId, sa0.id)).status).toBe(401);

      const noCsrf = await b.admin.post(releasePath(b.regionId, sa0.id), undefined, { idempotencyKey: true, noCsrf: true });
      expect(noCsrf.status).toBe(403);
      expect(noCsrf.body.error.code).toBe('CSRF_INVALID');
      const noKey = await b.admin.post(releasePath(b.regionId, sa0.id));
      expect(noKey.status).toBe(400);
      expect(noKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

      // An administrator who works for merchant 0 cannot release merchant 0's payout (03 §5), but may release others.
      const affiliated = await createUser(t.db);
      await addRegionMember(t.db, { regionId: b.regionId, userId: affiliated.id, role: 'COMMUNITY_ADMIN', permissions: ['region.campaigns.finance'] });
      await addMember(t.db, { businessId: m0.businessId, userId: affiliated.id, role: 'STAFF' });
      const affiliatedClient = await t.client().actAs(affiliated.id);
      const conflict = await releaseSettlement(affiliatedClient, b.regionId, sa0.id);
      expect(conflict.status).toBe(403);
      expect(conflict.body.error.code).toBe('CONFLICT_OF_INTEREST');
      expect((await releaseSettlement(affiliatedClient, b.regionId, sa1.id)).status).toBe(201);
      expect((await allocationOf(t, sa0.order_id))!.released_at).toBeNull();
    });

    it('is disabled outside demo environments (production-like or demo features off); reads still work', async () => {
      const box = await paidSettledBox(t, b, await newCustomer(t));
      await completeBox(t, b, box);
      const sa = (await allocationOf(t, box.childOf(b.merchants[2].businessId).id))!;
      const prod = jest.spyOn(AppConfig.prototype, 'isProductionLike', 'get').mockReturnValue(true);
      try {
        const res = await releaseSettlement(b.admin, b.regionId, sa.id);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FEATURE_DISABLED');
        expect((await b.admin.get(regionSettlementsPath(b.regionId))).status).toBe(200);
      } finally {
        prod.mockRestore();
      }
      const demoOff = jest.spyOn(AppConfig.prototype, 'demoEnabled', 'get').mockReturnValue(false);
      try {
        expect((await releaseSettlement(b.admin, b.regionId, sa.id)).body.error.code).toBe('FEATURE_DISABLED');
      } finally {
        demoOff.mockRestore();
      }
      expect((await allocationOf(t, sa.order_id))!.released_at).toBeNull();
      expect((await releaseSettlement(b.admin, b.regionId, sa.id)).status).toBe(201);
    });
  });

  // ============================================================================================== refunds
  describe('refund adjustments reconcile to the agreed payouts', () => {
    let b: BoxWorld;
    /** An odd box price (AED 200.01): buyer allocations are not whole multiples of the units. */
    let odd: BoxWorld;
    beforeAll(async () => {
      b = await settlementBoxWorld(t, { payouts: PAYOUTS });
      odd = await settlementBoxWorld(t, { payouts: PAYOUTS, campaign: { priceMinor: 20001 } });
    });

    it('partial refund before the release: an open refund holds it, returned units reverse the agreed payout, the net is released', async () => {
      const box = await paidSettledBox(t, odd, await newCustomer(t), twoUnitSelection(odd));
      await completeBox(t, odd, box);
      const m0 = odd.merchants[0];
      const child = box.childOf(m0.businessId);
      const [line] = await childLines(t, child.id);
      expect(line.quantity).toBe(2);
      const sa = (await allocationOf(t, child.id))!;
      expect(Number(sa.amount_minor)).toBe(3000);

      // One of two units comes back; the buyer gets the per-unit share of the allocation (not the payout). A pro-rata
      // reversal of that share would be one fil short of the agreed unit payout.
      const buyerShare = Math.floor(line.paid_minor / 2);
      expect(Math.floor((3000 * buyerShare) / line.paid_minor)).toBeLessThan(1500);
      const requested = await requestChildRefund(odd, 0, child.id, [{ orderLineId: line.id, quantity: 1, amountMinor: buyerShare }]);
      expect(requested.status).toBe(202);
      expect((await settlementViewOf(m0.client, m0.businessId, child.id))!.status).toBe('HELD');
      const held = await releaseSettlement(odd.admin, odd.regionId, sa.id);
      expect(held.status).toBe(409);
      expect(held.body.error.code).toBe('SETTLEMENT_HELD');
      expect(held.body.error.details).toEqual([{ code: 'REFUND_OPEN' }]);

      await settleRefund(t, requested.body.data.id);
      const adjustments = await adjustmentsOf(t, child.id);
      expect(adjustments).toHaveLength(1);
      expect(adjustments[0]).toMatchObject({ refund_id: requested.body.data.id, delta_minor: -1500 });
      expect(adjustments[0].source_key).toMatch(/^refund-line:[0-9a-f-]{36}$/);
      expect(adjustments[0].reason).toMatch(/1 unit/);
      expect(await settlementViewOf(m0.client, m0.businessId, child.id)).toMatchObject({ amountMinor: 3000, adjustmentMinor: -1500, status: 'ELIGIBLE' });
      // The original payable is never rewritten.
      expect(Number((await allocationOf(t, child.id))!.amount_minor)).toBe(3000);

      const released = await releaseSettlement(odd.admin, odd.regionId, sa.id);
      expect(released.status).toBe(201);
      expect(released.body.data).toMatchObject({ amountMinor: 3000, adjustmentMinor: -1500, status: 'SIMULATED_PAID' });
      expect(Number((await allocationOf(t, child.id))!.released_minor)).toBe(1500);
    });

    it('a refund that succeeded but is not posted yet (outbox lag) is reversed before the release, never released', async () => {
      const box = await paidSettledBox(t, odd, await newCustomer(t), twoUnitSelection(odd));
      await completeBox(t, odd, box);
      const child = box.childOf(odd.merchants[0].businessId);
      const [line] = await childLines(t, child.id);
      const sa = (await allocationOf(t, child.id))!;
      const requested = await requestChildRefund(odd, 0, child.id, [{ orderLineId: line.id, quantity: 1, amountMinor: Math.floor(line.paid_minor / 2) }]);
      expect(requested.status).toBe(202);
      // The provider confirms the refund, but the refund.succeeded consumer has not run: no adjustment is posted yet.
      expect((await deliverRefundOutcome(t, requested.body.data.id, 'SUCCEEDED')).status).toBe(200);
      expect(await adjustmentsOf(t, child.id)).toHaveLength(0);

      const released = await releaseSettlement(odd.admin, odd.regionId, sa.id);
      expect(released.status).toBe(201);
      expect(released.body.data).toMatchObject({ amountMinor: 3000, adjustmentMinor: -1500, status: 'SIMULATED_PAID' });
      expect(Number((await allocationOf(t, child.id))!.released_minor)).toBe(1500);

      // The late consumer finds the reversal already posted and adds nothing.
      await t.drainOutbox();
      const adjustments = await adjustmentsOf(t, child.id);
      expect(adjustments).toHaveLength(1);
      expect(adjustments[0]).toMatchObject({ refund_id: requested.body.data.id, delta_minor: -1500 });
      expect(adjustments[0].reason).not.toMatch(/after the simulated release/);
    });

    it('partial refund after the release: the adjustment is appended, the release stays; a full refund reverses it', async () => {
      const box = await paidSettledBox(t, b, await newCustomer(t));
      await completeBox(t, b, box);
      const m1 = b.merchants[1];
      const child = box.childOf(m1.businessId);
      const [line] = await childLines(t, child.id);
      const sa = (await allocationOf(t, child.id))!;
      expect((await releaseSettlement(b.admin, b.regionId, sa.id)).status).toBe(201);

      // A money-only compensation after the payout: the same share of the agreed payout, rounded down.
      const compensation = 1000;
      await refundAndSettle(t, b, 1, child.id, [{ orderLineId: line.id, amountMinor: compensation }]);
      const first = Math.floor((900 * compensation) / line.paid_minor);
      let adjustments = await adjustmentsOf(t, child.id);
      expect(adjustments.map((a) => Number(a.delta_minor))).toEqual([-first]);
      expect(adjustments[0].reason).toMatch(/after the simulated release/);
      const row = (await allocationOf(t, child.id))!;
      expect(row).toMatchObject({ status: 'SIMULATED_PAID' });
      expect(Number(row.released_minor)).toBe(900);
      expect(await settlementViewOf(m1.client, m1.businessId, child.id)).toMatchObject({ amountMinor: 900, adjustmentMinor: -first, status: 'SIMULATED_PAID' });

      // The rest of the line: the payout is reversed to the fil; the simulated payout is now fully reversed.
      await refundAndSettle(t, b, 1, child.id, [{ orderLineId: line.id, amountMinor: line.paid_minor - compensation }]);
      adjustments = await adjustmentsOf(t, child.id);
      expect(adjustments.map((a) => Number(a.delta_minor))).toEqual([-first, -(900 - first)]);
      expect(await settlementViewOf(m1.client, m1.businessId, child.id)).toMatchObject({ amountMinor: 900, adjustmentMinor: -900, status: 'REVERSED' });
      const after = (await allocationOf(t, child.id))!;
      expect(after.status).toBe('REVERSED');
      expect(Number(after.released_minor)).toBe(900);
      expect((await releaseSettlement(b.admin, b.regionId, sa.id)).body.error.code).toBe('SETTLEMENT_NOT_ELIGIBLE');
    });

    it('T-040: compensations in indivisible fils reverse exactly the line payout, with no rounding drift', async () => {
      const box = await paidSettledBox(t, odd, await newCustomer(t), twoUnitSelection(odd));
      const m0 = odd.merchants[0];
      const child = box.childOf(m0.businessId);
      const [line] = await childLines(t, child.id);
      expect(line.paid_minor % 3).not.toBe(0);
      const third = Math.floor((line.paid_minor - 1) / 3);
      const pieces = [1, third, third, line.paid_minor - 1 - 2 * third];
      expect(pieces.reduce((s, x) => s + x, 0)).toBe(line.paid_minor);
      for (const amountMinor of pieces) await refundAndSettle(t, odd, 0, child.id, [{ orderLineId: line.id, amountMinor }]);

      const deltas = (await adjustmentsOf(t, child.id)).map((a) => -Number(a.delta_minor));
      // 1 fil reverses nothing (floor), the thirds reverse their floor share, the completing refund the remainder.
      const share = Math.floor((3000 * third) / line.paid_minor);
      expect(deltas).toEqual([share, share, 3000 - 2 * share]);
      expect(deltas.reduce((s, x) => s + x, 0)).toBe(3000);
      const refunded = await t.db.one<{ n: number }>(`SELECT sum(amount_minor)::bigint AS n FROM refunds WHERE order_id = $1 AND status = 'SUCCEEDED'`, [child.id]);
      expect(Number(refunded.n)).toBe(line.paid_minor);
      expect(await settlementViewOf(m0.client, m0.businessId, child.id)).toMatchObject({ amountMinor: 3000, adjustmentMinor: -3000, status: 'REVERSED' });
    });

    it('a cancelled child is held until its refund, then reversed', async () => {
      const box = await paidSettledBox(t, b, await newCustomer(t));
      const m2 = b.merchants[2];
      const child = box.childOf(m2.businessId);
      const current = await m2.client.get(`/v1/orders/${child.id}`);
      const cancelled = await m2.client.post(`/v1/businesses/${m2.businessId}/orders/${child.id}/fulfillment`, { toStatus: 'CANCELLED', reason: 'Item damaged before handover (synthetic)' }, {
        idempotencyKey: true,
        ifMatch: current.body.data.version,
      });
      expect(cancelled.status).toBe(201);
      await t.drainOutbox();
      const sa = (await allocationOf(t, child.id))!;
      expect(sa.status).toBe('HELD');
      const held = await releaseSettlement(b.admin, b.regionId, sa.id);
      expect(held.status).toBe(409);
      expect(held.body.error.details).toEqual([{ code: 'ORDER_CANCELLED' }]);
      const [line] = await childLines(t, child.id);
      await refundAndSettle(t, b, 2, child.id, [{ orderLineId: line.id, quantity: line.quantity, amountMinor: line.paid_minor }]);
      expect(await settlementViewOf(m2.client, m2.businessId, child.id)).toMatchObject({ amountMinor: 2750, adjustmentMinor: -2750, status: 'REVERSED' });
      expect((await allocationOf(t, child.id))!.status).toBe('REVERSED');
    });

    it('duplicate refund.succeeded delivery or a replayed consumer posts nothing twice', async () => {
      const box = await paidSettledBox(t, b, await newCustomer(t));
      const m0 = b.merchants[0];
      const child = box.childOf(m0.businessId);
      const lines = await childLines(t, child.id);
      const refundId = await refundAndSettle(t, b, 0, child.id, [{ orderLineId: lines[1].id, quantity: 1, amountMinor: lines[1].paid_minor }]);
      const before = await adjustmentsOf(t, child.id);
      expect(before.map((a) => Number(a.delta_minor))).toEqual([-2300]);

      expect(await t.app.get(SettlementsService).applyRefunds(child.id)).toBe(0);
      const [event] = await eventsOf(t, 'refund.succeeded', refundId);
      await t.db.exec(`DELETE FROM consumer_inbox WHERE consumer_name = 'settlements.refund-adjustments' AND event_id = $1`, [event.id]);
      await t.db.exec(`UPDATE outbox_events SET status = 'PENDING', available_at = now() WHERE id = $1`, [event.id]);
      await t.drainOutbox();
      expect(await adjustmentsOf(t, child.id)).toEqual(before);
    });

    it('a refund that succeeds before the statement exists (reordered events) is applied once when the statement is recorded', async () => {
      const buyer = await newCustomer(t);
      const q = await acceptedBoxQuote(b, buyer);
      const prepared = await prepareBox(buyer, b, q);
      expect(prepared.status).toBe(201);
      const paid = await payBox(t, buyer, prepared.body.data.checkout);
      const groupId = paid.group!.id as string;
      // Hold back the paid event so the refund is processed first.
      await t.db.exec(`UPDATE outbox_events SET available_at = now() + interval '1 hour' WHERE event_type = 'box.order_group.paid' AND aggregate_id = $1`, [groupId]);
      await t.drainOutbox();
      const m1 = b.merchants[1];
      const child = await t.db.one<{ id: string }>(`SELECT id FROM orders WHERE order_group_id = $1 AND business_id = $2`, [groupId, m1.businessId]);
      const [line] = await childLines(t, child.id);
      const refundId = await refundAndSettle(t, b, 1, child.id, [{ orderLineId: line.id, quantity: 1, amountMinor: line.paid_minor }]);
      expect(await allocationOf(t, child.id)).toBeNull();
      expect(await t.db.one(`SELECT status FROM outbox_events WHERE event_type = 'refund.succeeded' AND aggregate_id = $1`, [refundId])).toEqual({ status: 'PUBLISHED' });

      await t.db.exec(`UPDATE outbox_events SET available_at = now() WHERE event_type = 'box.order_group.paid' AND aggregate_id = $1`, [groupId]);
      await t.drainOutbox();
      expect(await count(`SELECT 1 FROM settlement_allocations WHERE order_group_id = $1`, [groupId])).toBe(3);
      const adjustments = await adjustmentsOf(t, child.id);
      expect(adjustments).toHaveLength(1);
      expect(adjustments[0]).toMatchObject({ refund_id: refundId, delta_minor: -900 });
      expect((await allocationOf(t, child.id))!.status).toBe('REVERSED');
      expect(await t.app.get(SettlementsService).applyRefunds(child.id)).toBe(0);
    });
  });

  // ============================================================================================== funding
  describe('missing sponsor contribution', () => {
    it('payouts above the box price are held without the sponsor contribution and eligible with it; payouts are never reduced', async () => {
      // Box price AED 50 for four items whose agreed payouts total AED 60: AED 10 must come from the sponsor.
      const b = await settlementBoxWorld(t, { campaign: { priceMinor: 5000 } });
      const missing = await paidSettledBox(t, b, await newCustomer(t));
      await completeBox(t, b, missing);
      const rows = await t.db.query(`SELECT * FROM settlement_allocations WHERE order_group_id = $1 ORDER BY business_id`, [missing.groupId]);
      expect(rows.map((r) => Number(r.amount_minor)).reduce((s, x) => s + x, 0)).toBe(6000);
      expect(rows.every((r) => r.status === 'HELD')).toBe(true);
      expect(rows[0].terms_snapshot.orderGroup).toMatchObject({ merchandiseMinor: 5000, subsidyMinor: 0, sponsorContributions: [], payoutTotalMinor: 6000, fundingShortfallAtPaymentMinor: 1000 });
      const held = await releaseSettlement(b.admin, b.regionId, rows[0].id);
      expect(held.status).toBe(409);
      expect(held.body.error).toMatchObject({ code: 'SETTLEMENT_HELD', details: [{ code: 'FUNDING_SHORTFALL' }] });
      const m0 = b.merchants[0];
      expect((await settlementViewOf(m0.client, m0.businessId, missing.childOf(m0.businessId).id))!.status).toBe('HELD');

      const funded = await paidSettledBox(t, b, await newCustomer(t), undefined, { subsidy: [{ campaignFundingId: b.fundingIds[0], amountMinor: 1000 }] });
      await completeBox(t, b, funded);
      const fundedRows = await t.db.query(`SELECT * FROM settlement_allocations WHERE order_group_id = $1 ORDER BY business_id`, [funded.groupId]);
      expect(fundedRows.map((r) => Number(r.amount_minor))).toEqual(rows.map((r) => Number(r.amount_minor)));
      expect(fundedRows.every((r) => r.status === 'ELIGIBLE')).toBe(true);
      expect(fundedRows[0].terms_snapshot.orderGroup).toMatchObject({
        subsidyMinor: 1000,
        sponsorContributions: [{ campaignFundingId: b.fundingIds[0], amountMinor: 1000, isSimulated: true }],
        fundingShortfallAtPaymentMinor: 0,
      });
      expect((await releaseSettlement(b.admin, b.regionId, fundedRows[0].id)).status).toBe(201);
    });
  });

  // ============================================================================================== simulation only
  describe('simulation only', () => {
    it('exposes no live release, payout or transfer route', async () => {
      const server = t.app.getHttpAdapter().getInstance();
      const router = server.router ?? server._router;
      const routes: string[] = router.stack
        .filter((l: { route?: unknown }) => l.route)
        .flatMap((l: { route: { path: string; methods: Record<string, boolean> } }) => Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${l.route.path}`));
      expect(routes.length).toBeGreaterThan(100);
      expect(routes.filter((r) => /settlement|payout|transfer/i.test(r)).sort()).toEqual([
        'GET /v1/admin/regions/:regionId/settlements',
        'GET /v1/businesses/:businessId/settlements',
        'POST /v1/admin/regions/:regionId/settlements/:settlementId/simulate-release',
      ]);
      const region = await createRegion(t.db);
      const finance = await createUser(t.db);
      await addRegionMember(t.db, { regionId: region.id, userId: finance.id, role: 'COMMUNITY_ADMIN', permissions: ['region.campaigns.finance'] });
      const admin = await t.client().actAs(finance.id);
      const id = '00000000-0000-4000-8000-000000000000';
      for (const path of [
        `/v1/admin/regions/${region.id}/settlements/${id}/release`,
        `/v1/admin/regions/${region.id}/settlements/${id}/payout`,
        `/v1/admin/regions/${region.id}/settlements/${id}/transfer`,
        `/v1/businesses/${id}/settlements/${id}/payout`,
      ]) {
        expect((await admin.post(path, undefined, { idempotencyKey: true })).status).toBe(404);
      }
    });

    it('keeps statements simulated and append-only in the database', async () => {
      const sa = await t.db.one(`SELECT * FROM settlement_allocations WHERE released_at IS NULL ORDER BY created_at LIMIT 1`);
      const adj = await t.db.one(`SELECT * FROM settlement_adjustments ORDER BY created_at LIMIT 1`);
      const rejected = async (sql: string, params: unknown[]) => {
        await expect(t.db.exec(sql, params)).rejects.toThrow();
      };
      await rejected(`UPDATE settlement_adjustments SET delta_minor = delta_minor - 1 WHERE id = $1`, [adj.id]);
      await rejected(`DELETE FROM settlement_adjustments WHERE id = $1`, [adj.id]);
      await rejected(`UPDATE settlement_allocations SET amount_minor = amount_minor + 1 WHERE id = $1`, [sa.id]);
      await rejected(`UPDATE settlement_allocations SET terms_snapshot = '{}'::jsonb WHERE id = $1`, [sa.id]);
      await rejected(`UPDATE settlement_allocations SET is_simulated = false WHERE id = $1`, [sa.id]);
      await rejected(`DELETE FROM settlement_allocations WHERE id = $1`, [sa.id]);
      await rejected(`UPDATE settlement_allocations SET status = 'SIMULATED_PAID' WHERE id = $1`, [sa.id]);
      const released = await t.db.one(`SELECT * FROM settlement_allocations WHERE released_at IS NOT NULL ORDER BY created_at LIMIT 1`);
      await rejected(`UPDATE settlement_allocations SET released_minor = released_minor + 1 WHERE id = $1`, [released.id]);
      expect(await count(`SELECT 1 FROM settlement_allocations WHERE NOT is_simulated`)).toBe(0);
    });

    it('every statement reconciles: net = payable minus reversals, never negative, zero when fully refunded', async () => {
      const bad = await count(
        `SELECT sa.id FROM settlement_allocations sa
           JOIN orders o ON o.id = sa.order_id
           LEFT JOIN LATERAL (SELECT COALESCE(sum(delta_minor), 0) AS adj FROM settlement_adjustments WHERE settlement_allocation_id = sa.id) a ON true
          WHERE sa.amount_minor + a.adj < 0
             OR (o.financial_status = 'REFUNDED' AND sa.amount_minor + a.adj <> 0)
             OR EXISTS (SELECT 1 FROM settlement_adjustments x WHERE x.settlement_allocation_id = sa.id AND x.delta_minor >= 0)`,
      );
      expect(bad).toBe(0);
      await t.drainOutbox();
      const report = await buildReconciliationReport(process.env.DATABASE_URL!);
      expect(report.checks.filter((c) => c.severity === 'invariant' && c.count > 0)).toEqual([]);
      expect(await count(`SELECT 1 FROM outbox_events WHERE status = 'DEAD_LETTER' OR last_error_code LIKE 'settlements.%'`)).toBe(0);
    });
  });
});
