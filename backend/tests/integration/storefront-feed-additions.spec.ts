import { createTestApp, TestApp } from '../support/harness';
import { TestClient } from '../support/client';
import { createMerchantWorld, createRegion, createUser } from '../support/factories/identity';
import { createProduct } from '../support/factories/catalog';
import { createMediaAsset } from '../support/factories/media';
import { postBody } from '../support/factories/content';
import { contractProblems } from '../support/contract';
import { businessInput } from '../support/factories/merchant';

/**
 * backend-A additions for the storefront and Live Liwa (specs/_backend-additions.md):
 * A1/G5 business logo and cover, A2 public post page, A3 feed by business with the publisher's identity.
 */
describe('Storefront and feed additions (A1, A2, A3)', () => {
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

  async function published(w: World, over: Record<string, unknown> = {}) {
    const draft = await w.client.post(`/v1/businesses/${w.businessId}/posts`, postBody(over), { idempotencyKey: true });
    expect(draft.status).toBe(201);
    const res = await w.client.post(`/v1/businesses/${w.businessId}/posts/${draft.body.data.id}/publish`, {}, { idempotencyKey: true });
    expect(res.status).toBe(201);
    return res.body.data as { id: string };
  }

  async function version(w: World): Promise<number> {
    return (await w.client.get(`/v1/businesses/${w.businessId}/management`)).body.data.version;
  }

  describe('A1/G5 business logo and cover', () => {
    it('is null until set; then only approved images of the same business are projected, alt text falls back to the name', async () => {
      const w = await merchant();
      const before = await t.client().get(`/v1/businesses/${w.businessId}`);
      expect(before.status).toBe(200);
      expect(before.body.data).toMatchObject({ logo: null, cover: null });
      expect(contractProblems('Business', before.body.data)).toEqual([]);

      const logo = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id, altEn: 'Palm logo' });
      const cover = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id });
      const patched = await w.client.patch(`/v1/businesses/${w.businessId}`, { logoMediaId: logo.id, coverMediaId: cover.id }, { ifMatch: await version(w) });
      expect(patched.status).toBe(200);
      const name = before.body.data.name;
      const expected = {
        logo: { id: logo.id, kind: 'IMAGE', url: `http://localhost:4000/v1/media/objects/${logo.approvedKey}`, altText: { en: 'Palm logo' } },
        cover: { id: cover.id, kind: 'IMAGE', url: `http://localhost:4000/v1/media/objects/${cover.approvedKey}`, altText: name },
      };
      expect(patched.body.data).toMatchObject(expected);
      const pub = await t.client().get(`/v1/businesses/${w.businessId}`);
      expect(pub.body.data).toMatchObject(expected);
      expect(contractProblems('Business', pub.body.data)).toEqual([]);
      expect((await w.client.get(`/v1/businesses/${w.businessId}/management`)).body.data).toMatchObject(expected);

      // A later quarantine removes it from every projection at once.
      await t.db.exec(`UPDATE media_assets SET status = 'QUARANTINED', approved_object_key = NULL WHERE id = $1`, [logo.id]);
      const after = await t.client().get(`/v1/businesses/${w.businessId}`);
      expect(after.body.data.logo).toBeNull();
      expect(after.body.data.cover).toMatchObject({ id: cover.id });
    });

    it('refuses media that is not an approved image/video of this business (422 MEDIA_NOT_ATTACHABLE)', async () => {
      const w = await merchant();
      const other = await merchant();
      const foreign = await createMediaAsset(t.db, { businessId: other.businessId, regionId: other.regionId, uploadedBy: other.owner.id });
      const processing = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id, status: 'PROCESSING' });
      const document = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id, kind: 'DOCUMENT' });
      for (const bad of [foreign.id, processing.id, document.id, crypto.randomUUID()]) {
        for (const field of ['logoMediaId', 'coverMediaId']) {
          const res = await w.client.patch(`/v1/businesses/${w.businessId}`, { [field]: bad }, { ifMatch: await version(w) });
          expect(res.status).toBe(422);
          expect(res.body.error).toMatchObject({ code: 'MEDIA_NOT_ATTACHABLE', details: [{ assetId: bad }] });
        }
      }
      expect(await version(w)).toBe(1);
      // A business being created owns no media yet: any preset id is refused before anything is stored.
      const owner = await createUser(t.db);
      const c = await t.client().actAs(owner.id);
      const created = await c.post('/v1/businesses', { ...businessInput(w.regionId), logoMediaId: foreign.id }, { idempotencyKey: true });
      expect(created.status).toBe(422);
      expect(created.body.error).toMatchObject({ code: 'MEDIA_NOT_ATTACHABLE', details: [{ field: 'logoMediaId', assetId: foreign.id }] });
      expect(await t.db.query(`SELECT id FROM businesses WHERE owner_user_id = $1`, [owner.id])).toEqual([]);
      const plain = await c.post('/v1/businesses', businessInput(w.regionId), { idempotencyKey: true });
      expect(plain.status).toBe(201);
      expect(plain.body.data).toMatchObject({ logo: null, cover: null });
    });
  });

  describe('A2 public post page', () => {
    it('serves a live post like a feed item, an ended one as EXPIRED, and 404 for everything else', async () => {
      const w = await merchant();
      const image = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id });
      const live = await published(w, { mediaId: image.id });
      const anon = t.client();
      const res = await anon.get(`/v1/posts/${live.id}`);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=60');
      const business = await t.db.one(`SELECT name_en, name_ar, slug FROM businesses WHERE id = $1`, [w.businessId]);
      expect(res.body.data).toMatchObject({
        id: live.id,
        status: 'PUBLISHED',
        business: { id: w.businessId, name: { en: business.name_en, ar: business.name_ar }, slug: business.slug },
        media: { id: image.id, kind: 'IMAGE' },
      });
      expect(contractProblems('Post', res.body.data)).toEqual([]);
      // Same projection as the feed item.
      const feed = await anon.get(`/v1/feed?regionId=${w.regionId}`);
      expect(feed.body.data.find((p: { id: string }) => p.id === live.id)).toEqual(res.body.data);

      // Window ended (computed) or persisted EXPIRED → still readable as EXPIRED, even when its media is gone.
      await t.db.exec(`UPDATE posts SET ends_at = now() - interval '1 minute' WHERE id = $1`, [live.id]);
      await t.db.exec(`UPDATE media_assets SET status = 'QUARANTINED', approved_object_key = NULL WHERE id = $1`, [image.id]);
      const ended = await anon.get(`/v1/posts/${live.id}`);
      expect(ended.status).toBe(200);
      expect(ended.body.data.status).toBe('EXPIRED');
      expect(ended.body.data).not.toHaveProperty('media');
      const persisted = await published(w);
      await t.db.exec(`UPDATE posts SET status = 'EXPIRED' WHERE id = $1`, [persisted.id]);
      expect((await anon.get(`/v1/posts/${persisted.id}`)).body.data.status).toBe('EXPIRED');

      // A live post follows the feed rules: media no longer publishable → not visible.
      const photo = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id });
      const withMedia = await published(w, { mediaId: photo.id });
      await t.db.exec(`UPDATE media_assets SET status = 'QUARANTINED', approved_object_key = NULL WHERE id = $1`, [photo.id]);
      expect((await anon.get(`/v1/posts/${withMedia.id}`)).status).toBe(404);

      // Drafts, scheduled, unpublished, moderation-hidden, suspended business, unknown and malformed ids → 404.
      const draft = await w.client.post(`/v1/businesses/${w.businessId}/posts`, postBody(), { idempotencyKey: true });
      const scheduled = await published(w, { startsAt: new Date(Date.now() + 86_400_000).toISOString(), endsAt: new Date(Date.now() + 2 * 86_400_000).toISOString() });
      const unpublished = await published(w);
      expect((await w.client.post(`/v1/businesses/${w.businessId}/posts/${unpublished.id}/unpublish`, { reason: 'Sold out' }, { idempotencyKey: true })).status).toBe(201);
      const hidden = await published(w);
      await t.db.exec(`UPDATE posts SET moderation_hidden = true WHERE id = $1`, [hidden.id]);
      for (const id of [draft.body.data.id, scheduled.id, unpublished.id, hidden.id, crypto.randomUUID(), 'not-a-uuid']) {
        expect((await anon.get(`/v1/posts/${id}`)).status).toBe(404);
      }
      const suspended = await merchant();
      const theirs = await published(suspended);
      expect((await anon.get(`/v1/posts/${theirs.id}`)).status).toBe(200);
      await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [suspended.businessId]);
      expect((await anon.get(`/v1/posts/${theirs.id}`)).status).toBe(404);
    });
  });

  describe('A3 feed by business', () => {
    it('narrows the region feed to one business and names the publisher on every item', async () => {
      const region = await createRegion(t.db);
      const a = await merchant({ regionId: region.id });
      const b = await merchant({ regionId: region.id });
      const a1 = await published(a);
      const b1 = await published(b);
      const a2 = await published(a);
      const all = await t.client().get(`/v1/feed?regionId=${region.id}`);
      expect(all.body.data.map((p: { id: string }) => p.id)).toEqual([a2.id, b1.id, a1.id]);
      for (const p of all.body.data) expect(p.business).toEqual({ id: p.businessId, name: expect.any(Object), slug: expect.any(String) });

      const onlyA = await t.client().get(`/v1/feed?regionId=${region.id}&businessId=${a.businessId}`);
      expect(onlyA.status).toBe(200);
      expect(onlyA.headers['cache-control']).toBe('public, max-age=60');
      expect(onlyA.body.data.map((p: { id: string }) => p.id)).toEqual([a2.id, a1.id]);
      const paged = await t.client().get(`/v1/feed?regionId=${region.id}&businessId=${a.businessId}&limit=1`);
      expect(paged.body.data.map((p: { id: string }) => p.id)).toEqual([a2.id]);
      const next = await t.client().get(`/v1/feed?regionId=${region.id}&businessId=${a.businessId}&limit=1&cursor=${paged.body.page.nextCursor}`);
      expect(next.body.data.map((p: { id: string }) => p.id)).toEqual([a1.id]);
      expect(next.body.page.nextCursor).toBeNull();

      // A business of another region yields nothing in this region; a malformed id is a 400.
      const elsewhere = await merchant();
      await published(elsewhere);
      expect((await t.client().get(`/v1/feed?regionId=${region.id}&businessId=${elsewhere.businessId}`)).body.data).toEqual([]);
      expect((await t.client().get(`/v1/feed?regionId=${region.id}&businessId=nope`)).status).toBe(400);
    });

    it('drops a product promotion once the product is hidden by moderation (A11 link rule)', async () => {
      const w = await merchant();
      const product = await createProduct(t.db, { businessId: w.businessId });
      const promo = await published(w, { kind: 'PRODUCT', productId: product.productId });
      expect((await t.client().get(`/v1/feed?regionId=${w.regionId}`)).body.data.map((p: { id: string }) => p.id)).toEqual([promo.id]);
      await t.db.exec(`UPDATE products SET moderation_hidden = true, moderation_reason = 'test', moderated_at = now() WHERE id = $1`, [product.productId]);
      expect((await t.client().get(`/v1/feed?regionId=${w.regionId}`)).body.data).toEqual([]);
      expect((await t.client().get(`/v1/posts/${promo.id}`)).status).toBe(404);
      // A hidden product cannot be promoted by a new post either.
      const draft = await w.client.post(`/v1/businesses/${w.businessId}/posts`, postBody({ kind: 'PRODUCT', productId: product.productId }), { idempotencyKey: true });
      expect(draft.status).toBe(201);
      const publish = await w.client.post(`/v1/businesses/${w.businessId}/posts/${draft.body.data.id}/publish`, {}, { idempotencyKey: true });
      expect(publish.status).toBe(422);
      expect(publish.body.error.code).toBe('PRODUCT_NOT_LINKABLE');
    });
  });
});
