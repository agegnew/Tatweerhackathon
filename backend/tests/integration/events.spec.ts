import { createTestApp, TestApp } from '../support/harness';
import { TestClient } from '../support/client';
import { addMember, addRegionMember, createBranch, createMerchantWorld, createRegion, createUser } from '../support/factories/identity';
import { publishModerationDecision } from '../support/factories/orders-fixtures';
import { days, eventBody, hours, iso } from '../support/factories/content';
import { EVENTS_MARK_ENDED_JOB } from '../../src/features/events/events.consumers';

describe('BE-028 Return to Liwa events', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  type World = Awaited<ReturnType<typeof createMerchantWorld>> & { client: TestClient };

  async function merchant(opts: Parameters<typeof createMerchantWorld>[1] = {}): Promise<World> {
    const w = await createMerchantWorld(t.db, opts);
    return { ...w, client: await t.client().actAs(w.owner.id) };
  }

  async function regionAdmin(regionId: string, role: 'COMMUNITY_ADMIN' | 'REVIEWER' = 'COMMUNITY_ADMIN') {
    const user = await createUser(t.db, { displayName: 'Community admin (synthetic)' });
    await addRegionMember(t.db, { regionId, userId: user.id, role });
    return Object.assign(await t.client().actAs(user.id), { id: user.id });
  }

  async function createEvent(w: World, over: Record<string, unknown> = {}) {
    const res = await w.client.post(`/v1/businesses/${w.businessId}/events`, eventBody(over), { idempotencyKey: true });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; status: string };
  }

  const listIds = async (query = '') =>
    ((await t.client().get(`/v1/events${query}`)).body.data as Array<{ id: string }>).map((e) => e.id);

  describe('merchant events', () => {
    it('creates drafts and published events with exact projections, ETag and idempotent replay', async () => {
      const w = await merchant();
      const key = `create-event-${crypto.randomUUID()}`;
      const body = eventBody({ priceMinor: 2500, bookingUrl: 'https://tickets.example.org/liwa?e=1', description: { en: 'Tasting <b>evening</b>', ar: 'أمسية' } });
      const res = await w.client.post(`/v1/businesses/${w.businessId}/events`, body, { idempotencyKey: key });
      expect(res.status).toBe(201);
      expect(res.headers.etag).toBe('"1"');
      expect(res.body.data).toEqual({
        id: expect.any(String),
        regionId: w.regionId,
        businessId: w.businessId,
        title: body.title,
        description: { en: 'Tasting <b>evening</b>', ar: 'أمسية' },
        startsAt: body.startsAt,
        endsAt: body.endsAt,
        priceMinor: 2500,
        bookingUrl: 'https://tickets.example.org/liwa?e=1',
        status: 'DRAFT',
        publicAddress: body.publicAddress,
        coordinates: { latitude: 23.11, longitude: 53.78 },
      });
      const replay = await w.client.post(`/v1/businesses/${w.businessId}/events`, body, { idempotencyKey: key });
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.id).toBe(res.body.data.id);
      expect(await t.db.one(`SELECT organizer, created_by, published_at FROM events WHERE id = $1`, [res.body.data.id])).toEqual({
        organizer: 'BUSINESS',
        created_by: w.owner.id,
        published_at: null,
      });

      // A draft may be incomplete; publication needs a location.
      const noPlace = await w.client.post(`/v1/businesses/${w.businessId}/events`, eventBody({ publicAddress: undefined, coordinates: undefined }), { idempotencyKey: true });
      expect(noPlace.status).toBe(201);
      const needsPlace = await w.client.post(
        `/v1/businesses/${w.businessId}/events`,
        eventBody({ status: 'PUBLISHED', coordinates: undefined }),
        { idempotencyKey: true },
      );
      expect({ status: needsPlace.status, code: needsPlace.body.error.code }).toEqual({ status: 422, code: 'EVENT_LOCATION_REQUIRED' });

      const atBranch = await w.client.post(
        `/v1/businesses/${w.businessId}/events`,
        eventBody({ status: 'PUBLISHED', branchId: w.branchId, publicAddress: undefined, coordinates: undefined }),
        { idempotencyKey: true },
      );
      expect(atBranch.status).toBe(201);
      expect(atBranch.body.data).toMatchObject({ status: 'PUBLISHED', branchId: w.branchId });
      expect(atBranch.body.data.publicAddress).toBeUndefined();
      const atAddress = await createEvent(w, { status: 'PUBLISHED' });
      expect(atAddress.status).toBe('PUBLISHED');
      expect((await listIds(`?regionId=${w.regionId}`)).sort()).toEqual([atBranch.body.data.id, atAddress.id].sort());
      const audit = await t.db.query(`SELECT action, detail->>'toStatus' AS to_status FROM audit_events WHERE resource_id = $1`, [atAddress.id]);
      expect(audit).toEqual([{ action: 'event.created', to_status: 'PUBLISHED' }]);

      // Managed list: every status of this business's events, newest first.
      const managed = await w.client.get(`/v1/businesses/${w.businessId}/management/events`);
      expect(managed.status).toBe(200);
      expect(managed.body.data.map((e: { id: string }) => e.id)).toEqual(
        (await t.db.query<{ id: string }>(`SELECT id FROM events WHERE business_id = $1 ORDER BY created_at DESC, id DESC`, [w.businessId])).map((r) => r.id),
      );
    });

    it('validates schedule, links and status input', async () => {
      const w = await merchant();
      const other = await merchant({ regionId: w.regionId });
      for (const over of [
        { startsAt: '2026-12-20T18:00:00' }, // naive time: ambiguous timezone
        { endsAt: iso(days(3) - hours(1)) }, // ends before it starts
        { startsAt: iso(days(1)), endsAt: iso(days(200)) }, // longer than 180 days
        { startsAt: iso(days(800)), endsAt: iso(days(801)) }, // announced too far ahead
        { bookingUrl: 'javascript:alert(1)' },
        { bookingUrl: 'https://user:pass@example.org/' },
        { priceMinor: -1 },
        { priceMinor: 1.5 },
        { coordinates: { latitude: 91, longitude: 53 } },
        { title: { en: 'tab\u0007bell' } },
        { publicAddress: '' },
        { status: 'LIVE' },
        { businessId: other.businessId },
        { capacity: 50 },
      ]) {
        const res = await w.client.post(`/v1/businesses/${w.businessId}/events`, eventBody(over), { idempotencyKey: true });
        expect({ over, status: res.status, code: res.body.error?.code }).toEqual({ over, status: 400, code: 'VALIDATION_ERROR' });
      }
      for (const status of ['CANCELLED', 'ENDED']) {
        const res = await w.client.post(`/v1/businesses/${w.businessId}/events`, eventBody({ status }), { idempotencyKey: true });
        expect({ status: res.status, code: res.body.error.code }).toEqual({ status: 422, code: 'INVALID_STATUS_TRANSITION' });
      }
      const pastPublish = await w.client.post(
        `/v1/businesses/${w.businessId}/events`,
        eventBody({ status: 'PUBLISHED', startsAt: iso(-days(2)), endsAt: iso(-days(1)) }),
        { idempotencyKey: true },
      );
      expect(pastPublish.body.error.code).toBe('EVENT_ALREADY_ENDED');
      const closed = await createBranch(t.db, { businessId: w.businessId, regionId: w.regionId, status: 'CLOSED' });
      const atClosed = await w.client.post(
        `/v1/businesses/${w.businessId}/events`,
        eventBody({ status: 'PUBLISHED', branchId: closed.id }),
        { idempotencyKey: true },
      );
      expect({ status: atClosed.status, code: atClosed.body.error.code }).toEqual({ status: 422, code: 'BRANCH_NOT_AVAILABLE' });
      // Another business's branch is invisible (404), whatever the requested status.
      expect((await w.client.post(`/v1/businesses/${w.businessId}/events`, eventBody({ branchId: other.branchId }), { idempotencyKey: true })).status).toBe(404);
      expect((await t.db.one(`SELECT count(*)::int AS n FROM events WHERE business_id = $1`, [w.businessId])).n).toBe(0);
    });

    it('enforces events.write/events.read, branch scope and business isolation', async () => {
      const w = await merchant();
      const event = await createEvent(w);
      const guest = await t.client().asGuest();
      expect((await guest.post(`/v1/businesses/${w.businessId}/events`, eventBody(), { idempotencyKey: true })).status).toBe(401);
      const stranger = await t.client().actAs((await createUser(t.db)).id);
      expect((await stranger.post(`/v1/businesses/${w.businessId}/events`, eventBody(), { idempotencyKey: true })).status).toBe(404);
      expect((await stranger.patch(`/v1/businesses/${w.businessId}/events/${event.id}`, eventBody())).status).toBe(404);
      expect((await stranger.get(`/v1/businesses/${w.businessId}/management/events`)).status).toBe(404);

      // Manager default: events.read but not events.write.
      const managerUser = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: managerUser.id, role: 'MANAGER', allBranches: true });
      const manager = await t.client().actAs(managerUser.id);
      expect((await manager.get(`/v1/businesses/${w.businessId}/management/events`)).status).toBe(200);
      const denied = await manager.post(`/v1/businesses/${w.businessId}/events`, eventBody(), { idempotencyKey: true });
      expect({ status: denied.status, code: denied.body.error.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      expect((await manager.patch(`/v1/businesses/${w.businessId}/events/${event.id}`, eventBody({ status: 'CANCELLED' }))).status).toBe(403);
      const staffUser = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: staffUser.id, role: 'STAFF', allBranches: true });
      expect((await (await t.client().actAs(staffUser.id)).get(`/v1/businesses/${w.businessId}/management/events`)).status).toBe(403);

      // Branch-restricted organizer: only its own branch.
      const second = await createBranch(t.db, { businessId: w.businessId, regionId: w.regionId, name: 'Second stall' });
      const scopedUser = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: scopedUser.id, role: 'MANAGER', branchIds: [w.branchId], permissions: ['events.write'] });
      const scoped = await t.client().actAs(scopedUser.id);
      expect((await scoped.post(`/v1/businesses/${w.businessId}/events`, eventBody({ branchId: w.branchId }), { idempotencyKey: true })).status).toBe(201);
      expect((await scoped.post(`/v1/businesses/${w.businessId}/events`, eventBody({ branchId: second.id }), { idempotencyKey: true })).status).toBe(403);
      const ownerAtSecond = await createEvent(w, { branchId: second.id });
      expect((await scoped.patch(`/v1/businesses/${w.businessId}/events/${ownerAtSecond.id}`, eventBody())).status).toBe(403);

      // Another business's owner cannot reach the event through its own business path.
      const other = await merchant({ regionId: w.regionId });
      expect((await other.client.patch(`/v1/businesses/${other.businessId}/events/${event.id}`, eventBody({ status: 'CANCELLED' }))).status).toBe(404);
      expect((await t.db.one(`SELECT status FROM events WHERE id = $1`, [event.id])).status).toBe('DRAFT');

      // An unverified business may draft but not publish.
      for (const status of ['PENDING_REVIEW', 'SUSPENDED'] as const) {
        const pending = await merchant({ status });
        const res = await pending.client.post(`/v1/businesses/${pending.businessId}/events`, eventBody({ status: 'PUBLISHED' }), { idempotencyKey: true });
        expect({ status: res.status, code: res.body.error.code }).toEqual({ status: 422, code: 'BUSINESS_NOT_OPERATIONAL' });
        expect((await pending.client.post(`/v1/businesses/${pending.businessId}/events`, eventBody(), { idempotencyKey: true })).status).toBe(201);
      }
    });

    it('updates with optional If-Match, changes dates, cancels and keeps cancelled events labeled', async () => {
      const w = await merchant();
      const event = await createEvent(w, { status: 'PUBLISHED' });
      const url = `/v1/businesses/${w.businessId}/events/${event.id}`;

      const stale = await w.client.patch(url, eventBody({ status: 'PUBLISHED' }), { ifMatch: 5 });
      expect({ status: stale.status, code: stale.body.error.code }).toEqual({ status: 412, code: 'VERSION_CONFLICT' });

      const newStart = iso(days(10));
      const newEnd = iso(days(10) + hours(3));
      const moved = await w.client.patch(url, eventBody({ startsAt: newStart, endsAt: newEnd }), { ifMatch: 1 });
      expect(moved.status).toBe(200);
      expect(moved.headers.etag).toBe('"2"');
      expect(moved.body.data).toMatchObject({ status: 'PUBLISHED', startsAt: newStart, endsAt: newEnd });
      expect((await t.client().get(`/v1/events/${event.id}`)).body.data).toMatchObject({ startsAt: newStart, endsAt: newEnd, status: 'PUBLISHED' });
      const scheduleAudit = await t.db.one(`SELECT detail FROM audit_events WHERE resource_id = $1 AND action = 'event.updated'`, [event.id]);
      expect(scheduleAudit.detail).toMatchObject({ fromStatus: 'PUBLISHED', toStatus: 'PUBLISHED', scheduleChanged: true });

      const toDraft = await w.client.patch(url, eventBody({ status: 'DRAFT', startsAt: newStart, endsAt: newEnd }));
      expect({ status: toDraft.status, code: toDraft.body.error.code }).toEqual({ status: 422, code: 'INVALID_STATUS_TRANSITION' });
      const toEnded = await w.client.patch(url, eventBody({ status: 'ENDED', startsAt: newStart, endsAt: newEnd }));
      expect(toEnded.status).toBe(422);

      const cancelled = await w.client.patch(url, eventBody({ status: 'CANCELLED', startsAt: newStart, endsAt: newEnd }), { ifMatch: 2 });
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.data.status).toBe('CANCELLED');
      expect(await listIds(`?regionId=${w.regionId}`)).toEqual([]);
      // A saved link to a once-public event shows that it was cancelled.
      const labeled = await t.client().get(`/v1/events/${event.id}`);
      expect(labeled.status).toBe(200);
      expect(labeled.body.data.status).toBe('CANCELLED');
      const again = await w.client.patch(url, eventBody({ status: 'PUBLISHED' }));
      expect({ status: again.status, code: again.body.error.code }).toEqual({ status: 409, code: 'EVENT_NOT_EDITABLE' });

      // A draft that is cancelled was never public: it stays invisible.
      const quiet = await createEvent(w);
      expect((await w.client.patch(`/v1/businesses/${w.businessId}/events/${quiet.id}`, eventBody({ status: 'CANCELLED' }))).status).toBe(200);
      expect((await t.client().get(`/v1/events/${quiet.id}`)).status).toBe(404);
      // A draft can be published by update once complete.
      const later = await createEvent(w, { publicAddress: undefined });
      const incomplete = await w.client.patch(`/v1/businesses/${w.businessId}/events/${later.id}`, eventBody({ status: 'PUBLISHED', publicAddress: undefined }));
      expect(incomplete.body.error.code).toBe('EVENT_LOCATION_REQUIRED');
      const ok = await w.client.patch(`/v1/businesses/${w.businessId}/events/${later.id}`, eventBody({ status: 'PUBLISHED' }));
      expect(ok.body.data.status).toBe('PUBLISHED');
    });
  });

  describe('public discovery', () => {
    it('lists only current/upcoming published events of verified organizers, soonest first, with filters and pagination', async () => {
      const w = await merchant();
      const other = await merchant();
      const soon = await createEvent(w, { status: 'PUBLISHED', startsAt: iso(days(1)), endsAt: iso(days(1) + hours(2)) });
      const running = await createEvent(w, { status: 'PUBLISHED', startsAt: iso(days(2)), endsAt: iso(days(2) + hours(2)) });
      const later = await createEvent(w, { status: 'PUBLISHED', startsAt: iso(days(20)), endsAt: iso(days(21)) });
      await createEvent(w); // draft
      const elsewhere = await createEvent(other, { status: 'PUBLISHED', startsAt: iso(days(5)), endsAt: iso(days(6)) });
      // `running` actually started an hour ago and is still on: it is current, so listed.
      await t.db.exec(`UPDATE events SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id = $1`, [running.id]);
      const over = await createEvent(w, { status: 'PUBLISHED' });
      await t.db.exec(`UPDATE events SET starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [over.id]);

      const res = await t.client().get(`/v1/events?regionId=${w.regionId}`);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=60');
      expect(res.body.data.map((e: { id: string }) => e.id)).toEqual([running.id, soon.id, later.id]);
      expect(res.body.data[0].status).toBe('PUBLISHED');
      expect(await listIds(`?regionId=${other.regionId}`)).toEqual([elsewhere.id]);
      const all = await listIds();
      expect(all).toEqual(expect.arrayContaining([running.id, soon.id, later.id, elsewhere.id]));
      expect(all).not.toContain(over.id);

      // `from` narrows to events still running at/after it; a past `from` never resurrects ended events.
      expect(await listIds(`?regionId=${w.regionId}&from=${encodeURIComponent(iso(days(10)))}`)).toEqual([later.id]);
      expect(await listIds(`?regionId=${w.regionId}&from=${encodeURIComponent(iso(-days(30)))}`)).toEqual([running.id, soon.id, later.id]);
      expect((await t.client().get(`/v1/events?from=2026-12-01T10:00:00`)).status).toBe(400);
      expect((await t.client().get(`/v1/events?regionId=nope`)).status).toBe(400);
      expect((await t.client().get(`/v1/events?category=FOOD`)).status).toBe(400);
      expect((await t.client().get(`/v1/events?cursor=garbage`)).body.error.code).toBe('INVALID_CURSOR');

      // Over events are readable by id, labeled ENDED; drafts and unknown ids are 404.
      expect((await t.client().get(`/v1/events/${over.id}`)).body.data.status).toBe('ENDED');
      expect((await t.client().get(`/v1/events/${crypto.randomUUID()}`)).status).toBe(404);
      expect((await t.client().get(`/v1/events/not-a-uuid`)).status).toBe(404);

      // Stable pagination by (starts_at, id).
      const p1 = await t.client().get(`/v1/events?regionId=${w.regionId}&limit=2`);
      expect(p1.body.data.map((e: { id: string }) => e.id)).toEqual([running.id, soon.id]);
      const p2 = await t.client().get(`/v1/events?regionId=${w.regionId}&limit=2&cursor=${p1.body.page.nextCursor}`);
      expect(p2.body.data.map((e: { id: string }) => e.id)).toEqual([later.id]);
      expect(p2.body.page.nextCursor).toBeNull();

      // The mark-ended job persists ENDED; the event is then history (not editable).
      await t.jobs.runNow(EVENTS_MARK_ENDED_JOB);
      expect((await t.db.one(`SELECT status FROM events WHERE id = $1`, [over.id])).status).toBe('ENDED');
      const edit = await w.client.patch(`/v1/businesses/${w.businessId}/events/${over.id}`, eventBody());
      expect({ status: edit.status, code: edit.body.error.code }).toEqual({ status: 409, code: 'EVENT_NOT_EDITABLE' });
    });

    it('removes events of suspended businesses, inactive regions and moderation-hidden events', async () => {
      const w = await merchant();
      const event = await createEvent(w, { status: 'PUBLISHED' });
      const visible = async () => (await listIds(`?regionId=${w.regionId}`)).includes(event.id);
      expect(await visible()).toBe(true);

      await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [w.businessId]);
      expect(await visible()).toBe(false);
      expect((await t.client().get(`/v1/events/${event.id}`)).status).toBe(404);
      await t.db.exec(`UPDATE businesses SET status = 'VERIFIED' WHERE id = $1`, [w.businessId]);
      expect(await visible()).toBe(true);
      await t.db.exec(`UPDATE regions SET status = 'INACTIVE' WHERE id = $1`, [w.regionId]);
      expect((await t.client().get(`/v1/events/${event.id}`)).status).toBe(404);
      await t.db.exec(`UPDATE regions SET status = 'ACTIVE' WHERE id = $1`, [w.regionId]);

      await publishModerationDecision(t, { resourceType: 'EVENT', resourceId: event.id, decision: 'DISMISS', regionId: w.regionId });
      await publishModerationDecision(t, { resourceType: 'EVENT', resourceId: event.id, decision: 'HIDE', regionId: (await createRegion(t.db)).id });
      await publishModerationDecision(t, { resourceType: 'POST', resourceId: event.id, decision: 'HIDE', regionId: w.regionId });
      await t.drainOutbox();
      expect(await visible()).toBe(true);

      await publishModerationDecision(t, { resourceType: 'EVENT', resourceId: event.id, decision: 'HIDE', regionId: w.regionId, reason: 'Unsafe venue' });
      await t.drainOutbox();
      expect(await visible()).toBe(false);
      expect((await t.client().get(`/v1/events/${event.id}`)).status).toBe(404);
      expect(await t.db.one(`SELECT status, moderation_hidden, moderation_reason FROM events WHERE id = $1`, [event.id])).toEqual({
        status: 'PUBLISHED',
        moderation_hidden: true,
        moderation_reason: 'Unsafe venue',
      });

      // Reordering: an older HIDE delivered after a newer RESTORE does not win.
      const olderHide = await publishModerationDecision(t, { resourceType: 'EVENT', resourceId: event.id, decision: 'HIDE', regionId: w.regionId });
      await t.db.exec(`UPDATE outbox_events SET available_at = now() + interval '1 hour' WHERE id = $1`, [olderHide]);
      await new Promise((r) => setTimeout(r, 20));
      await publishModerationDecision(t, { resourceType: 'EVENT', resourceId: event.id, decision: 'RESTORE', regionId: w.regionId });
      await t.drainOutbox();
      expect(await visible()).toBe(true);
      await t.db.exec(`UPDATE outbox_events SET available_at = now() WHERE id = $1`, [olderHide]);
      await t.drainOutbox();
      expect(await visible()).toBe(true);
    });
  });

  describe('regional events', () => {
    it('lets a community admin of the region create, list and update its own events, audited', async () => {
      const w = await merchant();
      const admin = await regionAdmin(w.regionId);
      const base = `/v1/admin/regions/${w.regionId}/events`;
      const key = `regional-${crypto.randomUUID()}`;
      const body = eventBody({ status: 'PUBLISHED', title: { en: 'Liwa Date Festival opening (synthetic)' } });
      const created = await admin.post(base, body, { idempotencyKey: key });
      expect(created.status).toBe(201);
      expect(created.headers.etag).toBe('"1"');
      expect(created.body.data).toMatchObject({ regionId: w.regionId, status: 'PUBLISHED' });
      expect(created.body.data.businessId).toBeUndefined();
      const replay = await admin.post(base, body, { idempotencyKey: key });
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.id).toBe(created.body.data.id);
      // Same key, different intent: conflict, never a second event.
      const conflict = await admin.post(base, { ...body, title: { en: 'Something else' } }, { idempotencyKey: key });
      expect({ status: conflict.status, code: conflict.body.error.code }).toEqual({ status: 409, code: 'IDEMPOTENCY_CONFLICT' });
      const eventId = created.body.data.id;
      expect(await listIds(`?regionId=${w.regionId}`)).toEqual([eventId]);

      // Featuring a business/branch of the region; the branch implies its business.
      const featured = await admin.post(base, eventBody({ branchId: w.branchId, status: 'PUBLISHED' }), { idempotencyKey: true });
      expect(featured.status).toBe(201);
      expect(featured.body.data).toMatchObject({ businessId: w.businessId, branchId: w.branchId });

      // Merchant events are not regional events, and vice versa.
      const merchantEvent = await createEvent(w, { status: 'PUBLISHED' });
      const listed = await admin.get(base);
      expect(listed.status).toBe(200);
      expect(listed.body.data.map((e: { id: string }) => e.id)).toEqual([featured.body.data.id, eventId]);
      expect((await admin.patch(`${base}/${merchantEvent.id}`, eventBody({ status: 'CANCELLED' }))).status).toBe(404);
      expect((await w.client.patch(`/v1/businesses/${w.businessId}/events/${featured.body.data.id}`, eventBody({ status: 'CANCELLED' }))).status).toBe(404);
      expect((await w.client.get(`/v1/businesses/${w.businessId}/management/events`)).body.data.map((e: { id: string }) => e.id)).toEqual([merchantEvent.id]);

      const stale = await admin.patch(`${base}/${eventId}`, eventBody({ status: 'CANCELLED' }), { ifMatch: 9 });
      expect(stale.status).toBe(412);
      const cancelled = await admin.patch(`${base}/${eventId}`, eventBody({ status: 'CANCELLED' }), { ifMatch: 1 });
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.data.status).toBe('CANCELLED');
      const audit = await t.db.query(
        `SELECT action, actor_user_id, region_id, detail->>'fromStatus' AS from_status, detail->>'toStatus' AS to_status
           FROM audit_events WHERE resource_id = $1 ORDER BY occurred_at`,
        [eventId],
      );
      expect(audit).toEqual([
        { action: 'event.regional.created', actor_user_id: admin.id, region_id: w.regionId, from_status: null, to_status: 'PUBLISHED' },
        { action: 'event.regional.updated', actor_user_id: admin.id, region_id: w.regionId, from_status: 'PUBLISHED', to_status: 'CANCELLED' },
      ]);
    });

    it('is region-scoped: other regions 404, missing permission 403, foreign businesses rejected', async () => {
      const w = await merchant();
      const elsewhere = await merchant();
      const admin = await regionAdmin(w.regionId);
      const base = `/v1/admin/regions/${w.regionId}/events`;
      const event = (await admin.post(base, eventBody(), { idempotencyKey: true })).body.data;

      const otherAdmin = await regionAdmin(elsewhere.regionId);
      for (const res of [
        await otherAdmin.post(base, eventBody(), { idempotencyKey: true }),
        await otherAdmin.get(base),
        await otherAdmin.patch(`${base}/${event.id}`, eventBody({ status: 'CANCELLED' })),
        await otherAdmin.patch(`/v1/admin/regions/${elsewhere.regionId}/events/${event.id}`, eventBody({ status: 'CANCELLED' })),
      ]) {
        expect(res.status).toBe(404);
      }
      const reviewer = await regionAdmin(w.regionId, 'REVIEWER');
      const forbidden = await reviewer.post(base, eventBody(), { idempotencyKey: true });
      expect({ status: forbidden.status, code: forbidden.body.error.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      expect((await w.client.post(base, eventBody(), { idempotencyKey: true })).status).toBe(404);

      const foreignBusiness = await admin.post(base, eventBody({ businessId: elsewhere.businessId }), { idempotencyKey: true });
      expect({ status: foreignBusiness.status, code: foreignBusiness.body.error.code }).toEqual({ status: 422, code: 'BUSINESS_NOT_IN_REGION' });
      const foreignBranch = await admin.post(base, eventBody({ branchId: elsewhere.branchId }), { idempotencyKey: true });
      expect({ status: foreignBranch.status, code: foreignBranch.body.error.code }).toEqual({ status: 422, code: 'BRANCH_NOT_ELIGIBLE' });

      // A featured business must be verified to publish; an inactive region cannot publish.
      const suspended = await merchant({ regionId: w.regionId, status: 'SUSPENDED' });
      const withSuspended = await admin.post(base, eventBody({ businessId: suspended.businessId, status: 'PUBLISHED' }), { idempotencyKey: true });
      expect({ status: withSuspended.status, code: withSuspended.body.error.code }).toEqual({ status: 422, code: 'BUSINESS_NOT_OPERATIONAL' });
      await t.db.exec(`UPDATE regions SET status = 'INACTIVE' WHERE id = $1`, [w.regionId]);
      const inactive = await admin.patch(`${base}/${event.id}`, eventBody({ status: 'PUBLISHED' }));
      expect({ status: inactive.status, code: inactive.body.error.code }).toEqual({ status: 422, code: 'REGION_NOT_ACTIVE' });
      await t.db.exec(`UPDATE regions SET status = 'ACTIVE' WHERE id = $1`, [w.regionId]);
      expect((await t.db.one(`SELECT status, version FROM events WHERE id = $1`, [event.id]))).toEqual({ status: 'DRAFT', version: 1 });
    });
  });
});
