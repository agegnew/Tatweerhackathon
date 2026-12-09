import { WARNINGS } from '../../src/features/analytics/metric-definitions';
import { businessMember, merchantReportPath, recentWindow, regionalReportPath, regionMember } from '../support/factories/analytics';
import { createRegion, createUser } from '../support/factories/identity';
import { createSaleWorld } from '../support/factories/orders-fixtures';
import { createTestApp, TestApp } from '../support/harness';

const REPORT_KEYS = ['currency', 'from', 'metrics', 'to', 'warnings'];
const METRIC_KEYS = ['assurance', 'channel', 'definition', 'denominator', 'name', 'value'];

describe('BE-034 internal business and community reporting', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  const customer = async () => (await createUser(t.db, { displayName: 'Visitor (synthetic)' })).id;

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
});
