import { createTestApp, TestApp } from '../support/harness';
import { TestClient } from '../support/client';
import { addMember, createBranch, createMerchantWorld, createUser } from '../support/factories/identity';
import { createProduct } from '../support/factories/catalog';
import { createMediaAsset } from '../support/factories/media';
import { createPublishedOffer } from '../support/factories/discovery';
import { publishModerationDecision } from '../support/factories/orders-fixtures';
import { createVideoAsset, days, hours, iso, postBody } from '../support/factories/content';
import { POSTS_EXPIRE_JOB } from '../../src/features/live-liwa/live-liwa.consumers';

describe('BE-024 Live Liwa posts and feed', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  type World = Awaited<ReturnType<typeof createMerchantWorld>> & { owner: { id: string; phone: string }; client: TestClient };

  async function merchant(opts: Parameters<typeof createMerchantWorld>[1] = {}): Promise<World> {
    const w = await createMerchantWorld(t.db, opts);
    return { ...w, client: await t.client().actAs(w.owner.id) };
  }

  async function draft(w: World, over: Record<string, unknown> = {}) {
    const res = await w.client.post(`/v1/businesses/${w.businessId}/posts`, postBody(over), { idempotencyKey: true });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; status: string };
  }

  async function publish(w: World, postId: string, client: TestClient = w.client) {
    return client.post(`/v1/businesses/${w.businessId}/posts/${postId}/publish`, {}, { idempotencyKey: true });
  }

  async function published(w: World, over: Record<string, unknown> = {}) {
    const post = await draft(w, over);
    const res = await publish(w, post.id);
    expect(res.status).toBe(201);
    return res.body.data as { id: string; status: string };
  }

  async function feed(regionId: string, query = '', client: TestClient = t.client()) {
    return client.get(`/v1/feed?regionId=${regionId}${query}`);
  }
  const feedIds = async (regionId: string, query = '', client?: TestClient) =>
    ((await feed(regionId, query, client)).body.data as Array<{ id: string }>).map((p) => p.id);

  describe('merchant drafting', () => {
    it('creates a DRAFT with ETag, verbatim plain text and idempotent replay', async () => {
      const w = await merchant();
      const key = `create-post-${crypto.randomUUID()}`;
      const body = postBody({
        title: { en: '<b>Harvest</b> & <script>alert(1)</script>', ar: 'حصاد' },
        body: { en: 'Line one\nLine two\t<img src=x onerror=alert(1)>' },
        branchId: w.branchId,
      });
      const res = await w.client.post(`/v1/businesses/${w.businessId}/posts`, body, { idempotencyKey: key });
      expect(res.status).toBe(201);
      expect(res.headers.etag).toBe('"1"');
      expect(res.headers['content-type']).toMatch(/application\/json/);
      expect(res.body.data).toEqual({
        id: expect.any(String),
        businessId: w.businessId,
        branchId: w.branchId,
        kind: 'ANNOUNCEMENT',
        title: { en: '<b>Harvest</b> & <script>alert(1)</script>', ar: 'حصاد' },
        body: { en: 'Line one\nLine two\t<img src=x onerror=alert(1)>' },
        startsAt: body.startsAt,
        endsAt: body.endsAt,
        status: 'DRAFT',
      });
      const replay = await w.client.post(`/v1/businesses/${w.businessId}/posts`, body, { idempotencyKey: key });
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.id).toBe(res.body.data.id);
      const rows = await t.db.query(`SELECT status, created_by, region_id, published_at FROM posts WHERE business_id = $1`, [w.businessId]);
      expect(rows).toEqual([{ status: 'DRAFT', created_by: w.owner.id, region_id: w.regionId, published_at: null }]);
      // Drafts never reach the public feed.
      expect(await feedIds(w.regionId)).toEqual([]);
    });

    it('rejects malformed, unsafe or unbounded input with 400', async () => {
      const w = await merchant();
      const bad: Array<Record<string, unknown>> = [
        postBody({ kind: 'STORY' }),
        postBody({ title: { en: '   ' } }),
        postBody({ title: { en: 'x'.repeat(4001) } }),
        postBody({ title: { en: 'bell\u0007' } }),
        postBody({ body: { en: 'nul\u0000byte' } }),
        postBody({ startsAt: '2026-12-10T10:00:00' }), // naive local time: ambiguous timezone
        postBody({ endsAt: iso(-hours(1)) }), // ends before it starts
        postBody({ startsAt: iso(0), endsAt: iso(days(91)) }), // window longer than 90 days
        postBody({ startsAt: iso(days(400)), endsAt: iso(days(401)) }), // scheduled too far ahead
        postBody({ mediaId: 'not-a-uuid' }),
        { ...postBody(), businessId: w.businessId },
        { ...postBody(), status: 'PUBLISHED' },
      ];
      for (const b of bad) {
        const res = await w.client.post(`/v1/businesses/${w.businessId}/posts`, b, { idempotencyKey: true });
        expect({ status: res.status, code: res.body.error?.code }).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
      }
      expect((await t.db.one(`SELECT count(*)::int AS n FROM posts WHERE business_id = $1`, [w.businessId])).n).toBe(0);
    });

    it('enforces content.write / content.publish and hides other businesses (404)', async () => {
      const w = await merchant();
      const post = await draft(w);
      const guest = await t.client().asGuest();
      expect((await guest.post(`/v1/businesses/${w.businessId}/posts`, postBody(), { idempotencyKey: true })).status).toBe(401);

      const stranger = await t.client().actAs((await createUser(t.db)).id);
      for (const res of [
        await stranger.post(`/v1/businesses/${w.businessId}/posts`, postBody(), { idempotencyKey: true }),
        await stranger.patch(`/v1/businesses/${w.businessId}/posts/${post.id}`, postBody()),
        await publish(w, post.id, stranger),
        await stranger.get(`/v1/businesses/${w.businessId}/management/posts`),
      ]) {
        expect({ status: res.status, code: res.body.error.code }).toEqual({ status: 404, code: 'NOT_FOUND' });
      }

      const staffUser = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: staffUser.id, role: 'STAFF', allBranches: true });
      const staff = await t.client().actAs(staffUser.id);
      expect((await staff.post(`/v1/businesses/${w.businessId}/posts`, postBody(), { idempotencyKey: true })).status).toBe(403);
      expect((await staff.get(`/v1/businesses/${w.businessId}/management/posts`)).status).toBe(403);

      // A manager granted content.write (not content.publish) drafts and edits but cannot publish.
      const writerUser = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: writerUser.id, role: 'MANAGER', allBranches: true, permissions: ['content.write'] });
      const writer = await t.client().actAs(writerUser.id);
      const own = await writer.post(`/v1/businesses/${w.businessId}/posts`, postBody(), { idempotencyKey: true });
      expect(own.status).toBe(201);
      expect((await writer.patch(`/v1/businesses/${w.businessId}/posts/${own.body.data.id}`, postBody({ title: { en: 'Edited' } }))).status).toBe(200);
      const denied = await publish(w, own.body.data.id, writer);
      expect({ status: denied.status, code: denied.body.error.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      expect((await writer.get(`/v1/businesses/${w.businessId}/management/posts`)).status).toBe(200);

      // Another business's owner cannot reach this post through their own business path either.
      const other = await merchant({ regionId: w.regionId });
      expect((await other.client.patch(`/v1/businesses/${other.businessId}/posts/${post.id}`, postBody())).status).toBe(404);
      expect((await publish(other, post.id)).status).toBe(404);
      expect((await other.client.post(`/v1/businesses/${other.businessId}/posts/${post.id}/unpublish`, { reason: 'x' }, { idempotencyKey: true })).status).toBe(404);
      expect((await t.db.one(`SELECT status, title_en FROM posts WHERE id = $1`, [post.id]))).toEqual({ status: 'DRAFT', title_en: 'Fresh khalas harvest today (synthetic)' });
    });

    it('links only the business’s own branch, product, offer and approved short media', async () => {
      const w = await merchant();
      const other = await merchant({ regionId: w.regionId });
      const foreignProduct = await createProduct(t.db, { businessId: other.businessId });
      const foreignOffer = await createPublishedOffer(t.db, { businessId: other.businessId });
      const foreignMedia = await createMediaAsset(t.db, { businessId: other.businessId, regionId: w.regionId, uploadedBy: other.owner.id });
      const processing = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id, status: 'PROCESSING' });
      const image = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id });
      const longVideo = await createVideoAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id, durationSeconds: 120 });
      const unknownLength = await createVideoAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id, durationSeconds: null });
      const create = (over: Record<string, unknown>) =>
        w.client.post(`/v1/businesses/${w.businessId}/posts`, postBody(over), { idempotencyKey: true });

      expect((await create({ branchId: other.branchId })).status).toBe(404);
      for (const [over, code] of [
        [{ productId: foreignProduct.productId }, 'PRODUCT_NOT_LINKABLE'],
        [{ offerId: foreignOffer.id }, 'OFFER_NOT_LINKABLE'],
        [{ mediaId: foreignMedia.id }, 'MEDIA_NOT_ATTACHABLE'],
        [{ mediaId: processing.id }, 'MEDIA_NOT_ATTACHABLE'],
        [{ mediaId: crypto.randomUUID() }, 'MEDIA_NOT_ATTACHABLE'],
        [{ kind: 'VIDEO', mediaId: image.id }, 'MEDIA_NOT_ATTACHABLE'],
        [{ kind: 'VIDEO', mediaId: longVideo.id }, 'MEDIA_NOT_ATTACHABLE'],
        [{ kind: 'VIDEO', mediaId: unknownLength.id }, 'MEDIA_NOT_ATTACHABLE'],
      ] as const) {
        const res = await create(over);
        expect({ status: res.status, code: res.body.error.code }).toEqual({ status: 422, code });
      }
      expect((await t.db.one(`SELECT count(*)::int AS n FROM posts WHERE business_id = $1`, [w.businessId])).n).toBe(0);

      const video = await createVideoAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id, durationSeconds: 45 });
      const ok = await create({ kind: 'VIDEO', mediaId: video.id });
      expect(ok.status).toBe(201);
      expect(ok.body.data).toMatchObject({ kind: 'VIDEO', mediaId: video.id, media: { id: video.id, kind: 'VIDEO', durationSeconds: 45, altText: { en: 'Synthetic harvest clip' } } });
      expect(ok.body.data.media.url).toMatch(new RegExp(`/v1/media/objects/public/${video.id}/`));

      // A branch-restricted writer can only link the branches it covers.
      const second = await createBranch(t.db, { businessId: w.businessId, regionId: w.regionId, name: 'Second stall' });
      const scopedUser = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: scopedUser.id, role: 'MANAGER', branchIds: [w.branchId], permissions: ['content.write'] });
      const scoped = await t.client().actAs(scopedUser.id);
      expect((await scoped.post(`/v1/businesses/${w.businessId}/posts`, postBody({ branchId: w.branchId }), { idempotencyKey: true })).status).toBe(201);
      expect((await scoped.post(`/v1/businesses/${w.businessId}/posts`, postBody({ branchId: second.id }), { idempotencyKey: true })).status).toBe(403);
      const ownerBranchPost = await draft(w, { branchId: second.id });
      expect((await scoped.patch(`/v1/businesses/${w.businessId}/posts/${ownerBranchPost.id}`, postBody())).status).toBe(403);
    });
  });

  describe('publication lifecycle', () => {
    it('publishes only complete posts of a verified business, once, with audit', async () => {
      const w = await merchant();
      const noEnd = await draft(w, { endsAt: undefined });
      const incomplete = await publish(w, noEnd.id);
      expect({ status: incomplete.status, code: incomplete.body.error.code }).toEqual({ status: 422, code: 'POST_INCOMPLETE' });
      expect(incomplete.body.error.details).toEqual([expect.objectContaining({ field: 'endsAt' })]);

      const videoNoMedia = await draft(w, { kind: 'VIDEO' });
      expect((await publish(w, videoNoMedia.id)).body.error.details).toEqual([expect.objectContaining({ field: 'mediaId' })]);
      const productNoLink = await draft(w, { kind: 'PRODUCT' });
      expect((await publish(w, productNoLink.id)).body.error.code).toBe('POST_INCOMPLETE');

      const draftProduct = await createProduct(t.db, { businessId: w.businessId, status: 'DRAFT' });
      const productPost = await draft(w, { kind: 'PRODUCT', productId: draftProduct.productId });
      const inactive = await publish(w, productPost.id);
      expect({ status: inactive.status, code: inactive.body.error.code }).toEqual({ status: 422, code: 'PRODUCT_NOT_LINKABLE' });

      const endedOffer = await createPublishedOffer(t.db, { businessId: w.businessId, startsAt: new Date(Date.now() - days(3)), endsAt: new Date(Date.now() - days(1)) });
      const endedOfferPost = await draft(w, { kind: 'LIVE_OFFER', offerId: endedOffer.id });
      expect((await publish(w, endedOfferPost.id)).body.error.code).toBe('OFFER_NOT_LINKABLE');

      const past = await draft(w, { startsAt: iso(-days(2)), endsAt: iso(-days(1)) });
      expect((await publish(w, past.id)).body.error.code).toBe('POST_WINDOW_ENDED');

      const offer = await createPublishedOffer(t.db, { businessId: w.businessId });
      const offerPost = await draft(w, { kind: 'LIVE_OFFER', offerId: offer.id });
      const key = `publish-${crypto.randomUUID()}`;
      const ok = await w.client.post(`/v1/businesses/${w.businessId}/posts/${offerPost.id}/publish`, {}, { idempotencyKey: key });
      expect(ok.status).toBe(201);
      expect(ok.headers.etag).toBe('"2"');
      expect(ok.body.data).toMatchObject({ id: offerPost.id, status: 'PUBLISHED', offerId: offer.id, kind: 'LIVE_OFFER' });
      const replay = await w.client.post(`/v1/businesses/${w.businessId}/posts/${offerPost.id}/publish`, {}, { idempotencyKey: key });
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      const again = await publish(w, offerPost.id);
      expect({ status: again.status, code: again.body.error.code }).toEqual({ status: 409, code: 'INVALID_STATE_TRANSITION' });
      expect((await w.client.post(`/v1/businesses/${w.businessId}/posts/${offerPost.id}/publish`, { force: true }, { idempotencyKey: true })).status).toBe(400);
      const audit = await t.db.query(`SELECT action, business_id, region_id FROM audit_events WHERE resource_id = $1`, [offerPost.id]);
      expect(audit).toEqual([{ action: 'post.published', business_id: w.businessId, region_id: w.regionId }]);
      expect(await feedIds(w.regionId)).toEqual([offerPost.id]);

      for (const status of ['PENDING_REVIEW', 'SUSPENDED'] as const) {
        const unverified = await merchant({ status });
        const p = await draft(unverified);
        const res = await publish(unverified, p.id);
        expect({ status: res.status, code: res.body.error.code }).toEqual({ status: 422, code: 'BUSINESS_NOT_OPERATIONAL' });
      }
    });

    it('edits with optional If-Match (412 when stale), only while not live', async () => {
      const w = await merchant();
      const media = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id });
      const post = await draft(w, { mediaId: media.id });
      const url = `/v1/businesses/${w.businessId}/posts/${post.id}`;

      const stale = await w.client.patch(url, postBody({ title: { en: 'v2' } }), { ifMatch: 7 });
      expect({ status: stale.status, code: stale.body.error.code }).toEqual({ status: 412, code: 'VERSION_CONFLICT' });
      expect((await w.client.patch(url, postBody(), { ifMatch: 'garbage' })).status).toBe(400);
      const v2 = await w.client.patch(url, postBody({ title: { en: 'v2' }, mediaId: media.id }), { ifMatch: 1 });
      expect(v2.status).toBe(200);
      expect(v2.headers.etag).toBe('"2"');
      expect(v2.body.data).toMatchObject({ title: { en: 'v2' }, mediaId: media.id, status: 'DRAFT' });
      // Full replacement: an omitted optional link is cleared.
      const v3 = await w.client.patch(url, postBody({ title: { en: 'v3' }, body: undefined }));
      expect(v3.status).toBe(200);
      expect(v3.headers.etag).toBe('"3"');
      expect(v3.body.data.mediaId).toBeUndefined();
      expect(v3.body.data.media).toBeUndefined();
      expect(v3.body.data.body).toBeUndefined();

      // Two concurrent edits from the same version: exactly one wins.
      const raced = await Promise.all([1, 2].map((i) => w.client.patch(url, postBody({ title: { en: `race ${i}` } }), { ifMatch: 3 })));
      expect(raced.map((r) => r.status).sort()).toEqual([200, 412]);

      expect((await publish(w, post.id)).status).toBe(201);
      const live = await w.client.patch(url, postBody({ title: { en: 'sneaky edit' } }));
      expect({ status: live.status, code: live.body.error.code }).toEqual({ status: 409, code: 'POST_NOT_EDITABLE' });

      // A scheduled post may be edited by a member who can also publish; a pure writer cannot.
      const scheduled = await published(w, { startsAt: iso(days(2)), endsAt: iso(days(3)) });
      const writerUser = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: writerUser.id, role: 'MANAGER', allBranches: true, permissions: ['content.write'] });
      const writer = await t.client().actAs(writerUser.id);
      const sUrl = `/v1/businesses/${w.businessId}/posts/${scheduled.id}`;
      expect((await writer.patch(sUrl, postBody({ startsAt: iso(days(2)), endsAt: iso(days(4)) }))).status).toBe(403);
      const moved = await w.client.patch(sUrl, postBody({ startsAt: iso(days(2)), endsAt: iso(days(4)), title: { en: 'Moved' } }));
      expect(moved.status).toBe(200);
      expect(moved.body.data).toMatchObject({ status: 'PUBLISHED', title: { en: 'Moved' } });
      const brokenEdit = await w.client.patch(sUrl, postBody({ startsAt: iso(days(2)), endsAt: undefined }));
      expect({ status: brokenEdit.status, code: brokenEdit.body.error.code }).toEqual({ status: 422, code: 'POST_INCOMPLETE' });
    });

    it('unpublishes with an audited reason, never re-bumps on republish', async () => {
      const w = await merchant();
      const first = await published(w);
      const second = await published(w);
      expect(await feedIds(w.regionId)).toEqual([second.id, first.id]);

      const url = `/v1/businesses/${w.businessId}/posts/${first.id}/unpublish`;
      expect((await w.client.post(url, {}, { idempotencyKey: true })).status).toBe(400);
      expect((await w.client.post(url, { reason: '' }, { idempotencyKey: true })).status).toBe(400);
      expect((await w.client.post(url, { reason: 'x'.repeat(1001) }, { idempotencyKey: true })).status).toBe(400);
      const res = await w.client.post(url, { reason: 'Sold out for today' }, { idempotencyKey: true });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ id: first.id, status: 'HIDDEN' });
      expect(await feedIds(w.regionId)).toEqual([second.id]);
      const audit = await t.db.one(`SELECT reason, detail FROM audit_events WHERE resource_id = $1 AND action = 'post.unpublished'`, [first.id]);
      expect(audit).toEqual({ reason: 'Sold out for today', detail: { fromStatus: 'PUBLISHED' } });
      const twice = await w.client.post(url, { reason: 'again' }, { idempotencyKey: true });
      expect({ status: twice.status, code: twice.body.error.code }).toEqual({ status: 409, code: 'INVALID_STATE_TRANSITION' });
      const draftOnly = await draft(w);
      expect((await w.client.post(`/v1/businesses/${w.businessId}/posts/${draftOnly.id}/unpublish`, { reason: 'x' }, { idempotencyKey: true })).status).toBe(409);

      // The unpublished post can be edited and published again, keeping its original feed position.
      expect((await w.client.patch(`/v1/businesses/${w.businessId}/posts/${first.id}`, postBody({ title: { en: 'Back in stock' } }))).status).toBe(200);
      expect((await publish(w, first.id)).status).toBe(201);
      expect(await feedIds(w.regionId)).toEqual([second.id, first.id]);
      const managed = await w.client.get(`/v1/businesses/${w.businessId}/management/posts`);
      expect(managed.body.data.map((p: { id: string; status: string }) => [p.id, p.status])).toEqual([
        [draftOnly.id, 'DRAFT'],
        [second.id, 'PUBLISHED'],
        [first.id, 'PUBLISHED'],
      ]);
    });

    it('expires ended posts: out of the feed, EXPIRED for the owner, history only', async () => {
      const w = await merchant();
      const post = await published(w, { startsAt: iso(-hours(2)), endsAt: iso(hours(1)) });
      expect(await feedIds(w.regionId)).toEqual([post.id]);
      await t.db.exec(`UPDATE posts SET starts_at = now() - interval '3 hours', ends_at = now() - interval '1 minute' WHERE id = $1`, [post.id]);
      expect(await feedIds(w.regionId)).toEqual([]);
      const before = await w.client.get(`/v1/businesses/${w.businessId}/management/posts`);
      expect(before.body.data[0]).toMatchObject({ id: post.id, status: 'EXPIRED' });
      expect((await t.db.one(`SELECT status FROM posts WHERE id = $1`, [post.id])).status).toBe('PUBLISHED');

      await t.jobs.runNow(POSTS_EXPIRE_JOB);
      expect(await t.db.one(`SELECT status, version FROM posts WHERE id = $1`, [post.id])).toEqual({ status: 'EXPIRED', version: 3 });
      const edit = await w.client.patch(`/v1/businesses/${w.businessId}/posts/${post.id}`, postBody());
      expect({ status: edit.status, code: edit.body.error.code }).toEqual({ status: 409, code: 'POST_NOT_EDITABLE' });
      expect((await publish(w, post.id)).status).toBe(409);
      expect((await w.client.post(`/v1/businesses/${w.businessId}/posts/${post.id}/unpublish`, { reason: 'tidy up' }, { idempotencyKey: true })).status).toBe(201);
    });
  });

  describe('public feed', () => {
    it('shows only live published posts of verified businesses with approved media, newest first', async () => {
      const w = await merchant();
      const video = await createVideoAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id, durationSeconds: 20 });
      const image = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id });
      const product = await createProduct(t.db, { businessId: w.businessId });
      const videoPost = await published(w, { kind: 'VIDEO', mediaId: video.id, title: { en: 'Pollinating palms' } });
      const imagePost = await published(w, { mediaId: image.id });
      const productPost = await published(w, { kind: 'PRODUCT', productId: product.productId });
      await draft(w);
      await published(w, { startsAt: iso(days(1)), endsAt: iso(days(2)) }); // scheduled, not started
      const elsewhere = await merchant();
      await published(elsewhere);

      const anon = t.client();
      const res = await feed(w.regionId, '', anon);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=60');
      expect(res.body.page).toEqual({ nextCursor: null });
      expect(res.body.data.map((p: { id: string }) => p.id)).toEqual([productPost.id, imagePost.id, videoPost.id]);
      const shownVideo = res.body.data[2];
      expect(Object.keys(shownVideo).sort()).toEqual(['body', 'business', 'businessId', 'endsAt', 'id', 'kind', 'media', 'mediaId', 'startsAt', 'status', 'title']);
      expect(shownVideo).toMatchObject({ status: 'PUBLISHED', kind: 'VIDEO', media: { id: video.id, kind: 'VIDEO', durationSeconds: 20 } });

      // Media later quarantined → the post leaves the feed; product archived → its promotion leaves too.
      await t.db.exec(`UPDATE media_assets SET status = 'QUARANTINED', approved_object_key = NULL WHERE id = $1`, [image.id]);
      await t.db.exec(`UPDATE products SET status = 'ARCHIVED' WHERE id = $1`, [product.productId]);
      expect(await feedIds(w.regionId)).toEqual([videoPost.id]);

      // Suspension removes every post on the next request; reinstatement brings them back.
      await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [w.businessId]);
      expect(await feedIds(w.regionId)).toEqual([]);
      await t.db.exec(`UPDATE businesses SET status = 'VERIFIED' WHERE id = $1`, [w.businessId]);
      expect(await feedIds(w.regionId)).toEqual([videoPost.id]);
      await t.db.exec(`UPDATE regions SET status = 'INACTIVE' WHERE id = $1`, [w.regionId]);
      expect(await feedIds(w.regionId)).toEqual([]);
      await t.db.exec(`UPDATE regions SET status = 'ACTIVE' WHERE id = $1`, [w.regionId]);

      // Empty region and malformed queries.
      expect((await feed(crypto.randomUUID())).body).toEqual({ data: [], page: { nextCursor: null } });
      expect((await t.client().get(`/v1/feed`)).status).toBe(400);
      expect((await feed(w.regionId, '&limit=101')).status).toBe(400);
      expect((await feed(w.regionId, '&limit=0')).status).toBe(400);
      expect((await feed(w.regionId, '&sort=popular')).status).toBe(400);
      const badCursor = await feed(w.regionId, '&cursor=abc');
      expect({ status: badCursor.status, code: badCursor.body.error.code }).toEqual({ status: 400, code: 'INVALID_CURSOR' });
    });

    it('paginates with a stable published_at/id order', async () => {
      const w = await merchant();
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) ids.push((await published(w, { title: { en: `Post ${i}` } })).id);
      // Two posts share the same publication instant: the id breaks the tie.
      await t.db.exec(`UPDATE posts SET published_at = (SELECT published_at FROM posts WHERE id = $1) WHERE id = $2`, [ids[1], ids[2]]);
      const expected = await t.db.query<{ id: string }>(
        `SELECT id FROM posts WHERE business_id = $1 ORDER BY published_at DESC, id DESC`,
        [w.businessId],
      );
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const res = await feed(w.regionId, `&limit=2${cursor ? `&cursor=${cursor}` : ''}`);
        expect(res.status).toBe(200);
        expect(res.body.data.length).toBeLessThanOrEqual(2);
        seen.push(...res.body.data.map((p: { id: string }) => p.id));
        cursor = res.body.page.nextCursor;
        pages++;
      } while (cursor && pages < 10);
      expect(pages).toBe(3);
      expect(seen).toEqual(expected.map((r) => r.id));
      expect(new Set(seen).size).toBe(5);
    });

    it('following=true requires a session and uses only the caller’s follows', async () => {
      const w = await merchant();
      const other = await merchant({ regionId: w.regionId });
      const mine = await published(w);
      await published(other);

      const anon = await feed(w.regionId, '&following=true');
      expect({ status: anon.status, code: anon.body.error.code }).toEqual({ status: 401, code: 'SESSION_REQUIRED' });
      const guest = await t.client().asGuest();
      expect((await feed(w.regionId, '&following=true', guest)).status).toBe(401);
      expect((await feed(w.regionId, '&following=false')).status).toBe(400);

      const visitor = await t.client().actAs((await createUser(t.db)).id);
      const nothing = await feed(w.regionId, '&following=true', visitor);
      expect(nothing.status).toBe(200);
      expect(nothing.body.data).toEqual([]);
      expect(nothing.headers['cache-control']).toBe('private, no-store');
      expect((await visitor.put(`/v1/me/follows/${w.businessId}`)).status).toBe(200);
      expect(await feedIds(w.regionId, '&following=true', visitor)).toEqual([mine.id]);
      // Someone else's follows never leak into my feed.
      const someoneElse = await t.client().actAs((await createUser(t.db)).id);
      expect((await someoneElse.put(`/v1/me/follows/${other.businessId}`)).status).toBe(200);
      expect(await feedIds(w.regionId, '&following=true', visitor)).toEqual([mine.id]);
      // The unfiltered public feed is unchanged for a signed-in visitor.
      expect((await feedIds(w.regionId, '', visitor)).length).toBe(2);
    });

    it('applies moderation HIDE/RESTORE in decision order, independently of the merchant state', async () => {
      const w = await merchant();
      const post = await published(w);
      const managedStatus = async () =>
        (await w.client.get(`/v1/businesses/${w.businessId}/management/posts`)).body.data.find((p: { id: string }) => p.id === post.id).status;

      await publishModerationDecision(t, { resourceType: 'POST', resourceId: post.id, decision: 'DISMISS', regionId: w.regionId });
      const otherRegion = await merchant();
      await publishModerationDecision(t, { resourceType: 'POST', resourceId: post.id, decision: 'HIDE', regionId: otherRegion.regionId });
      await publishModerationDecision(t, { resourceType: 'EVENT', resourceId: post.id, decision: 'HIDE', regionId: w.regionId });
      await t.drainOutbox();
      expect(await feedIds(w.regionId)).toEqual([post.id]);

      await publishModerationDecision(t, { resourceType: 'POST', resourceId: post.id, decision: 'HIDE', regionId: w.regionId, reason: 'Misleading claim' });
      await t.drainOutbox();
      expect(await feedIds(w.regionId)).toEqual([]);
      expect(await managedStatus()).toBe('HIDDEN');
      expect(await t.db.one(`SELECT status, moderation_hidden, moderation_reason, version FROM posts WHERE id = $1`, [post.id])).toEqual({
        status: 'PUBLISHED',
        moderation_hidden: true,
        moderation_reason: 'Misleading claim',
        version: 2,
      });

      // Unpublish + republish cannot clear the moderation hide.
      expect((await w.client.post(`/v1/businesses/${w.businessId}/posts/${post.id}/unpublish`, { reason: 'fixing' }, { idempotencyKey: true })).status).toBe(201);
      expect((await publish(w, post.id)).status).toBe(201);
      expect(await feedIds(w.regionId)).toEqual([]);

      // Reordering: an older HIDE delivered after a newer RESTORE does not win.
      const olderHide = await publishModerationDecision(t, { resourceType: 'POST', resourceId: post.id, decision: 'HIDE', regionId: w.regionId });
      await t.db.exec(`UPDATE outbox_events SET available_at = now() + interval '1 hour' WHERE id = $1`, [olderHide]);
      await new Promise((r) => setTimeout(r, 20));
      await publishModerationDecision(t, { resourceType: 'POST', resourceId: post.id, decision: 'RESTORE', regionId: w.regionId });
      await t.drainOutbox();
      expect(await feedIds(w.regionId)).toEqual([post.id]);
      await t.db.exec(`UPDATE outbox_events SET available_at = now() WHERE id = $1`, [olderHide]);
      await t.drainOutbox();
      expect(await feedIds(w.regionId)).toEqual([post.id]);
      expect(await managedStatus()).toBe('PUBLISHED');

      // RESTORE never republishes a post the merchant unpublished.
      expect((await w.client.post(`/v1/businesses/${w.businessId}/posts/${post.id}/unpublish`, { reason: 'season over' }, { idempotencyKey: true })).status).toBe(201);
      await publishModerationDecision(t, { resourceType: 'POST', resourceId: post.id, decision: 'RESTORE', regionId: w.regionId });
      await t.drainOutbox();
      expect(await feedIds(w.regionId)).toEqual([]);
      expect(await managedStatus()).toBe('HIDDEN');
    });

    it('drops posts whose branch closed or whose offer ended', async () => {
      const w = await merchant();
      const branchPost = await published(w, { branchId: w.branchId });
      const offer = await createPublishedOffer(t.db, { businessId: w.businessId });
      const offerPost = await published(w, { kind: 'LIVE_OFFER', offerId: offer.id });
      expect(await feedIds(w.regionId)).toEqual([offerPost.id, branchPost.id]);

      await t.db.exec(`UPDATE branches SET status = 'CLOSED' WHERE id = $1`, [w.branchId]);
      expect(await feedIds(w.regionId)).toEqual([offerPost.id]);
      await t.db.exec(`UPDATE branches SET status = 'ACTIVE' WHERE id = $1`, [w.branchId]);
      // An ended or paused offer can no longer be promoted through an old post.
      await t.db.exec(`UPDATE offer_versions SET starts_at = now() - interval '2 days', ends_at = now() - interval '1 minute' WHERE offer_id = $1`, [offer.id]);
      expect(await feedIds(w.regionId)).toEqual([branchPost.id]);
      await t.db.exec(`UPDATE offer_versions SET ends_at = now() + interval '1 day' WHERE offer_id = $1`, [offer.id]);
      await t.db.exec(`UPDATE offers SET status = 'PAUSED' WHERE id = $1`, [offer.id]);
      expect(await feedIds(w.regionId)).toEqual([branchPost.id]);
    });
  });
});
