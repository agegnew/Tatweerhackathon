import { regionMember } from '../support/factories/analytics';
import { createRegion, createUser } from '../support/factories/identity';
import { createOrder, createSaleWorld, type SaleWorld } from '../support/factories/orders-fixtures';
import { createTestApp, TestApp } from '../support/harness';

const path = (regionId: string) => `/v1/admin/regions/${regionId}/live-sales`;
const one = (unitPriceMinor: number) => [{ unitPriceMinor, quantity: 1 }];

describe('Live wall: sales of the day in one region', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  const demo = (w: SaleWorld) => t.db.exec(`UPDATE businesses SET is_demo = true WHERE id = $1`, [w.businessId]);
  const read = async (regionId: string) => {
    const res = await (await regionMember(t, regionId, 'ANALYST')).get(path(regionId));
    expect(res.status).toBe(200);
    return res.body.data;
  };

  it('opens only for region members with region.analytics.read', async () => {
    const w = await createSaleWorld(t);
    expect((await t.client().get(path(w.regionId))).status).toBe(401);
    expect((await (await regionMember(t, w.regionId, 'REVIEWER')).get(path(w.regionId))).status).toBe(403);
    const elsewhere = await createRegion(t.db);
    expect((await (await regionMember(t, elsewhere.id, 'COMMUNITY_ADMIN')).get(path(w.regionId))).status).toBe(404);
    expect((await (await t.client().actAs(w.owner.id)).get(path(w.regionId))).status).toBe(404);
    const ok = await (await regionMember(t, w.regionId, 'COMMUNITY_ADMIN')).get(path(w.regionId));
    expect(ok.status).toBe(200);
    expect(ok.headers['cache-control']).toContain('no-store');
  });

  it('is empty, with a zero total, on a day without sales', async () => {
    const w = await createSaleWorld(t);
    expect(await read(w.regionId)).toMatchObject({ today: { totalMinor: 0, orders: 0, shops: 0, hasSimulated: false }, sales: [] });
  });

  it('lists the sales of demo shops newest first, with place, channel and amount', async () => {
    const a = await createSaleWorld(t);
    const b = await createSaleWorld(t, { regionId: a.regionId });
    await demo(a);
    await demo(b);
    await createOrder(t, a, { lines: one(2000) });
    const home = await createOrder(t, b, { lines: one(3000), deliveryMinor: 2500, channel: 'ONLINE', status: 'CONFIRMED', assurance: 'SIMULATED' });
    await t.db.exec(`INSERT INTO fulfillments(order_id, mode, status) VALUES ($1, 'MERCHANT_DELIVERY', 'PENDING')`, [home.orderId]);
    const data = await read(a.regionId);
    expect(data.today).toEqual({ totalMinor: 7500, orders: 2, shops: 2, hasSimulated: true });
    expect(data.sales.map((s: { businessId: string }) => s.businessId)).toEqual([b.businessId, a.businessId]);
    expect(data.sales[0]).toMatchObject({ channel: 'ONLINE', homeDelivery: true, simulated: true, amountMinor: 5500 });
    expect(data.sales[1]).toMatchObject({ channel: 'IN_STORE', homeDelivery: false, simulated: false, amountMinor: 2000 });
    expect(data.sales[0].businessName.en).toEqual(expect.any(String));
    expect(data.sales[0].coordinates).toEqual({ latitude: expect.any(Number), longitude: expect.any(Number) });
    expect(Math.abs(Date.parse(data.serverNow) - Date.parse(data.sales[0].paidAt))).toBeLessThan(60_000);
  });

  it('hides the amount of a real shop, and the total of a day with a real sale', async () => {
    const real = await createSaleWorld(t);
    const shown = await createSaleWorld(t, { regionId: real.regionId });
    await demo(shown);
    await createOrder(t, shown, { lines: one(2000) });
    await createOrder(t, real, { lines: one(91234) });
    const data = await read(real.regionId);
    expect(data.today).toMatchObject({ totalMinor: null, orders: 2, shops: 2 });
    expect(data.sales.map((s: { amountMinor: number | null }) => s.amountMinor)).toEqual([null, 2000]);
    expect(JSON.stringify(data)).not.toContain('91234');
  });

  it('leaves out yesterday, cancelled and refunded orders, and shops and locations visitors cannot see', async () => {
    const w = await createSaleWorld(t);
    await demo(w);
    const old = await createOrder(t, w, { lines: one(1000) });
    await t.db.exec(`UPDATE orders SET created_at = date_trunc('day', now() AT TIME ZONE 'Asia/Dubai') AT TIME ZONE 'Asia/Dubai' - interval '1 second' WHERE id = $1`, [old.orderId]);
    const cancelled = await createOrder(t, w, { lines: one(1000), status: 'CONFIRMED' });
    await t.db.exec(`UPDATE orders SET status = 'CANCELLED' WHERE id = $1`, [cancelled.orderId]);
    const refunded = await createOrder(t, w, { lines: one(1000) });
    await t.db.exec(`UPDATE orders SET financial_status = 'REFUNDED' WHERE id = $1`, [refunded.orderId]);
    const suspended = await createSaleWorld(t, { regionId: w.regionId });
    await createOrder(t, suspended, { lines: one(1000) });
    await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [suspended.businessId]);
    const hidden = await createSaleWorld(t, { regionId: w.regionId });
    await createOrder(t, hidden, { lines: one(1000) });
    await t.db.exec(`UPDATE branches SET status = 'HIDDEN' WHERE id = $1`, [hidden.branchId]);
    const kept = await createOrder(t, w, { lines: one(700) });
    const data = await read(w.regionId);
    expect(data.today).toMatchObject({ totalMinor: 700, orders: 1, shops: 1 });
    expect(data.sales.map((s: { id: string }) => s.id)).toEqual([kept.orderId]);
  });

  it('says nothing about the customer', async () => {
    const w = await createSaleWorld(t);
    await demo(w);
    const buyer = await createUser(t.db, { displayName: 'Shamma (synthetic)', phone: '+971500000777' });
    await createOrder(t, w, { customerUserId: buyer.id });
    const text = JSON.stringify(await read(w.regionId));
    for (const secret of [buyer.id, 'Shamma', '777', 'LW-']) expect(text).not.toContain(secret);
  });

  it('keeps the list to the twelve newest while the numbers cover the whole day', async () => {
    const w = await createSaleWorld(t);
    await demo(w);
    for (let i = 0; i < 14; i++) await createOrder(t, w, { lines: one(100) });
    const data = await read(w.regionId);
    expect(data.sales).toHaveLength(12);
    expect(data.today).toMatchObject({ orders: 14, totalMinor: 1400 });
  });
});
