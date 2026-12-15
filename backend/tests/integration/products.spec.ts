import { createTestApp, TestApp } from '../support/harness';
import { addMember, createBusiness, createMerchantWorld, createUser } from '../support/factories/identity';
import { createProduct, setStock } from '../support/factories/catalog';
import { createMediaAsset } from '../support/factories/media';
import { createCheckoutWithLines } from '../support/factories/commerce-fixtures';
import { ProductsService } from '../../src/features/products/products.service';

describe('BE-006 products, variants and prices', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  const productBody = (over: Record<string, unknown> = {}) => ({
    name: { en: 'Khalas dates 1kg (synthetic)', ar: 'تمر خلاص' },
    description: { en: 'Synthetic test product' },
    category: 'DATES',
    attributes: { origin: 'Liwa' },
    ...over,
  });
  const variantBody = (over: Record<string, unknown> = {}) => ({
    sku: `SKU-${Math.random().toString(36).slice(2, 10)}`,
    label: '1 kg box',
    priceMinor: 4500,
    currency: 'AED',
    unit: 'box',
    ...over,
  });

  async function merchant(status: 'VERIFIED' | 'DRAFT' | 'SUSPENDED' = 'VERIFIED') {
    const w = await createMerchantWorld(t.db, { status });
    const owner = await t.client().actAs(w.owner.id);
    return { ...w, owner: Object.assign(owner, { id: w.owner.id }) };
  }

  async function newProduct(w: Awaited<ReturnType<typeof merchant>>, over: Record<string, unknown> = {}) {
    const res = await w.owner.post(`/v1/businesses/${w.businessId}/products`, productBody(over), { idempotencyKey: true });
    expect(res.status).toBe(201);
    return res.body.data;
  }

  async function newVariant(w: Awaited<ReturnType<typeof merchant>>, productId: string, over: Record<string, unknown> = {}) {
    const res = await w.owner.post(`/v1/businesses/${w.businessId}/products/${productId}/variants`, variantBody(over), { idempotencyKey: true });
    expect(res.status).toBe(201);
    return res.body.data;
  }

  /** Puts a product on sale (needs an active variant since A11); returns the new product version. */
  async function publish(w: Awaited<ReturnType<typeof merchant>>, productId: string, over: Record<string, unknown> = {}) {
    const current = await w.owner.get(`/v1/businesses/${w.businessId}/catalog/${productId}`);
    const res = await w.owner.patch(`/v1/businesses/${w.businessId}/products/${productId}`, productBody({ ...over, status: 'ACTIVE' }), {
      ifMatch: current.body.data.version,
    });
    expect(res.status).toBe(200);
    return res.body.data.version as number;
  }

  describe('managed catalog', () => {
    it('creates a draft product with localized fields, ETag and idempotent replay', async () => {
      const w = await merchant();
      const key = 'create-product-0001';
      const res = await w.owner.post(`/v1/businesses/${w.businessId}/products`, productBody(), { idempotencyKey: key });
      expect(res.status).toBe(201);
      expect(res.headers.etag).toBe('"1"');
      expect(res.body.data).toMatchObject({
        businessId: w.businessId,
        name: { en: 'Khalas dates 1kg (synthetic)', ar: 'تمر خلاص' },
        description: { en: 'Synthetic test product' },
        category: 'DATES',
        attributes: { origin: 'Liwa' },
        status: 'DRAFT',
        variants: [],
        mediaIds: [],
        media: [],
        version: 1,
      });
      const replay = await w.owner.post(`/v1/businesses/${w.businessId}/products`, productBody(), { idempotencyKey: key });
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.id).toBe(res.body.data.id);
      const changed = await w.owner.post(`/v1/businesses/${w.businessId}/products`, productBody({ category: 'OTHER' }), { idempotencyKey: key });
      expect(changed.status).toBe(409);
      expect(changed.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
      expect((await t.db.one(`SELECT count(*)::int n FROM products WHERE business_id = $1`, [w.businessId])).n).toBe(1);
    });

    it('rejects invalid input, unknown fields and money outside bounds', async () => {
      const w = await merchant();
      const url = `/v1/businesses/${w.businessId}/products`;
      for (const body of [
        productBody({ name: { en: '' } }),
        productBody({ name: { en: 'x', fr: 'y' } }),
        productBody({ category: 'x'.repeat(101) }),
        productBody({ ownerId: w.owner.id }),
        productBody({ mediaIds: ['not-a-uuid'] }),
        { category: 'DATES' },
      ]) {
        expect((await w.owner.post(url, body, { idempotencyKey: true })).status).toBe(400);
      }
      expect((await w.owner.post(url, productBody())).status).toBe(400); // Idempotency-Key required
      expect((await w.owner.post(url, productBody({ status: 'ARCHIVED' }), { idempotencyKey: true })).status).toBe(422);

      const product = await newProduct(w);
      const vurl = `/v1/businesses/${w.businessId}/products/${product.id}/variants`;
      for (const over of [
        { priceMinor: -1 },
        { priceMinor: 9_000_000_000_001 },
        { priceMinor: 12.5 },
        { priceMinor: '4500' },
        { currency: 'USD' },
        { sku: '' },
        { sku: 'x'.repeat(101) },
        { unit: '' },
        { cost: 1 },
      ]) {
        const res = await w.owner.post(vurl, variantBody(over), { idempotencyKey: true });
        expect([res.status, over]).toEqual([400, over]);
      }
      const max = await w.owner.post(vurl, variantBody({ priceMinor: 9_000_000_000_000 }), { idempotencyKey: true });
      expect(max.status).toBe(201);
      expect(max.body.data.priceMinor).toBe(9_000_000_000_000);
    });

    it('enforces membership (404), permission (403) and authentication (401)', async () => {
      const w = await merchant();
      const other = await merchant();
      const product = await newProduct(w);
      const url = `/v1/businesses/${w.businessId}/products`;

      expect((await other.owner.post(url, productBody(), { idempotencyKey: true })).status).toBe(404);
      expect((await other.owner.get(`/v1/businesses/${w.businessId}/catalog`)).status).toBe(404);
      expect((await other.owner.get(`/v1/businesses/${w.businessId}/catalog/${product.id}`)).status).toBe(404);
      // Using one's own business id with another business's product id is still invisible.
      expect((await other.owner.get(`/v1/businesses/${other.businessId}/catalog/${product.id}`)).status).toBe(404);
      expect((await other.owner.patch(`/v1/businesses/${other.businessId}/products/${product.id}`, productBody(), { ifMatch: 1 })).status).toBe(404);
      expect(
        (await other.owner.post(`/v1/businesses/${other.businessId}/products/${product.id}/variants`, variantBody(), { idempotencyKey: true })).status,
      ).toBe(404);

      const staffUser = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: staffUser.id, role: 'STAFF', allBranches: true });
      const staff = await t.client().actAs(staffUser.id);
      expect((await staff.get(`/v1/businesses/${w.businessId}/catalog`)).status).toBe(200); // products.read is a staff default
      expect((await staff.post(url, productBody(), { idempotencyKey: true })).status).toBe(403);

      const anon = t.client();
      expect((await anon.get(`/v1/businesses/${w.businessId}/catalog`)).status).toBe(401);
    });

    it('updates with If-Match, increments versions and rejects stale or concurrent edits (412)', async () => {
      const w = await merchant();
      const product = await newProduct(w);
      const url = `/v1/businesses/${w.businessId}/products/${product.id}`;
      expect((await w.owner.patch(url, productBody({ name: { en: 'Renamed' } }))).status).toBe(400); // If-Match required
      const ok = await w.owner.patch(url, productBody({ name: { en: 'Renamed' } }), { ifMatch: 1 });
      expect(ok.status).toBe(200);
      expect(ok.headers.etag).toBe('"2"');
      expect(ok.body.data).toMatchObject({ name: { en: 'Renamed' }, version: 2, description: { en: 'Synthetic test product' } });
      const stale = await w.owner.patch(url, productBody({ name: { en: 'Stale edit' } }), { ifMatch: 1 });
      expect(stale.status).toBe(412);
      expect(stale.body.error).toMatchObject({ code: 'VERSION_CONFLICT', details: [{ currentVersion: 2 }] });

      const results = await Promise.all(
        ['Edit A', 'Edit B', 'Edit C'].map((name) => w.owner.patch(url, productBody({ name: { en: name } }), { ifMatch: 2 })),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 412, 412]);
      const saved = await w.owner.get(`/v1/businesses/${w.businessId}/catalog/${product.id}`);
      expect(saved.headers.etag).toBe('"3"');
      expect(saved.body.data.name.en).toBe(results.find((r) => r.status === 200)!.body.data.name.en);
    });

    it('publishing requires a verified business (BR-008)', async () => {
      const draft = await merchant('DRAFT');
      const p = await newProduct(draft); // a draft business may prepare its catalog
      const res = await draft.owner.patch(`/v1/businesses/${draft.businessId}/products/${p.id}`, productBody({ status: 'ACTIVE' }), { ifMatch: 1 });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('BUSINESS_NOT_OPERATIONAL');
      const created = await draft.owner.post(`/v1/businesses/${draft.businessId}/products`, productBody({ status: 'ACTIVE' }), { idempotencyKey: true });
      expect(created.status).toBe(422);
    });

    it('variants: SKU unique per business, price changes need products.price.write and bump versions', async () => {
      const w = await merchant();
      const product = await newProduct(w);
      const v = await newVariant(w, product.id, { sku: 'DATES-1KG', taxCode: 'VAT5' });
      expect(v).toMatchObject({ sku: 'DATES-1KG', priceMinor: 4500, currency: 'AED', unit: 'box', taxCode: 'VAT5', active: true, version: 1, productId: product.id });
      const dup = await w.owner.post(`/v1/businesses/${w.businessId}/products/${product.id}/variants`, variantBody({ sku: 'DATES-1KG' }), { idempotencyKey: true });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('SKU_ALREADY_EXISTS');
      // Same SKU in another business is fine (uniqueness is per business).
      const other = await merchant();
      const op = await newProduct(other);
      await newVariant(other, op.id, { sku: 'DATES-1KG' });

      const vurl = `/v1/businesses/${w.businessId}/variants/${v.id}`;
      const managerUser = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: managerUser.id, role: 'MANAGER', permissions: ['products.write'], allBranches: true });
      const manager = await t.client().actAs(managerUser.id);
      const denied = await manager.patch(vurl, variantBody({ sku: 'DATES-1KG', priceMinor: 5000 }), { ifMatch: 1 });
      expect(denied.status).toBe(403);

      const pricerUser = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: pricerUser.id, role: 'MANAGER', permissions: ['products.price.write'], allBranches: true });
      const pricer = await t.client().actAs(pricerUser.id);
      const priced = await pricer.patch(vurl, { sku: 'DATES-1KG', label: '1 kg box', priceMinor: 5000, currency: 'AED', unit: 'box' }, { ifMatch: 1 });
      expect(priced.status).toBe(200);
      expect(priced.headers.etag).toBe('"2"');
      expect(priced.body.data).toMatchObject({ priceMinor: 5000, version: 2, taxCode: 'VAT5' });
      // Descriptive changes additionally need products.write.
      const relabel = await pricer.patch(vurl, variantBody({ sku: 'DATES-1KG', label: 'Renamed', priceMinor: 5000, unit: 'box' }), { ifMatch: 2 });
      expect(relabel.status).toBe(403);
      const stale = await w.owner.patch(vurl, variantBody({ sku: 'DATES-1KG', priceMinor: 4000, unit: 'box' }), { ifMatch: 1 });
      expect(stale.status).toBe(412);
      const deactivate = await w.owner.patch(vurl, variantBody({ sku: 'DATES-1KG', priceMinor: 5000, unit: 'box', label: '1 kg box', active: false }), { ifMatch: 2 });
      expect(deactivate.status).toBe(200);
      expect(deactivate.body.data).toMatchObject({ active: false, version: 3 });
      expect((await other.owner.patch(`/v1/businesses/${other.businessId}/variants/${v.id}`, variantBody(), { ifMatch: 3 })).status).toBe(404);
    });

    it('archives instead of deleting; history and open checkout snapshots are never rewritten (T-006)', async () => {
      const w = await merchant();
      const product = await newProduct(w);
      const v = await newVariant(w, product.id, { priceMinor: 4500 });
      const published = await publish(w, product.id);
      const snapshot = { sku: v.sku, name: 'Khalas dates 1kg (synthetic)', unitPriceMinor: 4500 };
      const checkout = await createCheckoutWithLines(t.db, {
        regionId: w.regionId,
        businessId: w.businessId,
        branchId: w.branchId,
        lines: [{ variantId: v.id, quantity: 2, unitPriceMinor: 4500, snapshot }],
      });
      const repriced = await w.owner.patch(`/v1/businesses/${w.businessId}/variants/${v.id}`, variantBody({ sku: v.sku, priceMinor: 6000 }), { ifMatch: 1 });
      expect(repriced.status).toBe(200);
      const archived = await w.owner.patch(`/v1/businesses/${w.businessId}/products/${product.id}`, productBody({ status: 'ARCHIVED' }), { ifMatch: published });
      expect(archived.status).toBe(200);
      expect(archived.body.data.status).toBe('ARCHIVED');
      const line = await t.db.one(`SELECT unit_price_minor, snapshot FROM checkout_lines WHERE id = $1`, [checkout.lineIds[0]]);
      expect(line).toEqual({ unit_price_minor: 4500, snapshot });
      // Still readable for the owner and still resolvable for history; hidden from the public.
      expect((await w.owner.get(`/v1/businesses/${w.businessId}/catalog/${product.id}`)).body.data.status).toBe('ARCHIVED');
      expect((await t.client().get(`/v1/products/${product.id}`)).status).toBe(404);
      const sellable = await t.app.get(ProductsService).getSellableVariants(w.businessId, [v.id]);
      expect(sellable).toEqual([expect.objectContaining({ variantId: v.id, unitPriceMinor: 6000, productStatus: 'ARCHIVED', active: true })]);
      const addVariant = await w.owner.post(`/v1/businesses/${w.businessId}/products/${product.id}/variants`, variantBody(), { idempotencyKey: true });
      expect(addVariant.status).toBe(422);
    });

    it('paginates the managed catalog with a stable cursor, including drafts and archived products', async () => {
      const w = await merchant();
      const ids: string[] = [];
      for (const status of ['DRAFT', 'ACTIVE', 'DRAFT', 'ACTIVE', 'DRAFT']) {
        const p = await newProduct(w);
        if (status === 'ACTIVE') {
          await newVariant(w, p.id);
          await publish(w, p.id);
        }
        ids.push(p.id);
      }
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const query: string = cursor ? `?limit=2&cursor=${cursor}` : '?limit=2';
        const res = await w.owner.get(`/v1/businesses/${w.businessId}/catalog${query}`);
        expect(res.status).toBe(200);
        expect(res.body.data.length).toBeLessThanOrEqual(2);
        seen.push(...res.body.data.map((p: { id: string }) => p.id));
        cursor = res.body.page.nextCursor;
      } while (cursor);
      expect(seen).toEqual([...ids].reverse());
      expect((await w.owner.get(`/v1/businesses/${w.businessId}/catalog?cursor=garbage`)).status).toBe(400);
      expect((await w.owner.get(`/v1/businesses/${w.businessId}/catalog?limit=101`)).status).toBe(400);
    });
  });

  describe('public projections', () => {
    it('lists only ACTIVE products with active variants of VERIFIED businesses', async () => {
      const w = await merchant();
      const active = await newProduct(w, { name: { en: 'Visible dates' } });
      const v1 = await newVariant(w, active.id, { priceMinor: 3000 });
      const hiddenVariant = await newVariant(w, active.id, { priceMinor: 3500 });
      await w.owner.patch(`/v1/businesses/${w.businessId}/variants/${hiddenVariant.id}`, variantBody({ sku: hiddenVariant.sku, active: false }), { ifMatch: 1 });
      await publish(w, active.id, { name: { en: 'Visible dates' } });
      await setStock(t.db, { businessId: w.businessId, branchId: w.branchId, variantId: v1.id, onHand: 7 });
      const draft = await newProduct(w, { name: { en: 'Draft dates' } });
      await newVariant(w, draft.id);
      const archived = await newProduct(w, { name: { en: 'Archived dates' } });
      await newVariant(w, archived.id);
      const archivedVersion = await publish(w, archived.id, { name: { en: 'Archived dates' } });
      await w.owner.patch(`/v1/businesses/${w.businessId}/products/${archived.id}`, productBody({ status: 'ARCHIVED' }), { ifMatch: archivedVersion });
      // A11: a product without an active price option cannot go on sale (created ACTIVE or published later).
      const noVariants = await w.owner.post(`/v1/businesses/${w.businessId}/products`, productBody({ status: 'ACTIVE', name: { en: 'No variants yet' } }), { idempotencyKey: true });
      expect(noVariants.status).toBe(422);
      expect(noVariants.body.error.code).toBe('NO_ACTIVE_VARIANTS');

      const anon = t.client();
      const res = await anon.get(`/v1/businesses/${w.businessId}/products`);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=10');
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0]).toMatchObject({ id: active.id, status: 'ACTIVE', name: { en: 'Visible dates' } });
      expect(res.body.data[0].variants).toEqual([expect.objectContaining({ id: v1.id, active: true, priceMinor: 3000, availableQuantity: 7 })]);
      const single = await anon.get(`/v1/products/${active.id}`);
      expect(single.status).toBe(200);
      expect(single.headers['cache-control']).toBe('public, max-age=10');
      expect(single.body.data).not.toHaveProperty('moderation');
      expect(single.body.data.variants).toHaveLength(1);
      for (const hidden of [draft.id, archived.id]) expect((await anon.get(`/v1/products/${hidden}`)).status).toBe(404);
      expect((await anon.get(`/v1/products/not-a-uuid`)).status).toBe(404);

      // The managed view still sees everything.
      const managed = await w.owner.get(`/v1/businesses/${w.businessId}/catalog/${active.id}`);
      expect(managed.body.data.variants.map((v: { active: boolean }) => v.active)).toEqual([true, false]);
    });

    it('hides catalogs of businesses that are not verified', async () => {
      for (const status of ['DRAFT', 'SUSPENDED'] as const) {
        const region = (await createMerchantWorld(t.db)).regionId;
        const owner = await createUser(t.db);
        const b = await createBusiness(t.db, { ownerId: owner.id, regionId: region, status });
        const p = await createProduct(t.db, { businessId: b.id, status: 'ACTIVE' });
        expect((await t.client().get(`/v1/businesses/${b.id}/products`)).status).toBe(404);
        expect((await t.client().get(`/v1/products/${p.productId}`)).status).toBe(404);
      }
    });

    it('attaches only approved media of the same business and projects public URLs', async () => {
      const w = await merchant();
      const other = await merchant();
      const own = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id, altEn: 'Dates in a box' });
      const noAlt = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id });
      const foreign = await createMediaAsset(t.db, { businessId: other.businessId, regionId: other.regionId, uploadedBy: other.owner.id });
      const quarantined = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id, status: 'QUARANTINED' });
      const processing = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id, status: 'PROCESSING' });
      const document = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id, kind: 'DOCUMENT' });

      const url = `/v1/businesses/${w.businessId}/products`;
      for (const bad of [foreign.id, quarantined.id, processing.id, document.id]) {
        const res = await w.owner.post(url, productBody({ mediaIds: [own.id, bad] }), { idempotencyKey: true });
        expect(res.status).toBe(422);
        expect(res.body.error).toMatchObject({ code: 'MEDIA_NOT_ATTACHABLE', details: [{ field: 'mediaIds', assetId: bad }] });
      }
      expect((await w.owner.post(url, productBody({ mediaIds: [own.id, own.id] }), { idempotencyKey: true })).status).toBe(400);

      const product = await newProduct(w, { mediaIds: [noAlt.id, own.id] });
      await newVariant(w, product.id);
      await publish(w, product.id, { mediaIds: [noAlt.id, own.id] });
      expect(product.mediaIds).toEqual([noAlt.id, own.id]);
      const pub = await t.client().get(`/v1/products/${product.id}`);
      expect(pub.body.data.media).toEqual([
        { id: noAlt.id, kind: 'IMAGE', url: `http://localhost:4000/v1/media/objects/${noAlt.approvedKey}`, altText: { en: 'Khalas dates 1kg (synthetic)', ar: 'تمر خلاص' } },
        { id: own.id, kind: 'IMAGE', url: `http://localhost:4000/v1/media/objects/${own.approvedKey}`, altText: { en: 'Dates in a box' } },
      ]);
      // A later quarantine removes the asset from every public projection immediately.
      await t.db.exec(`UPDATE media_assets SET status = 'QUARANTINED', approved_object_key = NULL WHERE id = $1`, [own.id]);
      const after = await t.client().get(`/v1/products/${product.id}`);
      expect(after.body.data.mediaIds).toEqual([noAlt.id]);
      expect(after.body.data.media.map((m: { id: string }) => m.id)).toEqual([noAlt.id]);
    });

    it('getSellableVariants returns only variants of the requested business', async () => {
      const w = await merchant();
      const other = await merchant();
      const mine = await createProduct(t.db, { businessId: w.businessId, priceMinor: 1234, sku: `MINE-${Date.now()}` });
      const theirs = await createProduct(t.db, { businessId: other.businessId });
      const rows = await t.app.get(ProductsService).getSellableVariants(w.businessId, [mine.variantId, theirs.variantId, 'junk']);
      expect(rows).toEqual([
        {
          variantId: mine.variantId,
          productId: mine.productId,
          sku: expect.stringMatching(/^MINE-/),
          label: '1 kg box',
          productNameEn: 'Khalas dates 1kg (synthetic)',
          productNameAr: 'تمر خلاص',
          unitPriceMinor: 1234,
          taxCode: null,
          unit: 'item',
          active: true,
          moderationHidden: false,
          productStatus: 'ACTIVE',
          variantVersion: 1,
        },
      ]);
    });
  });
});
