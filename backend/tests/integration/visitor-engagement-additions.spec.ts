import { createTestApp, TestApp } from '../support/harness';
import { addMember, createMerchantWorld, createUser } from '../support/factories/identity';
import { createReview } from '../support/factories/merchant';
import { createCustomer, createLoyaltyWorld, createStaff } from '../support/factories/loyalty';
import { contractProblems } from '../support/contract';
import { localDateOf } from '../../src/features/discovery/time-zone';

/**
 * backend-A additions for visitor engagement (specs/_backend-additions.md): A5 inbox unread count, read-all and
 * sender; A6 follow status; A7 reply notification; A8 merchant review inbox; A9 own visit check-in.
 */
describe('Visitor engagement additions (A5-A9)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  /** A delivered (or other status) in-app notice, created directly (delivery is covered by notifications.spec). */
  async function notice(
    userId: string,
    opts: { kind: 'TRANSACTIONAL' | 'MARKETING'; title: string; businessId?: string; regionId?: string; status?: string; minutesAgo?: number },
  ) {
    return t.db.one<{ id: string }>(
      `INSERT INTO notifications(user_id, business_id, region_id, kind, channel, template_key, payload, deduplication_key, status, created_at)
       VALUES ($1,$2,$3,$4,'IN_APP','test',$5,$6,$7, now() - make_interval(mins => $8)) RETURNING id`,
      [
        userId,
        opts.businessId ?? null,
        opts.regionId ?? null,
        opts.kind,
        JSON.stringify({ title: opts.title, body: 'Synthetic notice body' }),
        `test:${crypto.randomUUID()}`,
        opts.status ?? 'SENT',
        opts.minutesAgo ?? 0,
      ],
    );
  }

  describe('A5 notifications inbox', () => {
    it('pages carry the unread total, marketing items name their sender, read-all marks only own delivered notices', async () => {
      const w = await createMerchantWorld(t.db);
      const user = await createUser(t.db);
      const other = await createUser(t.db);
      const order = await notice(user.id, { kind: 'TRANSACTIONAL', title: 'Order confirmed', businessId: w.businessId, regionId: w.regionId, minutesAgo: 4 });
      const shop = await notice(user.id, { kind: 'MARKETING', title: 'Market night', businessId: w.businessId, regionId: w.regionId, minutesAgo: 3 });
      const regional = await notice(user.id, { kind: 'MARKETING', title: 'Festival week', regionId: w.regionId, minutesAgo: 2 });
      const queued = await notice(user.id, { kind: 'TRANSACTIONAL', title: 'Not delivered yet', status: 'QUEUED', minutesAgo: 1 });
      const theirs = await notice(other.id, { kind: 'TRANSACTIONAL', title: 'Someone else' });

      const c = await t.client().actAs(user.id);
      const p1 = await c.get('/v1/me/notifications?limit=2');
      expect(p1.status).toBe(200);
      expect(p1.headers['cache-control']).toBe('no-store');
      expect(p1.body.page).toEqual({ nextCursor: expect.any(String), unreadCount: 3 });
      expect(contractProblems('NotificationPage', p1.body.page)).toEqual([]);
      expect(p1.body.data.map((n: { id: string }) => n.id)).toEqual([regional.id, shop.id]);
      const business = await t.db.one(`SELECT name_en, name_ar FROM businesses WHERE id = $1`, [w.businessId]);
      const region = await t.db.one(`SELECT name_en, name_ar FROM regions WHERE id = $1`, [w.regionId]);
      expect(p1.body.data[0].sender).toEqual({ type: 'REGION', id: w.regionId, name: { en: region.name_en, ar: region.name_ar } });
      expect(p1.body.data[1].sender).toEqual({ type: 'BUSINESS', id: w.businessId, name: { en: business.name_en, ar: business.name_ar } });
      const p2 = await c.get(`/v1/me/notifications?limit=2&cursor=${encodeURIComponent(p1.body.page.nextCursor)}`);
      expect(p2.body.data.map((n: { id: string }) => n.id)).toEqual([order.id]);
      expect(p2.body.data[0].sender).toBeNull(); // operational notices have no marketing sender
      expect(p2.body.page).toEqual({ nextCursor: null, unreadCount: 3 });
      for (const n of [...p1.body.data, ...p2.body.data]) expect(contractProblems('Notification', n)).toEqual([]);

      const one = await c.post(`/v1/me/notifications/${shop.id}/read`);
      expect(one.status).toBe(200);
      expect(one.body.data).toMatchObject({ id: shop.id, read: true, sender: { type: 'BUSINESS', id: w.businessId } });
      expect((await c.get('/v1/me/notifications')).body.page.unreadCount).toBe(2);

      const all = await c.post('/v1/me/notifications/read-all');
      expect(all.status).toBe(200);
      expect(all.body).toEqual({ data: { updated: 2 } });
      expect(contractProblems('NotificationsReadAll', all.body.data)).toEqual([]);
      expect((await c.post('/v1/me/notifications/read-all')).body.data).toEqual({ updated: 0 });
      const after = await c.get('/v1/me/notifications');
      expect(after.body.page.unreadCount).toBe(0);
      expect(after.body.data.every((n: { read: boolean }) => n.read)).toBe(true);
      // Undelivered rows and other users' notices are untouched.
      const rows = await t.db.query(`SELECT id, read_at FROM notifications WHERE id = ANY($1::uuid[])`, [[queued.id, theirs.id]]);
      expect(rows.every((r) => r.read_at === null)).toBe(true);
      expect((await (await t.client().actAs(other.id)).get('/v1/me/notifications')).body.page.unreadCount).toBe(1);

      expect((await (await t.client().asGuest()).post('/v1/me/notifications/read-all')).status).toBe(401);
    });
  });

  describe('A10 feature flags (default configuration)', () => {
    it('reports both AI features off when no provider is configured', async () => {
      const res = await t.client().get('/v1/features');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: { aiGuide: false, aiDrafts: false, voice: false } });
    });
  });

  describe('A6 follow status', () => {
    it('answers following true/false for the caller only, never revealing anything about unknown businesses', async () => {
      const w = await createMerchantWorld(t.db);
      const user = await createUser(t.db);
      const c = await t.client().actAs(user.id);
      const url = `/v1/me/follows/${w.businessId}`;
      const before = await c.get(url);
      expect(before.status).toBe(200);
      expect(before.body).toEqual({ data: { following: false } });
      expect(contractProblems('FollowStatus', before.body.data)).toEqual([]);
      expect((await c.put(url)).status).toBe(200);
      expect((await c.get(url)).body.data).toEqual({ following: true });
      // Another user's status is their own.
      expect((await (await t.client().actAs((await createUser(t.db)).id)).get(url)).body.data).toEqual({ following: false });
      expect((await c.delete(url)).status).toBe(200);
      expect((await c.get(url)).body.data).toEqual({ following: false });
      expect((await c.get(`/v1/me/follows/${crypto.randomUUID()}`)).body.data).toEqual({ following: false });
      expect((await c.get('/v1/me/follows/not-a-uuid')).status).toBe(400);
      expect((await t.client().get(url)).status).toBe(401);
    });
  });

  describe('A7 merchant reply notification', () => {
    it('tells the reviewer once, in their language, with a link to the shop reviews', async () => {
      const w = await createMerchantWorld(t.db);
      const owner = await t.client().actAs(w.owner.id);
      const review = await createReview(t.db, { businessId: w.businessId, branchId: w.branchId, regionId: w.regionId });
      const reply = await owner.post(`/v1/businesses/${w.businessId}/reviews/${review.reviewId}/reply`, { body: 'Sorry — we have fixed our hours.' }, { idempotencyKey: true });
      expect(reply.status).toBe(201);
      const events = await t.db.query(`SELECT aggregate_type, payload FROM outbox_events WHERE event_type = 'review.replied'`);
      expect(events).toEqual([
        {
          aggregate_type: 'review_reply',
          payload: { reviewId: review.reviewId, replyId: expect.any(String), businessId: w.businessId, regionId: w.regionId, userId: review.authorId },
        },
      ]);
      // Editing the reply never notifies again.
      expect((await owner.post(`/v1/businesses/${w.businessId}/reviews/${review.reviewId}/reply`, { body: 'Edited reply' }, { idempotencyKey: true })).status).toBe(201);
      await t.drainOutbox();
      const reviewer = await t.client().actAs(review.authorId);
      const inbox = await reviewer.get('/v1/me/notifications');
      const business = await t.db.one(`SELECT name_en, name_ar FROM businesses WHERE id = $1`, [w.businessId]);
      expect(inbox.body.data).toEqual([
        expect.objectContaining({
          kind: 'TRANSACTIONAL',
          title: `${business.name_en} replied to your review`,
          actionPath: `/businesses/${w.businessId}#reviews`,
          read: false,
          sender: null,
        }),
      ]);
      expect(await t.db.query(`SELECT 1 FROM outbox_events WHERE event_type = 'review.replied'`)).toHaveLength(1);
      // The merchant is not notified about their own reply.
      expect((await owner.get('/v1/me/notifications')).body.data).toEqual([]);

      // Arabic-speaking reviewer gets Arabic text; a reply to a moderation-hidden review does not ping anyone.
      const arUser = await createUser(t.db, { locale: 'ar' });
      const arReview = await createReview(t.db, { businessId: w.businessId, branchId: w.branchId, regionId: w.regionId, authorId: arUser.id });
      await owner.post(`/v1/businesses/${w.businessId}/reviews/${arReview.reviewId}/reply`, { body: 'شكراً' }, { idempotencyKey: true });
      const hidden = await createReview(t.db, { businessId: w.businessId, branchId: w.branchId, regionId: w.regionId });
      await t.db.exec(`UPDATE reviews SET status = 'HIDDEN' WHERE id = $1`, [hidden.reviewId]);
      expect((await owner.post(`/v1/businesses/${w.businessId}/reviews/${hidden.reviewId}/reply`, { body: 'Noted' }, { idempotencyKey: true })).status).toBe(201);
      await t.drainOutbox();
      const arInbox = await (await t.client().actAs(arUser.id)).get('/v1/me/notifications');
      expect(arInbox.body.data).toEqual([expect.objectContaining({ title: `ردّ ${business.name_ar} على تقييمك` })]);
      expect((await (await t.client().actAs(hidden.authorId)).get('/v1/me/notifications')).body.data).toEqual([]);
    });
  });

  describe('A8 merchant review inbox', () => {
    it('lists published and hidden reviews with replies, filters unanswered and counts them', async () => {
      const w = await createMerchantWorld(t.db);
      const owner = await t.client().actAs(w.owner.id);
      const at = (minutesAgo: number, id: string) => t.db.exec(`UPDATE reviews SET created_at = now() - make_interval(mins => $2) WHERE id = $1`, [id, minutesAgo]);
      const open = await createReview(t.db, { businessId: w.businessId, branchId: w.branchId, regionId: w.regionId, rating: 2 });
      const answered = await createReview(t.db, { businessId: w.businessId, branchId: w.branchId, regionId: w.regionId, rating: 5 });
      const hidden = await createReview(t.db, { businessId: w.businessId, branchId: w.branchId, regionId: w.regionId, rating: 1 });
      const removed = await createReview(t.db, { businessId: w.businessId, branchId: w.branchId, regionId: w.regionId });
      await at(40, open.reviewId);
      await at(30, answered.reviewId);
      await at(20, hidden.reviewId);
      await at(10, removed.reviewId);
      await t.db.exec(`UPDATE reviews SET status = 'HIDDEN', moderation_reason = 'Personal data' WHERE id = $1`, [hidden.reviewId]);
      await t.db.exec(`UPDATE reviews SET status = 'REMOVED_BY_AUTHOR' WHERE id = $1`, [removed.reviewId]);
      expect((await owner.post(`/v1/businesses/${w.businessId}/reviews/${answered.reviewId}/reply`, { body: 'Thank you!' }, { idempotencyKey: true })).status).toBe(201);

      const url = `/v1/businesses/${w.businessId}/management/reviews`;
      const res = await owner.get(url);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.data.map((r: { id: string }) => r.id)).toEqual([hidden.reviewId, answered.reviewId, open.reviewId]);
      expect(res.body.page).toEqual({ nextCursor: null, unansweredCount: 2 });
      expect(contractProblems('ReviewInboxPage', res.body.page)).toEqual([]);
      for (const r of res.body.data) expect(contractProblems('ManagedReview', r)).toEqual([]);
      expect(res.body.data[0]).toMatchObject({ status: 'HIDDEN', reply: null, rating: 1 });
      expect(res.body.data[1]).toMatchObject({ status: 'PUBLISHED', reply: { body: 'Thank you!', repliedAt: expect.any(String) } });
      expect(JSON.stringify(res.body)).not.toContain(open.orderId);

      const unanswered = await owner.get(`${url}?unanswered=true`);
      expect(unanswered.body.data.map((r: { id: string }) => r.id)).toEqual([hidden.reviewId, open.reviewId]);
      expect(unanswered.body.page.unansweredCount).toBe(2);
      const p1 = await owner.get(`${url}?limit=1`);
      expect(p1.body.data.map((r: { id: string }) => r.id)).toEqual([hidden.reviewId]);
      const p2 = await owner.get(`${url}?limit=1&cursor=${encodeURIComponent(p1.body.page.nextCursor)}`);
      expect(p2.body.data.map((r: { id: string }) => r.id)).toEqual([answered.reviewId]);
      expect((await owner.get(`${url}?unanswered=maybe`)).status).toBe(400);
      expect((await owner.get(`${url}?cursor=garbage`)).status).toBe(400);

      // reviews.reply is required: plain staff 403, a granted manager 200, outsiders 404, no session 401.
      const staff = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: staff.id, role: 'STAFF', allBranches: true });
      expect((await (await t.client().actAs(staff.id)).get(url)).status).toBe(403);
      const manager = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: manager.id, role: 'MANAGER', allBranches: true, permissions: ['reviews.reply'] });
      expect((await (await t.client().actAs(manager.id)).get(url)).status).toBe(200);
      const outsider = await createMerchantWorld(t.db);
      expect((await (await t.client().actAs(outsider.owner.id)).get(url)).status).toBe(404);
      expect((await t.client().get(url)).status).toBe(401);
    });
  });

  describe('A9 own visit check-in', () => {
    it('lets the visitor follow their own check-in from pending to confirmed; others get 404', async () => {
      const w = await createLoyaltyWorld(t);
      const staff = await createStaff(t, w, ['visits.verify']);
      const customer = await createCustomer(t);
      const code = await staff.client.post(`/v1/businesses/${w.businessId}/branches/${w.branchId}/visit-challenges`, undefined, { idempotencyKey: true });
      expect(code.status).toBe(201);
      expect(code.body.data.url).toBe(`http://localhost:3000/visit#${code.body.data.token}`);
      expect(contractProblems('VisitChallenge', code.body.data)).toEqual([]);
      const scan = await customer.client.post('/v1/visits/checkins', { challengeToken: code.body.data.token }, { idempotencyKey: true });
      expect(scan.status).toBe(201);
      const url = `/v1/me/visit-checkins/${scan.body.data.id}`;

      const pending = await customer.client.get(url);
      expect(pending.status).toBe(200);
      expect(pending.headers['cache-control']).toBe('no-store');
      expect(pending.body.data).toEqual({
        id: scan.body.data.id,
        businessId: w.businessId,
        branchId: w.branchId,
        status: 'PENDING_CONFIRMATION',
        localDate: localDateOf(new Date(), 'Asia/Dubai'),
        createdAt: expect.any(String),
        decidedAt: null,
      });
      expect(contractProblems('MyVisitCheckin', pending.body.data)).toEqual([]);

      // Only the visitor reads it: staff of the business and other visitors get 404, guests 401.
      expect((await staff.client.get(url)).status).toBe(404);
      expect((await (await createCustomer(t)).client.get(url)).status).toBe(404);
      expect((await t.client().get(url)).status).toBe(401);
      expect((await customer.client.get(`/v1/me/visit-checkins/${crypto.randomUUID()}`)).status).toBe(404);
      expect((await customer.client.get('/v1/me/visit-checkins/not-a-uuid')).status).toBe(400);

      const confirmed = await staff.client.post(`/v1/businesses/${w.businessId}/visits/${scan.body.data.id}/confirm`, { confirmed: true }, { idempotencyKey: true });
      expect(confirmed.status).toBe(201);
      const done = await customer.client.get(url);
      expect(done.body.data).toMatchObject({ status: 'CONFIRMED', stampId: confirmed.body.data.stampId, decidedAt: expect.any(String) });
      expect(contractProblems('MyVisitCheckin', done.body.data)).toEqual([]);
      expect(JSON.stringify(done.body)).not.toContain(staff.id);
    });
  });
});
