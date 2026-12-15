import { createTestApp, TestApp } from '../support/harness';
import { addMember, addRegionMember, createBranch, createBusiness, createMerchantWorld, createRegion, createUser } from '../support/factories/identity';
import { branchInput, businessInput, outboxEvents } from '../support/factories/merchant';
import { createMediaAsset } from '../support/factories/media';
import { BusinessesService } from '../../src/features/businesses/businesses.service';
import { localParts } from '../../src/features/businesses/hours';
import { AccessService } from '../../src/features/memberships/access.service';

const PUBLIC_BUSINESS_KEYS = [
  'id', 'regionId', 'slug', 'name', 'description', 'category', 'status', 'version', 'publicContact', 'ratingAverage', 'ratingCount', 'isDemo', 'logo', 'cover',
];

describe('BE-005 merchant onboarding, branches and business lifecycle', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  const actorFor = (userId: string) => ({
    requestId: 'test',
    userSession: null,
    guestSession: null,
    user: { id: userId, displayName: 'x', locale: 'en' as const, status: 'ACTIVE' },
  });

  async function ownerWithDraft() {
    const region = await createRegion(t.db);
    const owner = await createUser(t.db);
    const c = await t.client().actAs(owner.id);
    const res = await c.post('/v1/businesses', businessInput(region.id), { idempotencyKey: true });
    expect(res.status).toBe(201);
    return { regionId: region.id, owner, c, business: res.body.data, etag: res.headers.etag as string };
  }

  describe('createBusiness / getManagedBusiness / getBusiness', () => {
    it('creates an own DRAFT with an OWNER membership, idempotently', async () => {
      const region = await createRegion(t.db);
      const owner = await createUser(t.db);
      const c = await t.client().actAs(owner.id);
      const key = 'create-business-key-0001';
      const res = await c.post('/v1/businesses', businessInput(region.id), { idempotencyKey: key });
      expect(res.status).toBe(201);
      expect(res.headers.etag).toBe('"1"');
      expect(res.body.data).toMatchObject({
        regionId: region.id,
        name: { en: 'Synthetic Dates Co', ar: 'شركة تمور تجريبية' },
        category: 'FOOD',
        status: 'DRAFT',
        version: 1,
        ratingAverage: null,
        ratingCount: 0,
      });
      expect(res.body.data.slug).toMatch(/^synthetic-dates-co-[0-9a-f]{6}$/);
      const replay = await c.post('/v1/businesses', businessInput(region.id), { idempotencyKey: key });
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.id).toBe(res.body.data.id);
      const m = await t.db.query(`SELECT role, user_id, all_branches, status FROM business_memberships WHERE business_id = $1`, [res.body.data.id]);
      expect(m).toEqual([{ role: 'OWNER', user_id: owner.id, all_branches: true, status: 'ACTIVE' }]);
      const b = await t.db.one(`SELECT owner_user_id FROM businesses WHERE id = $1`, [res.body.data.id]);
      expect(b.owner_user_id).toBe(owner.id);
    });

    it('rejects client-supplied status/owner fields, missing idempotency keys, guests and unknown regions', async () => {
      const region = await createRegion(t.db);
      const owner = await createUser(t.db);
      const c = await t.client().actAs(owner.id);
      const forged = await c.post('/v1/businesses', { ...businessInput(region.id), status: 'VERIFIED' }, { idempotencyKey: true });
      expect(forged.status).toBe(400);
      expect(forged.body.error.code).toBe('VALIDATION_ERROR');
      const forgedOwner = await c.post('/v1/businesses', { ...businessInput(region.id), ownerUserId: owner.id }, { idempotencyKey: true });
      expect(forgedOwner.status).toBe(400);
      expect((await c.post('/v1/businesses', businessInput(region.id))).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
      const unknownRegion = await c.post('/v1/businesses', businessInput(crypto.randomUUID()), { idempotencyKey: true });
      expect(unknownRegion.status).toBe(422);
      const badSite = await c.post('/v1/businesses', businessInput(region.id, { publicContact: { website: 'javascript:alert(1)' } }), { idempotencyKey: true });
      expect(badSite.status).toBe(400);
      const guest = await t.client().asGuest();
      expect((await guest.post('/v1/businesses', businessInput(region.id), { idempotencyKey: true })).status).toBe(401);
    });

    it('keeps drafts private: public 404, management for members only (404 for outsiders)', async () => {
      const { c, business } = await ownerWithDraft();
      const anon = t.client();
      expect((await anon.get(`/v1/businesses/${business.id}`)).status).toBe(404);
      expect((await anon.get(`/v1/businesses/${business.id}/branches`)).status).toBe(404);
      const managed = await c.get(`/v1/businesses/${business.id}/management`);
      expect(managed.status).toBe(200);
      expect(managed.headers.etag).toBe('"1"');
      expect(managed.body.data.status).toBe('DRAFT');
      const outsider = await t.client().actAs((await createUser(t.db)).id);
      expect((await outsider.get(`/v1/businesses/${business.id}/management`)).status).toBe(404);
      expect((await anon.get(`/v1/businesses/not-a-uuid`)).status).toBe(400);
    });

    it('public storefront shows only VERIFIED businesses through the public projection', async () => {
      const w = await createMerchantWorld(t.db);
      await t.db.exec(
        `INSERT INTO business_verifications(business_id, submitted_by, evidence_refs, status, notes, producer_type) VALUES ($1,$2,$3,'APPROVED','private note','HOME')`,
        [w.businessId, w.owner.id, JSON.stringify([crypto.randomUUID()])],
      );
      await t.db.exec(`UPDATE businesses SET is_demo = true WHERE id = $1`, [w.businessId]);
      const res = await t.client().get(`/v1/businesses/${w.businessId}`);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=60');
      expect(res.body.data).toMatchObject({ id: w.businessId, status: 'VERIFIED', isDemo: true });
      for (const key of Object.keys(res.body.data)) expect(PUBLIC_BUSINESS_KEYS).toContain(key);
      const raw = JSON.stringify(res.body);
      expect(raw).not.toContain(w.owner.id);
      expect(raw).not.toContain('private note');
      for (const status of ['DRAFT', 'PENDING_REVIEW', 'REJECTED', 'SUSPENDED', 'ARCHIVED'] as const) {
        const other = await createMerchantWorld(t.db, { regionId: w.regionId, status });
        expect((await t.client().get(`/v1/businesses/${other.businessId}`)).status).toBe(404);
      }
    });
  });

  describe('updateBusiness', () => {
    it('requires If-Match, rejects stale versions (412) and increments the version', async () => {
      const { c, business } = await ownerWithDraft();
      const path = `/v1/businesses/${business.id}`;
      const noMatch = await c.patch(path, { category: 'CRAFTS' });
      expect(noMatch.status).toBe(400);
      expect(noMatch.body.error.code).toBe('IF_MATCH_REQUIRED');
      const ok = await c.patch(path, { category: 'CRAFTS', name: { en: 'Renamed Dates' } }, { ifMatch: 1 });
      expect(ok.status).toBe(200);
      expect(ok.headers.etag).toBe('"2"');
      expect(ok.body.data).toMatchObject({ category: 'CRAFTS', name: { en: 'Renamed Dates' }, version: 2 });
      const stale = await c.patch(path, { category: 'FOOD' }, { ifMatch: 1 });
      expect(stale.status).toBe(412);
      expect(stale.body.error.code).toBe('VERSION_CONFLICT');
      const audit = await t.db.one(`SELECT count(*)::int AS n FROM audit_events WHERE action = 'business.profile.updated' AND resource_id = $1`, [business.id]);
      expect(audit.n).toBe(1);
    });

    it('never lets a merchant set its own status or verification through the profile', async () => {
      const { c, business } = await ownerWithDraft();
      for (const body of [{ status: 'VERIFIED' }, { verificationVersion: 3 }, { regionId: crypto.randomUUID() }, { ownerUserId: crypto.randomUUID() }]) {
        const res = await c.patch(`/v1/businesses/${business.id}`, body, { ifMatch: 1 });
        expect(res.status).toBe(400);
      }
      const row = await t.db.one(`SELECT status, version FROM businesses WHERE id = $1`, [business.id]);
      expect(row).toEqual({ status: 'DRAFT', version: 1 });
    });

    it('enforces permissions: staff 403, other business owner 404; pending review is not editable', async () => {
      const w = await createMerchantWorld(t.db, { status: 'DRAFT' });
      const staff = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: staff.id, role: 'STAFF', allBranches: true });
      const sc = await t.client().actAs(staff.id);
      expect((await sc.patch(`/v1/businesses/${w.businessId}`, { category: 'X' }, { ifMatch: 1 })).status).toBe(403);
      const other = await createMerchantWorld(t.db);
      const oc = await t.client().actAs(other.owner.id);
      expect((await oc.patch(`/v1/businesses/${w.businessId}`, { category: 'X' }, { ifMatch: 1 })).status).toBe(404);
      await t.db.exec(`UPDATE businesses SET status = 'PENDING_REVIEW' WHERE id = $1`, [w.businessId]);
      const owner = await t.client().actAs(w.owner.id);
      const pending = await owner.patch(`/v1/businesses/${w.businessId}`, { category: 'X' }, { ifMatch: 1 });
      expect(pending.status).toBe(409);
      expect(pending.body.error.code).toBe('BUSINESS_NOT_EDITABLE');
    });
  });

  describe('verification submission and full state machine', () => {
    it('submit → reject → resubmit → approve → suspend → reinstate → archive, with events', async () => {
      const { c, business, regionId, owner } = await ownerWithDraft();
      const admin = await createUser(t.db);
      await addRegionMember(t.db, { regionId, userId: admin.id });
      const ac = await t.client().actAs(admin.id);
      const doc = () => createMediaAsset(t.db, { businessId: business.id, regionId, uploadedBy: owner.id, kind: 'DOCUMENT' });
      const evidence = [(await doc()).id, (await doc()).id];
      const base = `/v1/businesses/${business.id}`;
      const adminBase = `/v1/admin/regions/${regionId}/businesses/${business.id}`;

      const submit = await c.post(`${base}/submit-verification`, { evidenceMediaIds: evidence, producerType: 'HOME_PRODUCER', notes: 'licence pending' }, { idempotencyKey: true });
      expect(submit.status).toBe(201);
      expect(submit.body.data.status).toBe('PENDING_REVIEW');
      const again = await c.post(`${base}/submit-verification`, { evidenceMediaIds: [], producerType: 'HOME_PRODUCER' }, { idempotencyKey: true });
      expect(again.status).toBe(409);

      const reject = await ac.post(`${adminBase}/verification`, { decision: 'REJECTED', reason: 'Licence photo unreadable' }, { idempotencyKey: true });
      expect(reject.status).toBe(201);
      expect(reject.body.data.status).toBe('REJECTED');
      expect((await t.client().get(base)).status).toBe(404);

      const history1 = await c.get(`${base}/verifications`);
      expect(history1.status).toBe(200);
      expect(history1.body.data).toEqual([
        expect.objectContaining({ status: 'REJECTED', reason: 'Licence photo unreadable', evidenceMediaIds: evidence, reviewedAt: expect.any(String) }),
      ]);

      const resubmit = await c.post(`${base}/submit-verification`, { evidenceMediaIds: [evidence[0]], producerType: 'HOME_PRODUCER' }, { idempotencyKey: true });
      expect(resubmit.status).toBe(201);
      const approve = await ac.post(`${adminBase}/verification`, { decision: 'APPROVED', reason: 'Licence verified in person' }, { idempotencyKey: true });
      expect(approve.status).toBe(201);
      expect(approve.body.data.status).toBe('VERIFIED');
      expect((await t.client().get(base)).status).toBe(200);
      const history2 = await c.get(`${base}/verifications?limit=1`);
      expect(history2.body.data).toHaveLength(1);
      expect(history2.body.data[0].status).toBe('APPROVED');
      expect(history2.body.page.nextCursor).toEqual(expect.any(String));
      const page2 = await c.get(`${base}/verifications?limit=1&cursor=${history2.body.page.nextCursor}`);
      expect(page2.body.data[0].status).toBe('REJECTED');
      expect(page2.body.page.nextCursor).toBeNull();

      const suspend = await ac.post(`${adminBase}/suspend`, { reason: 'Food safety complaint under review' }, { idempotencyKey: true });
      expect(suspend.status).toBe(201);
      expect(suspend.body.data.status).toBe('SUSPENDED');
      expect((await t.client().get(base)).status).toBe(404);
      expect((await c.get(`${base}/management`)).body.data.status).toBe('SUSPENDED');
      const reinstate = await ac.post(`${adminBase}/reinstate`, { reason: 'Inspection passed' }, { idempotencyKey: true });
      expect(reinstate.status).toBe(201);
      expect(reinstate.body.data.status).toBe('VERIFIED');

      const events = await outboxEvents(t.db, business.id);
      expect(events.map((e) => e.event_type)).toEqual(['business.verified', 'business.suspended', 'business.reinstated']);
      for (const e of events) expect(e.payload).toEqual({ businessId: business.id, regionId });

      const archived = await t.app.get(BusinessesService).archive(actorFor(owner.id), business.id, 'Closing the stall');
      expect(archived.status).toBe('ARCHIVED');
      expect((await t.client().get(base)).status).toBe(404);
      const editArchived = await c.patch(base, { category: 'X' }, { ifMatch: archived.version });
      expect(editArchived.status).toBe(409);
      const decisions = await t.db.query(`SELECT action, reason FROM audit_events WHERE business_id = $1 AND reason IS NOT NULL ORDER BY occurred_at`, [business.id]);
      expect(decisions.map((d) => d.action)).toEqual([
        'business.verification.decided',
        'business.verification.decided',
        'business.suspended',
        'business.reinstated',
        'business.archived',
      ]);
    });

    it('NEEDS_INFORMATION returns the business to an editable draft that can be resubmitted', async () => {
      const { c, business, regionId, owner } = await ownerWithDraft();
      const admin = await createUser(t.db);
      await addRegionMember(t.db, { regionId, userId: admin.id, role: 'REVIEWER' });
      const ac = await t.client().actAs(admin.id);
      const photo = await createMediaAsset(t.db, { businessId: business.id, regionId, uploadedBy: owner.id });
      const first = await c.post(`/v1/businesses/${business.id}/submit-verification`, { evidenceMediaIds: [photo.id], producerType: 'FARM' }, { idempotencyKey: true });
      expect(first.status).toBe(201);
      const res = await ac.post(`/v1/admin/regions/${regionId}/businesses/${business.id}/verification`, { decision: 'NEEDS_INFORMATION', reason: 'Add a farm photo' }, { idempotencyKey: true });
      expect(res.body.data.status).toBe('DRAFT');
      const current = (await c.get(`/v1/businesses/${business.id}/management`)).body.data.version;
      expect((await c.patch(`/v1/businesses/${business.id}`, { description: { en: 'Now with photos' } }, { ifMatch: current })).status).toBe(200);
      const farmPhoto = await createMediaAsset(t.db, { businessId: business.id, regionId, uploadedBy: owner.id });
      const resubmit = await c.post(`/v1/businesses/${business.id}/submit-verification`, { evidenceMediaIds: [farmPhoto.id], producerType: 'FARM' }, { idempotencyKey: true });
      expect(resubmit.body.data.status).toBe('PENDING_REVIEW');
      const versions = await t.db.query(`SELECT submission_version, status FROM business_verifications WHERE business_id = $1 ORDER BY submission_version`, [business.id]);
      expect(versions).toEqual([
        { submission_version: 1, status: 'NEEDS_INFORMATION' },
        { submission_version: 2, status: 'SUBMITTED' },
      ]);
    });

    it('only members with business.verification.submit may submit; others are 403/404', async () => {
      const w = await createMerchantWorld(t.db, { status: 'DRAFT' });
      const mgr = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: mgr.id, role: 'MANAGER', allBranches: true, permissions: ['business.profile.write'] });
      const mc = await t.client().actAs(mgr.id);
      expect((await mc.post(`/v1/businesses/${w.businessId}/submit-verification`, { evidenceMediaIds: [], producerType: 'X' }, { idempotencyKey: true })).status).toBe(403);
      expect((await mc.get(`/v1/businesses/${w.businessId}/verifications`)).status).toBe(403);
      const stranger = await t.client().actAs((await createUser(t.db)).id);
      expect((await stranger.post(`/v1/businesses/${w.businessId}/submit-verification`, { evidenceMediaIds: [], producerType: 'X' }, { idempotencyKey: true })).status).toBe(404);
      const bad = await (await t.client().actAs(w.owner.id)).post(
        `/v1/businesses/${w.businessId}/submit-verification`,
        { evidenceMediaIds: ['not-a-uuid'], producerType: 'X' },
        { idempotencyKey: true },
      );
      expect(bad.status).toBe(400);
    });

    it('suspension blocks operational access but preserves members, branches and existing records', async () => {
      const w = await createMerchantWorld(t.db);
      const access = t.app.get(AccessService);
      const before = await access.requireBusiness(actorFor(w.owner.id), w.businessId, 'checkout.create', { branchId: w.branchId });
      expect(() => access.requireOperational(before)).not.toThrow();
      const checkout = await t.db.one(
        `INSERT INTO checkouts(region_id, business_id, branch_id, source, status) VALUES ($1,$2,$3,'IN_STORE','OPEN') RETURNING id`,
        [w.regionId, w.businessId, w.branchId],
      );
      const admin = await createUser(t.db);
      await addRegionMember(t.db, { regionId: w.regionId, userId: admin.id });
      const ac = await t.client().actAs(admin.id);
      expect((await ac.post(`/v1/admin/regions/${w.regionId}/businesses/${w.businessId}/suspend`, { reason: 'Policy review' }, { idempotencyKey: true })).status).toBe(201);
      const after = await access.requireBusiness(actorFor(w.owner.id), w.businessId, 'checkout.create', { branchId: w.branchId });
      expect(() => access.requireOperational(after)).toThrow(expect.objectContaining({ code: 'BUSINESS_NOT_OPERATIONAL' }));
      expect((await t.db.one(`SELECT status FROM checkouts WHERE id = $1`, [checkout.id])).status).toBe('OPEN');
      expect((await t.db.one(`SELECT count(*)::int AS n FROM branches WHERE business_id = $1`, [w.businessId])).n).toBe(1);
      expect((await t.db.one(`SELECT count(*)::int AS n FROM business_memberships WHERE business_id = $1 AND status = 'ACTIVE'`, [w.businessId])).n).toBe(1);
      expect((await t.client().get(`/v1/businesses/${w.businessId}/branches`)).status).toBe(404);
      const oc = await t.client().actAs(w.owner.id);
      expect((await oc.get(`/v1/businesses/${w.businessId}/management/branches`)).body.data).toHaveLength(1);
    });
  });

  describe('branches, hours and exceptions', () => {
    it('creates permanent branches with timezone-aware hours and validates temporary windows', async () => {
      const w = await createMerchantWorld(t.db);
      const c = await t.client().actAs(w.owner.id);
      const path = `/v1/businesses/${w.businessId}/branches`;
      const res = await c.post(path, branchInput({ name: 'Evening stall', hours: [{ weekday: 5, opensLocal: '18:00', closesLocal: '02:00', closesNextDay: true }] }), { idempotencyKey: true });
      expect(res.status).toBe(201);
      expect(res.headers.etag).toBe('"1"');
      expect(res.body.data).toMatchObject({
        businessId: w.businessId,
        name: 'Evening stall',
        kind: 'PERMANENT',
        coordinates: { latitude: 23.1352, longitude: 53.7745 },
        timezone: 'Asia/Dubai',
        hours: [{ weekday: 5, opensLocal: '18:00', closesLocal: '02:00', closesNextDay: true }],
        status: 'ACTIVE',
        version: 1,
      });
      expect(typeof res.body.data.isOpenNow).toBe('boolean');
      const row = await t.db.one(`SELECT region_id FROM branches WHERE id = $1`, [res.body.data.id]);
      expect(row.region_id).toBe(w.regionId);

      const noWindow = await c.post(path, branchInput({ kind: 'TEMPORARY' }), { idempotencyKey: true });
      expect(noWindow.status).toBe(400);
      expect(noWindow.body.error.details).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'temporary_window_required' })]));
      const past = await c.post(
        path,
        branchInput({ kind: 'TEMPORARY', validFrom: '2025-01-01T00:00:00Z', validUntil: '2025-01-05T00:00:00Z' }),
        { idempotencyKey: true },
      );
      expect(past.status).toBe(422);
      const inverted = await c.post(path, branchInput({ kind: 'TEMPORARY', validFrom: '2030-01-05T00:00:00Z', validUntil: '2030-01-01T00:00:00Z' }), { idempotencyKey: true });
      expect(inverted.status).toBe(400);
      expect((await c.post(path, branchInput({ timezone: 'Mars/Olympus' }), { idempotencyKey: true })).status).toBe(400);
      const overlap = await c.post(
        path,
        branchInput({ hours: [{ weekday: 1, opensLocal: '09:00', closesLocal: '12:00', closesNextDay: false }, { weekday: 1, opensLocal: '11:00', closesLocal: '14:00', closesNextDay: false }] }),
        { idempotencyKey: true },
      );
      expect(overlap.status).toBe(400);
      expect((await c.post(path, branchInput({ regionId: crypto.randomUUID() }), { idempotencyKey: true })).status).toBe(400);
      const temp = await c.post(
        path,
        branchInput({ kind: 'TEMPORARY', name: 'Festival stall', validFrom: new Date(Date.now() - 86_400_000).toISOString(), validUntil: new Date(Date.now() + 5 * 86_400_000).toISOString() }),
        { idempotencyKey: true },
      );
      expect(temp.status).toBe(201);
      expect(temp.body.data.validUntil).toEqual(expect.any(String));
      expect(temp.body.data.isOpenNow).toBe(true);
    });

    it('lists only ACTIVE, currently valid branches publicly; management sees all within scope', async () => {
      const w = await createMerchantWorld(t.db);
      await createBranch(t.db, { businessId: w.businessId, regionId: w.regionId, name: 'Hidden', status: 'HIDDEN' });
      await createBranch(t.db, { businessId: w.businessId, regionId: w.regionId, name: 'Expired', kind: 'TEMPORARY', validFrom: new Date('2025-01-01'), validUntil: new Date('2025-02-01') });
      await createBranch(t.db, { businessId: w.businessId, regionId: w.regionId, name: 'Future', kind: 'TEMPORARY', validFrom: new Date(Date.now() + 86_400_000), validUntil: new Date(Date.now() + 9 * 86_400_000) });
      const pub = await t.client().get(`/v1/businesses/${w.businessId}/branches`);
      expect(pub.status).toBe(200);
      expect(pub.body.data.map((b: { name: string }) => b.name)).toEqual(['Main stall']);
      expect(pub.body.data[0].hours).toHaveLength(7);
      expect(pub.body.page).toEqual({ nextCursor: null });

      const owner = await t.client().actAs(w.owner.id);
      const managed = await owner.get(`/v1/businesses/${w.businessId}/management/branches?limit=2`);
      expect(managed.body.data).toHaveLength(2);
      const rest = await owner.get(`/v1/businesses/${w.businessId}/management/branches?limit=2&cursor=${managed.body.page.nextCursor}`);
      expect([...managed.body.data, ...rest.body.data].map((b: { name: string }) => b.name).sort()).toEqual(['Expired', 'Future', 'Hidden', 'Main stall']);
      expect((await owner.get(`/v1/businesses/${w.businessId}/management/branches?cursor=garbage`)).status).toBe(400);

      const staff = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: staff.id, role: 'STAFF', branchIds: [w.branchId] });
      const sc = await t.client().actAs(staff.id);
      const scoped = await sc.get(`/v1/businesses/${w.businessId}/management/branches`);
      expect(scoped.body.data.map((b: { id: string }) => b.id)).toEqual([w.branchId]);
    });

    it('updates with If-Match, branch scope and cross-business isolation', async () => {
      const w = await createMerchantWorld(t.db);
      const second = await createBranch(t.db, { businessId: w.businessId, regionId: w.regionId, name: 'Second stall' });
      const mgr = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: mgr.id, role: 'MANAGER', permissions: ['branches.write'], branchIds: [w.branchId] });
      const mc = await t.client().actAs(mgr.id);
      const path = `/v1/businesses/${w.businessId}/branches/${w.branchId}`;
      expect((await mc.patch(path, branchInput({ name: 'Renamed' }))).body.error.code).toBe('IF_MATCH_REQUIRED');
      const ok = await mc.patch(path, branchInput({ name: 'Renamed', status: 'HIDDEN' }), { ifMatch: 1 });
      expect(ok.status).toBe(200);
      expect(ok.body.data).toMatchObject({ name: 'Renamed', status: 'HIDDEN', version: 2 });
      expect(ok.headers.etag).toBe('"2"');
      expect((await mc.patch(path, branchInput({ name: 'Stale' }), { ifMatch: 1 })).status).toBe(412);
      expect((await mc.patch(`/v1/businesses/${w.businessId}/branches/${second.id}`, branchInput(), { ifMatch: 1 })).status).toBe(403);
      expect((await mc.post(`/v1/businesses/${w.businessId}/branches`, branchInput(), { idempotencyKey: true })).status).toBe(403);
      const other = await createMerchantWorld(t.db);
      const oc = await t.client().actAs(other.owner.id);
      expect((await oc.patch(path, branchInput(), { ifMatch: 2 })).status).toBe(404);
      // A branch id of another business under the caller's own business is not found.
      expect((await oc.patch(`/v1/businesses/${other.businessId}/branches/${w.branchId}`, branchInput(), { ifMatch: 2 })).status).toBe(404);
      const audit = await t.db.one(`SELECT count(*)::int AS n FROM audit_events WHERE action = 'branch.updated' AND resource_id = $1`, [w.branchId]);
      expect(audit.n).toBe(1);
    });

    it('sets local-date closures/overrides (upsert) and reflects them in isOpenNow', async () => {
      const w = await createMerchantWorld(t.db);
      const c = await t.client().actAs(w.owner.id);
      const created = await c.post(`/v1/businesses/${w.businessId}/branches`, branchInput({ name: 'Always open' }), { idempotencyKey: true });
      const branchId = created.body.data.id;
      expect(created.body.data.isOpenNow).toBe(true);
      const today = localParts(new Date(), 'Asia/Dubai').date;
      const path = `/v1/businesses/${w.businessId}/branches/${branchId}/exceptions`;
      const closed = await c.post(path, { localDate: today, closed: true, intervals: [], reason: 'Family event' }, { idempotencyKey: true });
      expect(closed.status).toBe(201);
      expect(closed.body.data).toEqual({ accepted: true, reference: expect.any(String) });
      const list = await t.client().get(`/v1/businesses/${w.businessId}/branches`);
      expect(list.body.data.find((b: { id: string }) => b.id === branchId).isOpenNow).toBe(false);

      const override = await c.post(path, { localDate: today, closed: false, intervals: [{ opensLocal: '00:00', closesLocal: '00:00', closesNextDay: true }] }, { idempotencyKey: true });
      expect(override.status).toBe(201);
      expect(override.body.data.reference).toBe(closed.body.data.reference);
      const rows = await t.db.query(`SELECT closed FROM branch_exceptions WHERE branch_id = $1`, [branchId]);
      expect(rows).toEqual([{ closed: false }]);

      expect((await c.post(path, { localDate: today, closed: true, intervals: [{ opensLocal: '09:00', closesLocal: '10:00', closesNextDay: false }] }, { idempotencyKey: true })).status).toBe(400);
      expect((await c.post(path, { localDate: today, closed: false, intervals: [] }, { idempotencyKey: true })).status).toBe(400);
      expect((await c.post(path, { localDate: '2020-01-01', closed: true, intervals: [] }, { idempotencyKey: true })).status).toBe(422);
      expect((await c.post(path, { localDate: '2030-02-30', closed: true, intervals: [] }, { idempotencyKey: true })).status).toBe(400);
      const other = await createMerchantWorld(t.db);
      const oc = await t.client().actAs(other.owner.id);
      expect((await oc.post(path, { localDate: today, closed: true, intervals: [] }, { idempotencyKey: true })).status).toBe(404);
    });

    it('a member of business A cannot manage branches of business B in the same region', async () => {
      const region = await createRegion(t.db);
      const ownerA = await createUser(t.db);
      const a = await createBusiness(t.db, { ownerId: ownerA.id, regionId: region.id });
      const b = await createMerchantWorld(t.db, { regionId: region.id });
      const ca = await t.client().actAs(ownerA.id);
      expect((await ca.get(`/v1/businesses/${b.businessId}/management/branches`)).status).toBe(404);
      expect((await ca.post(`/v1/businesses/${b.businessId}/branches`, branchInput(), { idempotencyKey: true })).status).toBe(404);
      expect((await ca.get(`/v1/businesses/${a.id}/management/branches`)).status).toBe(200);
    });
  });
});
