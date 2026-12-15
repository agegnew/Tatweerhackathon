import { IMPACT_WARNINGS, WARNINGS } from '../../src/features/analytics/metric-definitions';
import { contractProblems } from '../support/contract';
import { metric, recentWindow, regionalReportPath, regionMember, setCompletedAt } from '../support/factories/analytics';
import { createRegion, createUser } from '../support/factories/identity';
import { createOrder, createSaleWorld, refundOrder } from '../support/factories/orders-fixtures';
import { createTestApp, TestApp } from '../support/harness';

const impactPath = (regionId: string, from: Date | string, to: Date | string) =>
  `/v1/admin/regions/${regionId}/impact?from=${encodeURIComponent(typeof from === 'string' ? from : from.toISOString())}&to=${encodeURIComponent(
    typeof to === 'string' ? to : to.toISOString(),
  )}`;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

describe('Regional impact summary (getRegionalImpact)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  const customer = async () => (await createUser(t.db, { displayName: 'Visitor (synthetic)' })).id;
  const one = (unitPriceMinor: number) => [{ unitPriceMinor, quantity: 1 }];

  it('is limited to region members with region.analytics.read and validates the period', async () => {
    const w = await createSaleWorld(t);
    const { from, to } = recentWindow();
    const path = impactPath(w.regionId, from, to);
    expect((await t.client().get(path)).status).toBe(401);
    expect((await (await regionMember(t, w.regionId, 'ANALYST')).get(path)).status).toBe(200);
    expect((await (await regionMember(t, w.regionId, 'COMMUNITY_ADMIN')).get(path)).status).toBe(200);
    const reviewer = await (await regionMember(t, w.regionId, 'REVIEWER')).get(path);
    expect(reviewer.status).toBe(403);
    expect(reviewer.body.error.code).toBe('PERMISSION_DENIED');
    const elsewhere = await createRegion(t.db);
    expect((await (await regionMember(t, elsewhere.id, 'ANALYST')).get(path)).status).toBe(404);
    expect((await (await t.client().actAs(w.owner.id)).get(path)).status).toBe(404);

    const analyst = await regionMember(t, w.regionId, 'ANALYST');
    for (const [f, tt] of [
      ['2025-01-01T00:00:00+04:00', '2026-01-03T00:00:00+04:00'], // 367 days
      ['2026-12-02T00:00:00Z', '2026-12-01T00:00:00Z'],
      ['yesterday', 'today'],
    ]) {
      const res = await analyst.get(impactPath(w.regionId, f, tt));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect((await analyst.get(`/v1/admin/regions/${w.regionId}/impact`)).status).toBe(400);
  });

  it('separates recorded from simulated money, reconciles with the regional report and names no business or customer', async () => {
    const a = await createSaleWorld(t);
    const b = await createSaleWorld(t, { regionId: a.regionId });
    const elsewhere = await createSaleWorld(t);
    const [c1, c2] = [await customer(), await customer()];
    await createOrder(t, a, { customerUserId: c1, lines: one(4000), publish: false });
    await createOrder(t, a, { customerUserId: c1, lines: one(2000), publish: false }); // repeat at the same business
    const refunded = await createOrder(t, b, { customerUserId: c1, lines: one(6000), publish: false }); // c1 buys at two businesses
    await refundOrder(t, refunded.orderId, { lines: [{ orderLineId: refunded.lineIds[0], amountMinor: 1500 }], publish: false });
    await createOrder(t, b, { customerUserId: c2, lines: one(3000), channel: 'ONLINE', publish: false });
    await createOrder(t, b, { guest: true, lines: one(1000), publish: false });
    await createOrder(t, a, { customerUserId: c2, lines: one(9000), assurance: 'SIMULATED', publish: false });
    await createOrder(t, a, { customerUserId: c2, lines: one(7000), status: 'PREPARING', publish: false });
    await createOrder(t, elsewhere, { customerUserId: c1, lines: one(99000), publish: false });

    const { from, to } = recentWindow();
    const analyst = await regionMember(t, a.regionId, 'ANALYST');
    const res = await analyst.get(impactPath(a.regionId, from, to));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    const d = res.body.data;
    expect(contractProblems('RegionalImpact', d)).toEqual([]);
    expect(d).toMatchObject({ regionId: a.regionId, from: from.toISOString(), to: to.toISOString(), currency: 'AED', timezone: 'Asia/Dubai' });
    expect(d.who).toMatchObject({ verifiedBusinesses: 2, earningBusinesses: 2, simulatedEarningBusinesses: 1, newlyEarningBusinesses: 2 });
    expect(d.gains.recorded).toEqual({
      completedOrders: 5,
      grossMinor: 16000,
      refundedMinor: 1500,
      netMinor: 14500,
      inStoreNetMinor: 11500,
      onlineNetMinor: 3000,
      averageNetPerEarningBusinessMinor: 7250,
    });
    expect(d.gains.simulated).toEqual({ completedOrders: 1, grossMinor: 9000, refundedMinor: 0, netMinor: 9000 });
    expect(d.gains.liwaBox).toMatchObject({ isSimulated: true, boxesSold: 0 });
    // Business b nets 8500 of 14500 recorded = 5862 basis points.
    expect(d.who.largestBusinessShareBp).toBe(5862);
    expect(d.proof).toMatchObject({ customers: 2, customerOrders: 4, repeatOrders: 1, multiBusinessCustomers: 1, guestOrders: 1 });
    expect(d.warnings).toEqual(
      expect.arrayContaining([WARNINGS.simulated, WARNINGS.unclaimedGuests(1), IMPACT_WARNINGS.smallNumbers]),
    );
    expect(d.warnings).not.toContain(WARNINGS.noSales);
    expect(d.warningCodes).toHaveLength(d.warnings.length);
    expect(d.warningCodes).toEqual(expect.arrayContaining(['SIMULATED', 'UNCLAIMED_GUESTS', 'SMALL_NUMBERS']));
    expect(d.warningCodes).not.toContain('NO_SALES');
    expect(Object.keys(d.definitions)).toEqual(expect.arrayContaining(['who.earningBusinesses', 'gains.recorded.netMinor', 'proof.repeatOrders', 'days']));

    // The recorded totals are the RECORDED rows of the regional report.
    const report = (await analyst.get(regionalReportPath(a.regionId, from, to))).body.data;
    const recorded = (name: string) =>
      ['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED'].reduce(
        (s, assurance) =>
          s +
          ['IN_STORE', 'ONLINE'].reduce((x, channel) => x + (report.metrics.find((m: any) => m.name === name && m.channel === channel && m.assurance === assurance)?.value ?? 0), 0),
        0,
      );
    expect(recorded('completed_orders')).toBe(d.gains.recorded.completedOrders);
    expect(recorded('gross_sales_minor')).toBe(d.gains.recorded.grossMinor);
    expect(recorded('net_sales_minor')).toBe(d.gains.recorded.netMinor);
    expect(metric(report, 'completed_orders', 'IN_STORE', 'SIMULATED').value).toBe(d.gains.simulated.completedOrders);

    // Aggregates only: the one identifier in the body is the region itself.
    const ids = new Set(JSON.stringify(d).match(UUID) ?? []);
    expect([...ids]).toEqual([a.regionId]);
  });

  it('counts an online order after an in-store visit as continued online, apart for simulated money', async () => {
    const w = await createSaleWorld(t);
    const c = await customer();
    const visit = await createOrder(t, w, { customerUserId: c, lines: one(2000), publish: false });
    await setCompletedAt(t, visit.orderId, new Date(Date.now() - 3_600_000));
    await createOrder(t, w, { customerUserId: c, lines: one(2500), channel: 'ONLINE', publish: false });
    await createOrder(t, w, { customerUserId: c, lines: one(2500), channel: 'ONLINE', assurance: 'SIMULATED', publish: false });
    const { from, to } = recentWindow();
    const d = (await (await regionMember(t, w.regionId, 'ANALYST')).get(impactPath(w.regionId, from, to))).body.data;
    expect(d.proof.continuedOnlineOrders).toEqual({ recorded: 1, simulated: 1 });
    expect(d.proof.repeatOrders).toBe(1);
  });

  it('series the days in the region time zone, gap-filled, splitting at local midnight', async () => {
    const w = await createSaleWorld(t);
    const late = await createOrder(t, w, { customerUserId: await customer(), lines: one(1000), publish: false });
    const early = await createOrder(t, w, { customerUserId: await customer(), lines: one(2000), publish: false });
    const sim = await createOrder(t, w, { customerUserId: await customer(), lines: one(500), assurance: 'SIMULATED', publish: false });
    // 23:30 and 00:30 Dubai time on either side of midnight (UTC+4).
    await setCompletedAt(t, late.orderId, '2026-11-10T23:30:00+04:00');
    await setCompletedAt(t, early.orderId, '2026-11-11T00:30:00+04:00');
    await setCompletedAt(t, sim.orderId, '2026-11-11T09:00:00+04:00');
    const res = await (await regionMember(t, w.regionId, 'ANALYST')).get(impactPath(w.regionId, '2026-11-09T00:00:00+04:00', '2026-11-13T00:00:00+04:00'));
    expect(res.status).toBe(200);
    expect(res.body.data.days).toEqual([
      { date: '2026-11-09', recordedOrders: 0, recordedNetMinor: 0, simulatedOrders: 0, simulatedNetMinor: 0, earningBusinesses: 0 },
      { date: '2026-11-10', recordedOrders: 1, recordedNetMinor: 1000, simulatedOrders: 0, simulatedNetMinor: 0, earningBusinesses: 1 },
      { date: '2026-11-11', recordedOrders: 1, recordedNetMinor: 2000, simulatedOrders: 1, simulatedNetMinor: 500, earningBusinesses: 1 },
      { date: '2026-11-12', recordedOrders: 0, recordedNetMinor: 0, simulatedOrders: 0, simulatedNetMinor: 0, earningBusinesses: 0 },
    ]);
    expect(res.body.data.gains.recorded.netMinor).toBe(3000);
  });

  it('answers an empty region with zeros, null shares and the no-sales warning', async () => {
    const region = await createRegion(t.db);
    const { from, to } = recentWindow();
    const res = await (await regionMember(t, region.id, 'COMMUNITY_ADMIN')).get(impactPath(region.id, from, to));
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(contractProblems('RegionalImpact', d)).toEqual([]);
    expect(d.includesDemoBusinesses).toBe(false);
    expect(d.who).toMatchObject({ verifiedBusinesses: 0, earningBusinesses: 0, largestBusinessShareBp: null });
    expect(d.gains.recorded).toMatchObject({ completedOrders: 0, netMinor: 0, averageNetPerEarningBusinessMinor: null });
    expect(d.proof.averageRating).toBeNull();
    expect(d.warnings).toEqual([IMPACT_WARNINGS.smallNumbers, WARNINGS.noSales]);
    expect(d.warningCodes).toEqual(['SMALL_NUMBERS', 'NO_SALES']);
    expect(d.days.length).toBeGreaterThanOrEqual(1);
    for (const day of d.days) expect(day).toMatchObject({ recordedOrders: 0, simulatedOrders: 0, earningBusinesses: 0 });
  });
});
