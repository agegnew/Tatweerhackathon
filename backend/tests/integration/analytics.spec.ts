import { WARNINGS } from '../../src/features/analytics/metric-definitions';
import { TestClient } from '../support/client';
import {
  businessMember,
  confirmedRedemption,
  daysAgo,
  merchantReportPath,
  metric,
  recentWindow,
  regionalReportPath,
  regionMember,
  setCompletedAt,
} from '../support/factories/analytics';
import { accept, createCampaign, createCampaignWorld, invite, participationId } from '../support/factories/campaigns';
import { addMember, createRegion, createUser } from '../support/factories/identity';
import { createOrder, createPassportProgram, createSaleWorld, refundOrder } from '../support/factories/orders-fixtures';
import { contractProblems } from '../support/contract';
import { createTestApp, TestApp } from '../support/harness';

const REPORT_KEYS = ['currency', 'from', 'metrics', 'to', 'warningCodes', 'warnings'];
const METRIC_KEYS = ['assurance', 'channel', 'definition', 'denominator', 'name', 'value'];

describe('BE-034 internal business and community reporting', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  const customer = async () => (await createUser(t.db, { displayName: 'Visitor (synthetic)' })).id;
  const one = (unitPriceMinor: number, quantity = 1) => [{ unitPriceMinor, quantity }];
  const reportOf = async (ownerId: string, businessId: string, from: Date, to: Date) => {
    const res = await (await t.client().actAs(ownerId)).get(merchantReportPath(businessId, from, to));
    expect(res.status).toBe(200);
    return res.body.data;
  };

  describe('access and contract shape', () => {
    it('gives the owner an empty report in the contract shape', async () => {
      const w = await createSaleWorld(t);
      const owner = await t.client().actAs(w.owner.id);
      const { from, to } = recentWindow();
      const res = await owner.get(merchantReportPath(w.businessId, from, to));
      expect(res.status).toBe(200);
      expect(Object.keys(res.body.data).sort()).toEqual(REPORT_KEYS);
      expect(res.body.data).toMatchObject({ from: from.toISOString(), to: to.toISOString(), currency: 'AED' });
      for (const m of res.body.data.metrics) expect(METRIC_KEYS).toEqual(expect.arrayContaining(Object.keys(m)));
      expect(res.body.data.warnings).toEqual([WARNINGS.noSales]);
      expect(res.body.data.warningCodes).toEqual(['NO_SALES']);
      expect(contractProblems('AnalyticsReport', res.body.data)).toEqual([]);
      expect(res.headers['cache-control']).toContain('no-store');
    });

    it('hides other businesses (404) and requires analytics.read (403)', async () => {
      const w = await createSaleWorld(t);
      const { from, to } = recentWindow();
      const path = merchantReportPath(w.businessId, from, to);
      const stranger = await t.client().actAs(await customer());
      expect((await stranger.get(path)).status).toBe(404);
      const staff = await businessMember(t, w.businessId, 'STAFF');
      const denied = await staff.get(path);
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('PERMISSION_DENIED');
      const manager = await businessMember(t, w.businessId, 'MANAGER', ['analytics.read']);
      expect((await manager.get(path)).status).toBe(200);
      const other = await createSaleWorld(t);
      expect((await (await t.client().actAs(other.owner.id)).get(path)).status).toBe(404);
    });

    it('refuses a branch-restricted member, because the report covers every branch of the business', async () => {
      const w = await createSaleWorld(t);
      await createOrder(t, w, { lines: one(4000) });
      const { from, to } = recentWindow();
      const u = await createUser(t.db, { displayName: 'Branch manager (synthetic)' });
      await addMember(t.db, { businessId: w.businessId, userId: u.id, role: 'MANAGER', permissions: ['analytics.read'], branchIds: [w.branchId] });
      const res = await (await t.client().actAs(u.id)).get(merchantReportPath(w.businessId, from, to));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('PERMISSION_DENIED');
      expect(JSON.stringify(res.body)).not.toContain('4000');
    });

    it('limits the regional report to region members with region.analytics.read', async () => {
      const w = await createSaleWorld(t);
      const { from, to } = recentWindow();
      const path = regionalReportPath(w.regionId, from, to);
      expect((await (await regionMember(t, w.regionId, 'ANALYST')).get(path)).status).toBe(200);
      expect((await (await regionMember(t, w.regionId, 'COMMUNITY_ADMIN')).get(path)).status).toBe(200);
      expect((await (await regionMember(t, w.regionId, 'REVIEWER')).get(path)).status).toBe(403);
      const elsewhere = await createRegion(t.db);
      expect((await (await regionMember(t, elsewhere.id, 'ANALYST')).get(path)).status).toBe(404);
      expect((await (await t.client().actAs(w.owner.id)).get(path)).status).toBe(404);
    });

    it('rejects a missing session and malformed or unbounded windows', async () => {
      const w = await createSaleWorld(t);
      const owner = await t.client().actAs(w.owner.id);
      const base = `/v1/businesses/${w.businessId}/reports`;
      expect((await t.client().get(`${base}?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z`)).status).toBe(401);
      for (const query of [
        '',
        '?from=2026-12-02T00:00:00Z&to=2026-12-01T00:00:00Z',
        '?from=2024-01-01T00:00:00Z&to=2026-01-01T00:00:00Z',
        '?from=yesterday&to=today',
      ]) {
        const res = await owner.get(`${base}${query}`);
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    });
  });

  describe('sales reconcile to the raw orders and refunds', () => {
    it('splits by channel and evidence, nets refunds and ignores what is out of scope', async () => {
      const w = await createSaleWorld(t);
      const [c1, c2] = [await customer(), await customer()];
      const o1 = await createOrder(t, w, { customerUserId: c1, lines: one(4500, 2), publish: false }); // 9000 cash
      const o2 = await createOrder(t, w, { customerUserId: c1, lines: one(4500), publish: false }); // 4500 cash
      await createOrder(t, w, { guest: true, lines: one(4500), publish: false }); // 4500 cash, guest
      await createOrder(t, w, { customerUserId: c2, channel: 'ONLINE', assurance: 'PROVIDER_VERIFIED', lines: one(4500), deliveryMinor: 1000, publish: false }); // 5500
      await createOrder(t, w, { customerUserId: c2, assurance: 'SIMULATED', lines: one(4500), publish: false }); // 4500 simulated
      // out of scope: unfinished, completed before the window, another business of the same region
      await createOrder(t, w, { customerUserId: c1, status: 'CONFIRMED', lines: one(9900), publish: false });
      const old = await createOrder(t, w, { customerUserId: c1, lines: one(9900), publish: false });
      await setCompletedAt(t, old.orderId, daysAgo(10));
      const neighbour = await createSaleWorld(t, { regionId: w.regionId });
      await createOrder(t, neighbour, { customerUserId: c1, lines: one(9900), publish: false });
      // one unit of o1 refunded; a refund on o2 still pending (no money returned yet)
      await refundOrder(t, o1.orderId, { lines: [{ orderLineId: o1.lineIds[0], amountMinor: 4500, quantity: 1 }], publish: false });
      await refundOrder(t, o2.orderId, { lines: [{ orderLineId: o2.lineIds[0], amountMinor: 4500, quantity: 1 }], status: 'PENDING', publish: false });

      const { from, to } = recentWindow();
      const r = await reportOf(w.owner.id, w.businessId, from, to);

      const cash = (name: string) => metric(r, name, 'IN_STORE', 'MERCHANT_CONFIRMED');
      expect(cash('completed_orders').value).toBe(3); // o1, o2, guest
      expect(cash('gross_sales_minor').value).toBe(18000); // 9000 + 4500 + 4500
      expect(cash('refunded_minor').value).toBe(4500);
      expect(cash('net_sales_minor').value).toBe(13500);
      expect(cash('average_order_value_minor')).toMatchObject({ value: 6000, denominator: 3 });
      expect(cash('fully_refunded_orders')).toMatchObject({ value: 0, denominator: 3 });

      const online = (name: string) => metric(r, name, 'ONLINE', 'PROVIDER_VERIFIED');
      expect(online('completed_orders').value).toBe(1);
      expect(online('gross_sales_minor').value).toBe(5500);
      expect(online('net_sales_minor').value).toBe(5500);

      expect(metric(r, 'gross_sales_minor', 'IN_STORE', 'SIMULATED').value).toBe(4500);
      expect(r.warnings).toContain(WARNINGS.simulated);
      expect(r.warningCodes).toContain('SIMULATED');

      // reconciliation: the gross rows add up to the raw completed orders of this business in the window
      const raw = await t.db.one<{ total: number }>(
        `SELECT COALESCE(sum(total_minor), 0)::bigint AS total FROM orders
          WHERE business_id = $1 AND status = 'COMPLETED' AND completed_at >= $2 AND completed_at < $3`,
        [w.businessId, from, to],
      );
      const reported = r.metrics.filter((m: { name: string }) => m.name === 'gross_sales_minor').reduce((s: number, m: { value: number }) => s + m.value, 0);
      expect(reported).toBe(raw.total);
      expect(raw.total).toBe(18000 + 5500 + 4500);
    });

    it('counts an order as fully refunded only when its whole total came back', async () => {
      const w = await createSaleWorld(t);
      const c = await customer();
      const full = await createOrder(t, w, { customerUserId: c, lines: one(4500), publish: false });
      await createOrder(t, w, { customerUserId: c, lines: one(3000), publish: false });
      await refundOrder(t, full.orderId, { lines: [{ orderLineId: full.lineIds[0], amountMinor: 4500, quantity: 1 }], publish: false });
      const { from, to } = recentWindow();
      const r = await reportOf(w.owner.id, w.businessId, from, to);
      const cash = (name: string) => metric(r, name, 'IN_STORE', 'MERCHANT_CONFIRMED');
      expect(cash('fully_refunded_orders')).toMatchObject({ value: 1, denominator: 2 });
      expect(cash('gross_sales_minor').value).toBe(7500);
      expect(cash('net_sales_minor').value).toBe(3000);
    });
  });

  describe('customers and local days', () => {
    it('counts distinct and returning signed-in customers per evidence group', async () => {
      const w = await createSaleWorld(t);
      const [c1, c2, c3] = [await customer(), await customer(), await customer()];
      await createOrder(t, w, { customerUserId: c1, lines: one(4500), publish: false });
      await createOrder(t, w, { customerUserId: c1, channel: 'ONLINE', assurance: 'PROVIDER_VERIFIED', lines: one(4500), publish: false });
      await createOrder(t, w, { customerUserId: c2, lines: one(4500), publish: false });
      await createOrder(t, w, { guest: true, lines: one(4500), publish: false });
      await createOrder(t, w, { customerUserId: c3, assurance: 'SIMULATED', lines: one(4500), publish: false });
      await createOrder(t, w, { customerUserId: c3, assurance: 'SIMULATED', lines: one(4500), publish: false });
      const { from, to } = recentWindow();
      const r = await reportOf(w.owner.id, w.businessId, from, to);
      // c1 paid cash once and by card online once: still one returning customer of this business
      expect(metric(r, 'distinct_customers', 'ALL', 'RECORDED').value).toBe(2);
      expect(metric(r, 'returning_customers', 'ALL', 'RECORDED')).toMatchObject({ value: 1, denominator: 2 });
      expect(metric(r, 'distinct_customers', 'ALL', 'SIMULATED').value).toBe(1);
      expect(metric(r, 'returning_customers', 'ALL', 'SIMULATED')).toMatchObject({ value: 1, denominator: 1 });
      expect(r.warnings).toContain(WARNINGS.unclaimedGuests(1));
      expect(r.warningCodes[r.warnings.indexOf(WARNINGS.unclaimedGuests(1))]).toBe('UNCLAIMED_GUESTS');
    });

    it('groups selling days by the region time zone, not UTC', async () => {
      const dubai = await createSaleWorld(t); // test regions default to Asia/Dubai
      const utc = await createSaleWorld(t, { regionId: (await createRegion(t.db, { timezone: 'UTC' })).id });
      // 21:30Z on 1 Dec is 01:30 on 2 Dec in Dubai; 05:00Z on 2 Dec is 09:00 on 2 Dec in Dubai
      for (const world of [dubai, utc]) {
        const a = await createOrder(t, world, { customerUserId: await customer(), lines: one(4500), publish: false });
        const b = await createOrder(t, world, { customerUserId: await customer(), lines: one(4500), publish: false });
        await setCompletedAt(t, a.orderId, '2026-12-01T21:30:00Z');
        await setCompletedAt(t, b.orderId, '2026-12-02T05:00:00Z');
      }
      const from = new Date('2026-12-01T00:00:00Z');
      const to = new Date('2026-12-03T00:00:00Z');
      const days = async (w: { owner: { id: string }; businessId: string }) =>
        metric(await reportOf(w.owner.id, w.businessId, from, to), 'selling_days', 'ALL', 'RECORDED').value;
      expect(await days(dubai)).toBe(1);
      expect(await days(utc)).toBe(2);
    });
  });

  describe('passport, rewards and campaigns', () => {
    it('counts active and reversed stamps', async () => {
      const w = await createSaleWorld(t);
      await createPassportProgram(t.db, { regionId: w.regionId });
      await createOrder(t, w, { customerUserId: await customer(), lines: one(4500) });
      const returned = await createOrder(t, w, { customerUserId: await customer(), lines: one(4500) });
      await t.drainOutbox(); // order.completed -> one stamp per order
      await refundOrder(t, returned.orderId, { lines: [{ orderLineId: returned.lineIds[0], amountMinor: 4500, quantity: 1 }] });
      await t.drainOutbox(); // refund.succeeded (full) -> stamp reversed
      const { from, to } = recentWindow();
      const r = await reportOf(w.owner.id, w.businessId, from, to);
      expect(metric(r, 'stamps_awarded', 'IN_STORE', 'MERCHANT_CONFIRMED').value).toBe(1);
      expect(metric(r, 'stamps_reversed', 'IN_STORE', 'MERCHANT_CONFIRMED').value).toBe(1);
    });

    it('counts confirmed reward redemptions inside the window only', async () => {
      const w = await createSaleWorld(t);
      const c = await customer();
      await confirmedRedemption(t, { businessId: w.businessId, userId: c });
      await confirmedRedemption(t, { businessId: w.businessId, userId: c, confirmedAt: daysAgo(10) });
      const { from, to } = recentWindow();
      const r = await reportOf(w.owner.id, w.businessId, from, to);
      expect(metric(r, 'rewards_redeemed', 'ALL', 'ALL').value).toBe(1);
    });

    it('counts accepted campaign terms for the merchant and for the region', async () => {
      const cw = await createCampaignWorld(t, { merchants: 2 });
      const campaign = await createCampaign(cw);
      await invite(cw, campaign.id);
      const [m1, m2] = cw.merchants;
      expect((await accept(m1, await participationId(t, campaign.id, m1.businessId))).status).toBe(201);
      const { from, to } = recentWindow();
      const acceptances = async (client: TestClient, path: string) =>
        metric((await client.get(path)).body.data, 'campaign_acceptances', 'ALL', 'ALL').value;
      expect(await acceptances(m1.client, merchantReportPath(m1.businessId, from, to))).toBe(1);
      expect(await acceptances(m2.client, merchantReportPath(m2.businessId, from, to))).toBe(0);
      expect(await acceptances(cw.admin, regionalReportPath(cw.regionId, from, to))).toBe(1);
    });
  });

  describe('regional report', () => {
    it('aggregates every business of the region and nothing else, with no customer identifiers', async () => {
      const a = await createSaleWorld(t);
      const b = await createSaleWorld(t, { regionId: a.regionId });
      const elsewhere = await createSaleWorld(t);
      const [c1, c2] = [await customer(), await customer()];
      await createOrder(t, a, { customerUserId: c1, lines: one(4500), publish: false });
      await createOrder(t, b, { customerUserId: c1, lines: one(4500), publish: false });
      await createOrder(t, b, { customerUserId: c2, lines: one(4500), publish: false });
      await createOrder(t, b, { customerUserId: c2, lines: one(4500), publish: false });
      await createOrder(t, elsewhere, { customerUserId: c2, lines: one(9900), publish: false });
      const { from, to } = recentWindow();
      const res = await (await regionMember(t, a.regionId, 'ANALYST')).get(regionalReportPath(a.regionId, from, to));
      expect(res.status).toBe(200);
      const r = res.body.data;
      expect(metric(r, 'completed_orders', 'IN_STORE', 'MERCHANT_CONFIRMED').value).toBe(4);
      expect(metric(r, 'gross_sales_minor', 'IN_STORE', 'MERCHANT_CONFIRMED').value).toBe(18000);
      // c1 bought once at two different shops: a customer of the region, not a returning customer of a shop
      expect(metric(r, 'distinct_customers', 'ALL', 'RECORDED').value).toBe(2);
      expect(metric(r, 'returning_customers', 'ALL', 'RECORDED')).toMatchObject({ value: 1, denominator: 2 });
      const body = JSON.stringify(res.body);
      for (const id of [c1, c2, a.owner.id, b.owner.id, a.businessId, b.businessId]) expect(body).not.toContain(id);
    });
  });
});
