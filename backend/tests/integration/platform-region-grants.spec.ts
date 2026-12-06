import { randomUUID } from 'node:crypto';
import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { TestClient } from '../support/client';
import { addPlatformRole, addRegionMember, createRegion, createUser } from '../support/factories/identity';
import { makeAuthStale } from '../support/factories/refunds';
import { createTestApp, TestApp } from '../support/harness';

/** BE-004/BE-035 platform administration: regions and regional admin grants. */
describe('BE-004/BE-035 platform region grants', () => {
  let t: TestApp;
  let platformAdmin: TestClient;
  let securityOperator: TestClient;
  let supportOperator: TestClient;
  let regularUser: TestClient;

  beforeAll(async () => {
    t = await createTestApp();
    const admin = await createUser(t.db, { displayName: 'Platform admin (synthetic)' });
    await addPlatformRole(t.db, admin.id, 'PLATFORM_ADMIN');
    platformAdmin = await t.client().actAs(admin.id);
    const sec = await createUser(t.db, { displayName: 'Security operator (synthetic)' });
    await addPlatformRole(t.db, sec.id, 'SECURITY_OPERATOR');
    securityOperator = await t.client().actAs(sec.id);
    const sup = await createUser(t.db, { displayName: 'Support operator (synthetic)' });
    await addPlatformRole(t.db, sup.id, 'SUPPORT_OPERATOR');
    supportOperator = await t.client().actAs(sup.id);
    regularUser = await t.client().actAs((await createUser(t.db)).id);
  });
  afterAll(() => t.close());
  beforeEach(() => t.app.get(RateLimiter).reset());

  const REGIONS = '/v1/admin/platform/regions';
  const grantsPath = (regionId: string) => `${REGIONS}/${regionId}/memberships`;
  const regionInput = (overrides: Record<string, unknown> = {}) => ({
    slug: `liwa-${randomUUID().slice(0, 8)}`,
    name: { en: 'Liwa Oasis (synthetic)', ar: 'واحة ليوا' },
    timezone: 'Asia/Dubai',
    currency: 'AED',
    ...overrides,
  });
  const assign = (c: TestClient, regionId: string, body: Record<string, unknown>, idempotencyKey: string | true = true) =>
    c.post(grantsPath(regionId), body, { idempotencyKey });
  const revoke = (c: TestClient, regionId: string, userId: string, body: Record<string, unknown> = { reason: 'Rotation ended (synthetic)' }) =>
    c.delete(`${grantsPath(regionId)}/${userId}`, { body });
  const freshAuth = (c: TestClient) => t.db.exec(`UPDATE sessions SET authenticated_at = now() WHERE user_id = $1`, [c.userId]);
  const auditOf = (action: string, resourceId: string) =>
    t.db.query(`SELECT actor_user_id, region_id, reason, detail FROM audit_events WHERE action = $1 AND resource_id = $2 ORDER BY occurred_at`, [action, resourceId]);

  describe('createRegion', () => {
    it('creates a configured region under platform authority, idempotently and audited', async () => {
      const body = regionInput();
      const res = await platformAdmin.post(REGIONS, body, { idempotencyKey: 'create-region-key-0001' });
      expect(res.status).toBe(201);
      expect(res.body.data).toEqual({ id: expect.any(String), slug: body.slug, name: body.name, timezone: 'Asia/Dubai', currency: 'AED' });
      const regionId = res.body.data.id as string;
      const replay = await platformAdmin.post(REGIONS, body, { idempotencyKey: 'create-region-key-0001' });
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.id).toBe(regionId);
      const dup = await platformAdmin.post(REGIONS, body, { idempotencyKey: true });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('SLUG_UNAVAILABLE');
      expect(await auditOf('region.created', regionId)).toEqual([
        { actor_user_id: platformAdmin.userId, region_id: regionId, reason: null, detail: expect.objectContaining({ slug: body.slug }) },
      ]);
      const listed = await t.client().get('/v1/regions');
      expect(listed.body.data.map((r: { id: string }) => r.id)).toContain(regionId);
    });

    it('validates the input', async () => {
      for (const body of [
        regionInput({ timezone: 'Mars/Olympus_Mons' }),
        regionInput({ slug: 'Not A Slug' }),
        regionInput({ currency: 'USD' }),
        regionInput({ extra: true }),
        { ...regionInput(), name: { ar: 'فقط' } },
      ]) {
        expect((await platformAdmin.post(REGIONS, body, { idempotencyKey: true })).status).toBe(400);
      }
    });

    it('needs platform.regions.manage and recent authentication', async () => {
      expect((await t.client().post(REGIONS, regionInput(), { idempotencyKey: true })).status).toBe(401);
      const regular = await regularUser.post(REGIONS, regionInput(), { idempotencyKey: true });
      expect(regular.status).toBe(404);
      const sec = await securityOperator.post(REGIONS, regionInput(), { idempotencyKey: true });
      expect(sec.status).toBe(403);
      expect(sec.body.error.code).toBe('PERMISSION_DENIED');
      await makeAuthStale(t, platformAdmin);
      const stale = await platformAdmin.post(REGIONS, regionInput(), { idempotencyKey: true });
      expect(stale.body.error.code).toBe('RECENT_AUTH_REQUIRED');
      await freshAuth(platformAdmin);
      expect((await platformAdmin.post(REGIONS, regionInput(), { idempotencyKey: true })).status).toBe(201);
    });
  });

  describe('regional grants', () => {
    let regionId: string;
    beforeAll(async () => {
      regionId = (await createRegion(t.db)).id;
    });

    it('assigns, lists and revokes a grant; revocation removes regional access on the next request', async () => {
      const operator = await createUser(t.db, { displayName: 'Regional reviewer (synthetic)' });
      const operatorClient = await t.client().actAs(operator.id);
      const queue = `/v1/admin/regions/${regionId}/verifications`;
      expect((await operatorClient.get(queue)).status).toBe(404);

      const body = { userId: operator.id, role: 'REVIEWER', permissions: ['region.audit.read'], reason: 'Covers verification reviews (synthetic)' };
      const res = await assign(platformAdmin, regionId, body, 'assign-grant-key-0001');
      expect(res.status).toBe(201);
      expect(res.body.data).toEqual({
        userId: operator.id,
        role: 'REVIEWER',
        permissions: ['region.audit.read', 'region.businesses.verify', 'region.content.moderate'],
        reason: body.reason,
      });
      const replay = await assign(platformAdmin, regionId, body, 'assign-grant-key-0001');
      expect(replay.headers['idempotent-replayed']).toBe('true');

      // Effective at once.
      expect((await operatorClient.get(queue)).status).toBe(200);
      expect((await operatorClient.get(`/v1/admin/regions/${regionId}/audit`)).status).toBe(200);
      const list = await securityOperator.get(grantsPath(regionId));
      expect(list.status).toBe(200);
      expect(list.body.data).toContainEqual(res.body.data);
      expect(list.body.page.nextCursor).toBeNull();

      const grant = await t.db.one(`SELECT id, status, reason, granted_by FROM region_memberships WHERE region_id = $1 AND user_id = $2`, [regionId, operator.id]);
      expect(grant).toMatchObject({ status: 'ACTIVE', reason: body.reason, granted_by: platformAdmin.userId });
      expect(await auditOf('region_grant.assigned', grant.id)).toEqual([
        {
          actor_user_id: platformAdmin.userId,
          region_id: regionId,
          reason: body.reason,
          detail: { targetUserId: operator.id, before: null, after: { role: 'REVIEWER', permissions: ['region.audit.read'], status: 'ACTIVE' } },
        },
      ]);

      // Revoke: immediate, audited with reason, idempotent.
      const revoked = await revoke(securityOperator, regionId, operator.id, { reason: 'Reviewer left the programme (synthetic)' });
      expect(revoked.status).toBe(200);
      expect(revoked.body.data).toEqual({ accepted: true, reference: grant.id });
      expect((await operatorClient.get(queue)).status).toBe(404);
      expect((await operatorClient.get(`/v1/admin/regions/${regionId}/audit`)).status).toBe(404);
      expect((await securityOperator.get(grantsPath(regionId))).body.data.map((g: { userId: string }) => g.userId)).not.toContain(operator.id);
      expect(await t.db.one(`SELECT status, revoked_by, revoke_reason FROM region_memberships WHERE id = $1`, [grant.id])).toEqual({
        status: 'REVOKED',
        revoked_by: securityOperator.userId,
        revoke_reason: 'Reviewer left the programme (synthetic)',
      });
      expect((await revoke(securityOperator, regionId, operator.id)).status).toBe(200);
      const revokeAudits = await auditOf('region_grant.revoked', grant.id);
      expect(revokeAudits).toHaveLength(1);
      expect(revokeAudits[0]).toMatchObject({ actor_user_id: securityOperator.userId, reason: 'Reviewer left the programme (synthetic)' });

      // Re-assignment reactivates the grant with the new terms.
      const again = await assign(platformAdmin, regionId, { ...body, role: 'ANALYST', permissions: [], reason: 'Back as analyst (synthetic)' });
      expect(again.status).toBe(201);
      expect(again.body.data).toMatchObject({ role: 'ANALYST', permissions: ['region.analytics.read'] });
      expect((await operatorClient.get(queue)).status).toBe(403);
    });

    it('takes permissions only from the region catalog and grants only verified, active operators', async () => {
      const operator = await createUser(t.db);
      const unknown = await assign(platformAdmin, regionId, { userId: operator.id, role: 'SUPPORT', permissions: ['platform.regions.manage'], reason: 'Escalation attempt' });
      expect(unknown.status).toBe(400);
      expect(unknown.body.error.details).toEqual([expect.objectContaining({ code: 'unknown_permission', permission: 'platform.regions.manage' })]);
      for (const body of [
        { userId: operator.id, role: 'OWNER', permissions: [], reason: 'Bad role' },
        { userId: operator.id, role: 'SUPPORT', permissions: [], reason: 'x' },
        { userId: operator.id, role: 'SUPPORT', permissions: [] },
        { userId: 'not-a-uuid', role: 'SUPPORT', permissions: [], reason: 'Bad user id' },
      ]) {
        expect((await assign(platformAdmin, regionId, body)).status).toBe(400);
      }
      expect((await assign(platformAdmin, regionId, { userId: randomUUID(), role: 'SUPPORT', permissions: [], reason: 'Unknown user' })).status).toBe(404);
      expect((await assign(platformAdmin, randomUUID(), { userId: operator.id, role: 'SUPPORT', permissions: [], reason: 'Unknown region' })).status).toBe(404);
      const suspended = await createUser(t.db);
      await t.db.exec(`UPDATE users SET status = 'SUSPENDED' WHERE id = $1`, [suspended.id]);
      const refused = await assign(platformAdmin, regionId, { userId: suspended.id, role: 'SUPPORT', permissions: [], reason: 'Suspended operator' });
      expect(refused.status).toBe(422);
      expect(refused.body.error.code).toBe('OPERATOR_NOT_VERIFIED');
      expect(await t.db.query(`SELECT 1 FROM region_memberships WHERE user_id = ANY($1::uuid[])`, [[operator.id, suspended.id]])).toHaveLength(0);
    });

    it('forbids self-escalation and unauthorized callers', async () => {
      const self = await assign(platformAdmin, regionId, { userId: platformAdmin.userId, role: 'COMMUNITY_ADMIN', permissions: [], reason: 'Granting myself' });
      expect(self.status).toBe(403);
      expect(self.body.error.code).toBe('SELF_GRANT_FORBIDDEN');

      // A regional community admin is not a platform operator: it cannot grant (itself or others) or list grants.
      const regional = await createUser(t.db);
      await addRegionMember(t.db, { regionId, userId: regional.id, role: 'COMMUNITY_ADMIN' });
      const regionalClient = await t.client().actAs(regional.id);
      const target = await createUser(t.db);
      const body = { userId: target.id, role: 'SUPPORT', permissions: [], reason: 'Not allowed (synthetic)' };
      for (const c of [regionalClient, regularUser]) {
        expect((await assign(c, regionId, { ...body, userId: c.userId })).status).toBe(404);
        expect((await assign(c, regionId, body)).status).toBe(404);
        expect((await c.get(grantsPath(regionId))).status).toBe(404);
        expect((await revoke(c, regionId, regional.id)).status).toBe(404);
      }
      // SUPPORT_OPERATOR holds no platform administration permission: the platform scope stays hidden (404), while a
      // platform operator holding another permission is refused explicitly (403, see createRegion).
      const support = await assign(supportOperator, regionId, body);
      expect(support.status).toBe(404);
      expect((await t.client().get(grantsPath(regionId))).status).toBe(401);
      expect(await t.db.query(`SELECT 1 FROM region_memberships WHERE user_id = $1`, [target.id])).toHaveLength(0);
      expect((await t.db.one(`SELECT status FROM region_memberships WHERE user_id = $1`, [regional.id])).status).toBe('ACTIVE');
    });

    it('requires recent authentication for assignment and revocation, not for reading', async () => {
      const operator = await createUser(t.db);
      await makeAuthStale(t, securityOperator);
      try {
        const body = { userId: operator.id, role: 'SUPPORT', permissions: [], reason: 'Stale session (synthetic)' };
        expect((await assign(securityOperator, regionId, body)).body.error.code).toBe('RECENT_AUTH_REQUIRED');
        expect((await revoke(securityOperator, regionId, operator.id)).body.error.code).toBe('RECENT_AUTH_REQUIRED');
        expect((await securityOperator.get(grantsPath(regionId))).status).toBe(200);
      } finally {
        await freshAuth(securityOperator);
      }
      expect((await revoke(securityOperator, regionId, operator.id)).status).toBe(404);
      expect((await revoke(securityOperator, regionId, operator.id, {})).status).toBe(400);
    });

    it('paginates active grants oldest first', async () => {
      const region = (await createRegion(t.db)).id;
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        const u = await createUser(t.db);
        ids.push(u.id);
        expect((await assign(platformAdmin, region, { userId: u.id, role: 'ANALYST', permissions: [], reason: `Analyst ${i} (synthetic)` })).status).toBe(201);
      }
      const first = await platformAdmin.get(`${grantsPath(region)}?limit=2`);
      expect(first.body.data.map((g: { userId: string }) => g.userId)).toEqual(ids.slice(0, 2));
      const next = await platformAdmin.get(`${grantsPath(region)}?limit=2&cursor=${encodeURIComponent(first.body.page.nextCursor)}`);
      expect(next.body.data.map((g: { userId: string }) => g.userId)).toEqual(ids.slice(2));
      expect(next.body.page.nextCursor).toBeNull();
      expect((await platformAdmin.get(`${grantsPath(randomUUID())}`)).status).toBe(404);
      expect((await platformAdmin.get(`${grantsPath(region)}?limit=500`)).status).toBe(400);
    });
  });
});
