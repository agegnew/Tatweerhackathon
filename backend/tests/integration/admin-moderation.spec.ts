import { createTestApp, TestApp } from '../support/harness';
import { addMember, addRegionMember, createMerchantWorld, createRegion, createUser } from '../support/factories/identity';
import { createPost, createReview, outboxEvents } from '../support/factories/merchant';
import { createMediaAsset } from '../support/factories/media';
import { ModerationService } from '../../src/features/moderation/moderation.service';

describe('BE-035 region-scoped administration and moderation', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  /** A DRAFT business in its own region submitted for review, with an assigned community admin. */
  async function pendingWorld() {
    const w = await createMerchantWorld(t.db, { status: 'DRAFT' });
    const owner = await t.client().actAs(w.owner.id);
    const evidence = [(await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id, kind: 'DOCUMENT' })).id];
    const submit = await owner.post(`/v1/businesses/${w.businessId}/submit-verification`, { evidenceMediaIds: evidence, producerType: 'HOME', notes: 'private' }, { idempotencyKey: true });
    expect(submit.status).toBe(201);
    const admin = await createUser(t.db);
    await addRegionMember(t.db, { regionId: w.regionId, userId: admin.id });
    return { ...w, owner, evidence, admin: await t.client().actAs(admin.id), adminId: admin.id };
  }

  describe('verification review', () => {
    it('lists the regional queue with evidence and reads one submission, scoped to the region', async () => {
      const w = await pendingWorld();
      const other = await pendingWorld();
      const queue = await w.admin.get(`/v1/admin/regions/${w.regionId}/verifications`);
      expect(queue.status).toBe(200);
      expect(queue.body.data).toHaveLength(1);
      const item = queue.body.data[0];
      expect(item).toMatchObject({ businessId: w.businessId, status: 'SUBMITTED', evidenceMediaIds: w.evidence, business: { id: w.businessId, status: 'PENDING_REVIEW' } });
      const one = await w.admin.get(`/v1/admin/regions/${w.regionId}/verifications/${item.id}`);
      expect(one.status).toBe(200);
      expect(one.body.data.evidenceMediaIds).toEqual(w.evidence);
      expect(JSON.stringify(one.body)).not.toContain('private');

      // Region B's admin cannot read region A by editing the URL in either position.
      expect((await other.admin.get(`/v1/admin/regions/${w.regionId}/verifications`)).status).toBe(404);
      expect((await other.admin.get(`/v1/admin/regions/${other.regionId}/verifications/${item.id}`)).status).toBe(404);
      // Merchants (even of a business in that region) are not administrators.
      expect((await w.owner.get(`/v1/admin/regions/${w.regionId}/verifications`)).status).toBe(404);
      const analyst = await createUser(t.db);
      await addRegionMember(t.db, { regionId: w.regionId, userId: analyst.id, role: 'ANALYST' });
      expect((await (await t.client().actAs(analyst.id)).get(`/v1/admin/regions/${w.regionId}/verifications`)).status).toBe(403);
      // Evidence never appears in public projections.
      expect(JSON.stringify((await t.client().get(`/v1/businesses/${w.businessId}`)).body)).not.toContain(w.evidence[0]);
    });

    it('decides only within the assigned region, with a reason, audit and business.verified event', async () => {
      const w = await pendingWorld();
      const other = await pendingWorld();
      const path = (region: string, business: string) => `/v1/admin/regions/${region}/businesses/${business}/verification`;
      const body = { decision: 'APPROVED', reason: 'Documents verified' };
      expect((await other.admin.post(path(w.regionId, w.businessId), body, { idempotencyKey: true })).status).toBe(404);
      expect((await other.admin.post(path(other.regionId, w.businessId), body, { idempotencyKey: true })).status).toBe(404);
      expect((await w.admin.post(path(w.regionId, w.businessId), { decision: 'APPROVED', reason: 'ok' }, { idempotencyKey: true })).status).toBe(400);
      expect((await w.admin.post(path(w.regionId, w.businessId), { decision: 'APPROVED' }, { idempotencyKey: true })).status).toBe(400);
      expect((await w.admin.post(path(w.regionId, w.businessId), { ...body, ownerUserId: w.adminId }, { idempotencyKey: true })).status).toBe(400);

      const res = await w.admin.post(path(w.regionId, w.businessId), body, { idempotencyKey: true });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ id: w.businessId, status: 'VERIFIED' });
      expect((await w.admin.post(path(w.regionId, w.businessId), body, { idempotencyKey: true })).status).toBe(409);
      const v = await t.db.one(`SELECT status, reviewed_by, reason FROM business_verifications WHERE business_id = $1`, [w.businessId]);
      expect(v).toEqual({ status: 'APPROVED', reviewed_by: w.adminId, reason: 'Documents verified' });
      expect(await outboxEvents(t.db, w.businessId)).toEqual([
        { event_type: 'business.verified', aggregate_type: 'business', payload: { businessId: w.businessId, regionId: w.regionId } },
      ]);
      const owner = await t.db.one(`SELECT owner_user_id FROM businesses WHERE id = $1`, [w.businessId]);
      expect(owner.owner_user_id).toBe(w.owner.userId);
      expect((await other.admin.get(`/v1/businesses/${w.businessId}`)).status).toBe(200);
    });

    it('an administrator affiliated with the business cannot decide, suspend or reinstate it', async () => {
      const w = await pendingWorld();
      // The admin is also staff of the business.
      await addMember(t.db, { businessId: w.businessId, userId: w.adminId, role: 'STAFF', allBranches: true });
      const decide = await w.admin.post(`/v1/admin/regions/${w.regionId}/businesses/${w.businessId}/verification`, { decision: 'APPROVED', reason: 'Looks fine to me' }, { idempotencyKey: true });
      expect(decide.status).toBe(403);
      expect(decide.body.error.code).toBe('CONFLICT_OF_INTEREST');
      // An owner who is also a regional admin cannot self-verify either.
      await addRegionMember(t.db, { regionId: w.regionId, userId: w.owner.userId! });
      const self = await w.owner.post(`/v1/admin/regions/${w.regionId}/businesses/${w.businessId}/verification`, { decision: 'APPROVED', reason: 'My own shop' }, { idempotencyKey: true });
      expect(self.status).toBe(403);
      expect((await t.db.one(`SELECT status FROM businesses WHERE id = $1`, [w.businessId])).status).toBe('PENDING_REVIEW');

      const independent = await createUser(t.db);
      await addRegionMember(t.db, { regionId: w.regionId, userId: independent.id });
      const ic = await t.client().actAs(independent.id);
      expect((await ic.post(`/v1/admin/regions/${w.regionId}/businesses/${w.businessId}/verification`, { decision: 'APPROVED', reason: 'Independent review' }, { idempotencyKey: true })).status).toBe(201);
      expect((await w.admin.post(`/v1/admin/regions/${w.regionId}/businesses/${w.businessId}/suspend`, { reason: 'Conflicted suspend' }, { idempotencyKey: true })).status).toBe(403);
      expect((await ic.post(`/v1/admin/regions/${w.regionId}/businesses/${w.businessId}/suspend`, { reason: 'Complaint received' }, { idempotencyKey: true })).status).toBe(201);
      expect((await w.admin.post(`/v1/admin/regions/${w.regionId}/businesses/${w.businessId}/reinstate`, { reason: 'Conflicted reinstate' }, { idempotencyKey: true })).status).toBe(403);
    });

    it('concurrent decisions by two administrators apply exactly once', async () => {
      const w = await pendingWorld();
      const second = await createUser(t.db);
      await addRegionMember(t.db, { regionId: w.regionId, userId: second.id, role: 'REVIEWER' });
      const sc = await t.client().actAs(second.id);
      const path = `/v1/admin/regions/${w.regionId}/businesses/${w.businessId}/verification`;
      const [a, b] = await Promise.all([
        w.admin.post(path, { decision: 'APPROVED', reason: 'Approve it' }, { idempotencyKey: true }),
        sc.post(path, { decision: 'REJECTED', reason: 'Reject it' }, { idempotencyKey: true }),
      ]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      const decided = await t.db.query(`SELECT status FROM business_verifications WHERE business_id = $1`, [w.businessId]);
      expect(decided).toHaveLength(1);
      expect(['APPROVED', 'REJECTED']).toContain(decided[0].status);
    });

    it('suspension and reinstatement require the suspend permission, a prior state and a reason', async () => {
      const w = await createMerchantWorld(t.db);
      const reviewer = await createUser(t.db);
      await addRegionMember(t.db, { regionId: w.regionId, userId: reviewer.id, role: 'REVIEWER' });
      const rc = await t.client().actAs(reviewer.id);
      const base = `/v1/admin/regions/${w.regionId}/businesses/${w.businessId}`;
      expect((await rc.post(`${base}/suspend`, { reason: 'Not my permission' }, { idempotencyKey: true })).status).toBe(403);
      const admin = await createUser(t.db);
      await addRegionMember(t.db, { regionId: w.regionId, userId: admin.id });
      const ac = await t.client().actAs(admin.id);
      expect((await ac.post(`${base}/reinstate`, { reason: 'Not suspended' }, { idempotencyKey: true })).status).toBe(409);
      expect((await ac.post(`${base}/suspend`, { reason: '' }, { idempotencyKey: true })).status).toBe(400);
      expect((await ac.post(`${base}/suspend`, { reason: 'Repeated complaints' }, { idempotencyKey: true })).status).toBe(201);
      expect((await ac.post(`${base}/suspend`, { reason: 'Again' }, { idempotencyKey: true })).status).toBe(409);
      // Fixture business has no approved verification record: reinstatement requires an eligibility review.
      const ineligible = await ac.post(`${base}/reinstate`, { reason: 'Back online' }, { idempotencyKey: true });
      expect(ineligible.status).toBe(422);
      expect(ineligible.body.error.code).toBe('INELIGIBLE');
      const draft = await createMerchantWorld(t.db, { regionId: w.regionId, status: 'DRAFT' });
      expect((await ac.post(`/v1/admin/regions/${w.regionId}/businesses/${draft.businessId}/suspend`, { reason: 'Draft' }, { idempotencyKey: true })).status).toBe(409);
    });

    it('administrators cannot edit merchant profiles, memberships, catalog or ownership', async () => {
      const w = await createMerchantWorld(t.db);
      const admin = await createUser(t.db);
      await addRegionMember(t.db, { regionId: w.regionId, userId: admin.id });
      const ac = await t.client().actAs(admin.id);
      expect((await ac.patch(`/v1/businesses/${w.businessId}`, { name: { en: 'Admin rename' } }, { ifMatch: 1 })).status).toBe(404);
      const m = await t.db.one(`SELECT id FROM business_memberships WHERE business_id = $1`, [w.businessId]);
      expect((await ac.patch(`/v1/businesses/${w.businessId}/memberships/${m.id}`, { status: 'REVOKED' })).status).toBe(404);
      expect((await ac.get(`/v1/businesses/${w.businessId}/management`)).status).toBe(404);
      expect((await ac.post(`/v1/admin/regions/${w.regionId}/businesses/${w.businessId}/suspend`, { reason: 'Valid reason', priceMinor: 1 }, { idempotencyKey: true })).status).toBe(400);
      const row = await t.db.one(`SELECT owner_user_id, name_en FROM businesses WHERE id = $1`, [w.businessId]);
      expect(row.owner_user_id).toBe(w.owner.id);
    });

    it('lists the redacted region audit trail for auditors of that region only', async () => {
      const w = await pendingWorld();
      await w.admin.post(`/v1/admin/regions/${w.regionId}/businesses/${w.businessId}/verification`, { decision: 'REJECTED', reason: 'Missing licence' }, { idempotencyKey: true });
      const other = await pendingWorld();
      const res = await w.admin.get(`/v1/admin/regions/${w.regionId}/audit`);
      expect(res.status).toBe(200);
      const decided = res.body.data.find((e: { action: string }) => e.action === 'business.verification.decided');
      expect(decided).toMatchObject({ resourceType: 'business_verification', actorId: w.adminId, reason: 'Missing licence', detail: { decision: 'REJECTED' } });
      // Staff are named in the region's activity.
      expect(typeof decided.actorName).toBe('string');
      expect(decided.occurredAt).toEqual(expect.any(String));
      const ids = res.body.data.map((e: { resourceId?: string }) => e.resourceId);
      expect(ids).not.toContain(other.businessId);
      expect((await other.admin.get(`/v1/admin/regions/${w.regionId}/audit`)).status).toBe(404);
      const reviewer = await createUser(t.db);
      await addRegionMember(t.db, { regionId: w.regionId, userId: reviewer.id, role: 'REVIEWER' });
      expect((await (await t.client().actAs(reviewer.id)).get(`/v1/admin/regions/${w.regionId}/audit`)).status).toBe(403);
      const page = await w.admin.get(`/v1/admin/regions/${w.regionId}/audit?limit=1`);
      expect(page.body.data).toHaveLength(1);
      const next = await w.admin.get(`/v1/admin/regions/${w.regionId}/audit?limit=1&cursor=${page.body.page.nextCursor}`);
      expect(next.body.data[0].id).not.toBe(page.body.data[0].id);
    });
  });

  describe('content reports and moderation', () => {
    async function moderationWorld() {
      const w = await createMerchantWorld(t.db);
      const admin = await createUser(t.db);
      await addRegionMember(t.db, { regionId: w.regionId, userId: admin.id, role: 'REVIEWER' });
      const review = await createReview(t.db, { businessId: w.businessId, branchId: w.branchId, regionId: w.regionId, rating: 1 });
      return { ...w, review, admin: await t.client().actAs(admin.id), adminId: admin.id, ownerClient: await t.client().actAs(w.owner.id) };
    }

    it('accepts reports on visible content only, deduplicates and never hides by itself', async () => {
      const w = await moderationWorld();
      const reporter = await t.client().actAs((await createUser(t.db)).id);
      const res = await reporter.post('/v1/reports', { resourceType: 'BUSINESS', resourceId: w.businessId, reason: 'Misleading claims' }, { idempotencyKey: true });
      expect(res.status).toBe(201);
      expect(res.body.data).toEqual({ accepted: true, reference: expect.any(String) });
      const dup = await reporter.post('/v1/reports', { resourceType: 'BUSINESS', resourceId: w.businessId, reason: 'Still misleading' }, { idempotencyKey: true });
      expect(dup.body.data.reference).toBe(res.body.data.reference);
      const row = await t.db.one(`SELECT region_id, business_id, status, content_snapshot FROM moderation_reports WHERE id = $1`, [res.body.data.reference]);
      expect(row).toMatchObject({ region_id: w.regionId, business_id: w.businessId, status: 'OPEN' });
      expect(row.content_snapshot.title).toBe('Synthetic Dates Stall (demo)');
      expect((await t.db.one(`SELECT status FROM businesses WHERE id = $1`, [w.businessId])).status).toBe('VERIFIED');

      const draft = await createMerchantWorld(t.db, { regionId: w.regionId, status: 'DRAFT' });
      expect((await reporter.post('/v1/reports', { resourceType: 'BUSINESS', resourceId: draft.businessId, reason: 'Hidden draft' }, { idempotencyKey: true })).status).toBe(404);
      const hiddenPost = await createPost(t.db, { businessId: w.businessId, regionId: w.regionId, status: 'HIDDEN' });
      expect((await reporter.post('/v1/reports', { resourceType: 'POST', resourceId: hiddenPost.id, reason: 'Spam post' }, { idempotencyKey: true })).status).toBe(404);
      const post = await createPost(t.db, { businessId: w.businessId, regionId: w.regionId });
      expect((await reporter.post('/v1/reports', { resourceType: 'POST', resourceId: post.id, reason: 'Spam post' }, { idempotencyKey: true })).status).toBe(201);
      expect((await reporter.post('/v1/reports', { resourceType: 'ORDER', resourceId: post.id, reason: 'Nope' }, { idempotencyKey: true })).status).toBe(400);
      expect((await reporter.post('/v1/reports', { resourceType: 'POST', resourceId: post.id, reason: 'Spam', regionId: w.regionId }, { idempotencyKey: true })).status).toBe(400);
      const guest = await t.client().asGuest();
      expect((await guest.post('/v1/reports', { resourceType: 'POST', resourceId: post.id, reason: 'Spam post' }, { idempotencyKey: true })).status).toBe(401);
    });

    it('an owner reporting a negative review only queues it; an independent moderator decides under policy', async () => {
      const w = await moderationWorld();
      const report = await w.ownerClient.post('/v1/reports', { resourceType: 'REVIEW', resourceId: w.review.reviewId, reason: 'This review hurts our sales' }, { idempotencyKey: true });
      expect(report.status).toBe(201);
      const reportId = report.body.data.reference;
      expect((await t.db.one(`SELECT status FROM reviews WHERE id = $1`, [w.review.reviewId])).status).toBe('PUBLISHED');

      // The owner has no moderation access at all.
      expect((await w.ownerClient.get(`/v1/admin/regions/${w.regionId}/moderation`)).status).toBe(404);
      expect((await w.ownerClient.post(`/v1/admin/regions/${w.regionId}/moderation/${reportId}/decision`, { action: 'HIDE', reason: 'Owner wants it gone' }, { idempotencyKey: true })).status).toBe(404);

      const queue = await w.admin.get(`/v1/admin/regions/${w.regionId}/moderation`);
      expect(queue.status).toBe(200);
      const item = queue.body.data.find((r: { id: string }) => r.id === reportId);
      expect(item).toMatchObject({ resourceType: 'REVIEW', resourceId: w.review.reviewId, status: 'OPEN', contentSnapshot: { title: 'Rating 1/5', text: expect.stringContaining('dates were dry') } });

      // A moderator affiliated with the business is conflicted.
      const conflicted = await createUser(t.db);
      await addRegionMember(t.db, { regionId: w.regionId, userId: conflicted.id });
      await addMember(t.db, { businessId: w.businessId, userId: conflicted.id, role: 'STAFF', allBranches: true });
      const cc = await t.client().actAs(conflicted.id);
      const blocked = await cc.post(`/v1/admin/regions/${w.regionId}/moderation/${reportId}/decision`, { action: 'HIDE', reason: 'Policy 4.2 harassment' }, { idempotencyKey: true });
      expect(blocked.status).toBe(403);
      expect(blocked.body.error.code).toBe('CONFLICT_OF_INTEREST');

      expect((await w.admin.post(`/v1/admin/regions/${w.regionId}/moderation/${reportId}/decision`, { action: 'DISMISS', reason: 'no' }, { idempotencyKey: true })).status).toBe(400);
      const dismiss = await w.admin.post(
        `/v1/admin/regions/${w.regionId}/moderation/${reportId}/decision`,
        { action: 'DISMISS', reason: 'Honest customer criticism; no policy violation' },
        { idempotencyKey: true },
      );
      expect(dismiss.status).toBe(201);
      expect(dismiss.body.data).toEqual({ accepted: true, reference: expect.any(String) });
      expect((await t.db.one(`SELECT status FROM reviews WHERE id = $1`, [w.review.reviewId])).status).toBe('PUBLISHED');
      const kase = await w.admin.get(`/v1/admin/regions/${w.regionId}/moderation/${reportId}`);
      expect(kase.body.data).toMatchObject({ status: 'DISMISSED', decision: 'DISMISS: Honest customer criticism; no policy violation' });
      expect(await outboxEvents(t.db, reportId)).toEqual([
        {
          event_type: 'moderation.decided',
          aggregate_type: 'moderation_report',
          payload: { reportId, resourceType: 'REVIEW', resourceId: w.review.reviewId, decision: 'DISMISS', regionId: w.regionId },
        },
      ]);
      // As the reporter, the owner may appeal the dismissal; the review stays published unless policy says otherwise.
      const appeal = await t.app.get(ModerationService).appeal(w.owner.id, reportId, 'Please look again');
      expect(appeal.status).toBe('APPEALED');
      const again = await w.admin.post(
        `/v1/admin/regions/${w.regionId}/moderation/${reportId}/decision`,
        { action: 'DISMISS', reason: 'Upheld: criticism is within policy' },
        { idempotencyKey: true },
      );
      expect(again.status).toBe(201);
      expect((await t.db.one(`SELECT status FROM reviews WHERE id = $1`, [w.review.reviewId])).status).toBe('PUBLISHED');
    });

    it('hide → appeal → restore keeps full decision history, audit and events', async () => {
      const w = await moderationWorld();
      const post = await createPost(t.db, { businessId: w.businessId, regionId: w.regionId });
      const reporterUser = await createUser(t.db);
      const reporter = await t.client().actAs(reporterUser.id);
      const reportId = (await reporter.post('/v1/reports', { resourceType: 'POST', resourceId: post.id, reason: 'Contains a phone number of a customer' }, { idempotencyKey: true })).body.data.reference;
      const decide = (action: string, reason: string) =>
        w.admin.post(`/v1/admin/regions/${w.regionId}/moderation/${reportId}/decision`, { action, reason }, { idempotencyKey: true });

      expect((await decide('RESTORE', 'Nothing hidden yet')).status).toBe(409);
      expect((await decide('HIDE', 'Policy 3.1: personal data of a third party')).status).toBe(201);
      expect((await decide('DISMISS', 'Cannot dismiss hidden content')).status).toBe(409);
      expect((await decide('HIDE', 'Already hidden')).status).toBe(409);

      const service = t.app.get(ModerationService);
      await expect(service.appeal(reporterUser.id, reportId, 'I agree with the hide')).rejects.toMatchObject({ status: 409 });
      await expect(service.appeal((await createUser(t.db)).id, reportId, 'Not a party')).rejects.toMatchObject({ status: 404 });
      expect((await service.appeal(w.owner.id, reportId, 'The number is our own shop line')).status).toBe('APPEALED');
      const queue = await w.admin.get(`/v1/admin/regions/${w.regionId}/moderation`);
      expect(queue.body.data.find((r: { id: string }) => r.id === reportId).status).toBe('APPEALED');

      expect((await decide('RESTORE', 'Appeal upheld: business phone, not personal data')).status).toBe(201);
      const kase = await w.admin.get(`/v1/admin/regions/${w.regionId}/moderation/${reportId}`);
      expect(kase.body.data.status).toBe('REVIEWED');
      expect(kase.body.data.decision).toMatch(/^RESTORE: Appeal upheld/);

      const history = await service.history(w.regionId, reportId);
      expect(history.map((h) => `${h.kind}:${h.action ?? '-'}:${h.from_status}->${h.to_status}`)).toEqual([
        'DECISION:HIDE:OPEN->ACTIONED',
        'APPEAL:-:ACTIONED->APPEALED',
        'DECISION:RESTORE:APPEALED->REVIEWED',
      ]);
      const events = await outboxEvents(t.db, reportId);
      expect(events.map((e) => e.payload.decision)).toEqual(['HIDE', 'RESTORE']);
      const audit = await t.db.query(`SELECT action, reason FROM audit_events WHERE resource_id = $1 ORDER BY occurred_at`, [reportId]);
      expect(audit.map((a) => a.action)).toEqual(['moderation.decided', 'moderation.appealed', 'moderation.decided']);
      expect(audit.every((a) => !!a.reason)).toBe(true);
    });

    it('moderation is region-scoped: other regions see 404, reporters cannot decide their own report', async () => {
      const w = await moderationWorld();
      const otherRegion = await createRegion(t.db);
      const outsider = await createUser(t.db);
      await addRegionMember(t.db, { regionId: otherRegion.id, userId: outsider.id });
      const oc = await t.client().actAs(outsider.id);
      const reportId = (await oc.post('/v1/reports', { resourceType: 'BUSINESS', resourceId: w.businessId, reason: 'Fake business' }, { idempotencyKey: true })).body.data.reference;
      expect((await oc.get(`/v1/admin/regions/${w.regionId}/moderation`)).status).toBe(404);
      expect((await oc.get(`/v1/admin/regions/${otherRegion.id}/moderation/${reportId}`)).status).toBe(404);
      expect((await oc.post(`/v1/admin/regions/${otherRegion.id}/moderation/${reportId}/decision`, { action: 'HIDE', reason: 'Region hop' }, { idempotencyKey: true })).status).toBe(404);
      const otherQueue = await oc.get(`/v1/admin/regions/${otherRegion.id}/moderation`);
      expect(otherQueue.body.data).toEqual([]);

      // A moderator who filed the report cannot decide it.
      await addRegionMember(t.db, { regionId: w.regionId, userId: outsider.id });
      const own = await oc.post(`/v1/admin/regions/${w.regionId}/moderation/${reportId}/decision`, { action: 'HIDE', reason: 'My own report' }, { idempotencyKey: true });
      expect(own.status).toBe(403);
      const analyst = await createUser(t.db);
      await addRegionMember(t.db, { regionId: w.regionId, userId: analyst.id, role: 'ANALYST' });
      expect((await (await t.client().actAs(analyst.id)).get(`/v1/admin/regions/${w.regionId}/moderation`)).status).toBe(403);
    });
  });
});
