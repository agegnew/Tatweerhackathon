import { createTestApp, TestApp } from '../support/harness';
import { addMember, createMerchantWorld, createUser } from '../support/factories/identity';
import { createProduct } from '../support/factories/catalog';
import { createMediaAsset, makeJpeg, PLANTED_GPS } from '../support/factories/media';
import { AiDraftPrompt, AiTextProvider, PhotoInput } from '../../src/features/content-assist/ai-text-provider';
import { MediaStorage } from '../../src/core/storage/media-storage';

describe('BE-040 optional merchant listing and translation drafts', () => {
  let t: TestApp;
  let provider: AiTextProvider;
  beforeAll(async () => {
    t = await createTestApp();
    provider = t.app.get(AiTextProvider);
  });
  afterAll(() => t.close());
  afterEach(() => jest.restoreAllMocks());

  async function world() {
    const w = await createMerchantWorld(t.db);
    const product = await createProduct(t.db, { businessId: w.businessId, nameEn: 'Khalas dates 1kg (synthetic)', priceMinor: 4567 });
    await t.db.exec(`UPDATE products SET attributes = '{"weight":"1 kg"}' WHERE id = $1`, [product.productId]);
    const owner = await t.client().actAs(w.owner.id);
    return { ...w, owner, productId: product.productId };
  }

  const url = (businessId: string) => `/v1/businesses/${businessId}/content-drafts`;

  it('is disabled by default: 503 AI_DRAFTS_UNAVAILABLE and the product is untouched', async () => {
    const w = await world();
    const res = await w.owner.post(url(w.businessId), { productId: w.productId, targetLocale: 'ar' }, { idempotencyKey: true });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('AI_DRAFTS_UNAVAILABLE');
    const p = await t.db.one(`SELECT version, description_ar FROM products WHERE id = $1`, [w.productId]);
    expect(p).toEqual({ version: 1, description_ar: null });
  });

  it('returns an owner-approval draft built from approved product fields only, without applying it', async () => {
    const w = await world();
    let seen: AiDraftPrompt | undefined;
    const spy = jest.spyOn(provider, 'draft').mockImplementation(async (prompt) => {
      seen = prompt;
      return { text: 'تمر خلاص من كشك التمور، علبة 1 كغ.', model: 'claude-opus-5-5' };
    });

    const key = 'ai-draft-key-0001';
    const body = { productId: w.productId, targetLocale: 'ar', instructions: 'Keep it short and warm.' };
    const res = await w.owner.post(url(w.businessId), body, { idempotencyKey: key });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ text: 'تمر خلاص من كشك التمور، علبة 1 كغ.', locale: 'ar', requiresOwnerApproval: true });

    // Prompt: this product's own fields, the fact rules, no price, no customer/order data.
    expect(seen!.system).toContain('Use only the facts inside <product_facts>');
    expect(seen!.user).toContain('Khalas dates 1kg (synthetic)');
    expect(seen!.user).toContain('"weight": "1 kg"');
    expect(seen!.user).toContain('Modern Standard Arabic');
    expect(seen!.user).toContain('Keep it short and warm.');
    expect(seen!.user).not.toMatch(/4567|45\.67|price/i);
    expect(seen!.user).not.toMatch(/phone|customer|order/i);

    // Never applied or published automatically.
    const p = await t.db.one(`SELECT version, description_ar, status FROM products WHERE id = $1`, [w.productId]);
    expect(p).toEqual({ version: 1, description_ar: null, status: 'ACTIVE' });

    // Idempotent replay: same response, provider not called again.
    const replay = await w.owner.post(url(w.businessId), body, { idempotencyKey: key });
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(res.body);
    expect(spy).toHaveBeenCalledTimes(1);

    // Audit metadata only — the draft text is not stored.
    const audit = await t.db.query<{ detail: Record<string, unknown> }>(
      `SELECT detail FROM audit_events WHERE action = 'content.ai_draft.created' AND resource_id = $1`,
      [w.productId],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0].detail).toMatchObject({ targetLocale: 'ar', model: 'claude-opus-5-5', characters: 34 });
    expect(JSON.stringify(audit[0].detail)).not.toContain('تمر');
  });

  it('provider failure is a retryable 503 and manual editing keeps working', async () => {
    const w = await world();
    jest.spyOn(provider, 'draft').mockRejectedValueOnce(new Error('socket hang up'));
    const key = 'ai-draft-key-fail-01';
    const body = { productId: w.productId, targetLocale: 'en' };
    const failed = await w.owner.post(url(w.businessId), body, { idempotencyKey: key });
    expect(failed.status).toBe(503);
    expect(failed.body.error.code).toBe('AI_DRAFT_UNAVAILABLE');

    // The failed attempt is not replayed: the same key can retry once the provider recovers.
    jest.spyOn(provider, 'draft').mockResolvedValueOnce({ text: 'Khalas dates in a 1 kg box.', model: 'claude-opus-5-5' });
    const retried = await w.owner.post(url(w.businessId), body, { idempotencyKey: key });
    expect(retried.status).toBe(201);

    const edit = await w.owner.patch(
      `/v1/businesses/${w.businessId}/products/${w.productId}`,
      { name: { en: 'Khalas dates 1kg (synthetic)' }, description: { en: 'Written by hand.' }, category: 'DATES' },
      { ifMatch: 1 },
    );
    expect(edit.status).toBe(200);
  });

  it('is scoped to the business and needs content.write', async () => {
    const w = await world();
    const other = await world();
    const spy = jest.spyOn(provider, 'draft').mockResolvedValue({ text: 'draft', model: 'm' });
    const body = { productId: w.productId, targetLocale: 'en' };

    // Another merchant: not a member here, and cannot draft from this product through its own business.
    expect((await other.owner.post(url(w.businessId), body, { idempotencyKey: true })).status).toBe(404);
    expect((await other.owner.post(url(other.businessId), body, { idempotencyKey: true })).status).toBe(404);

    const readOnly = await createUser(t.db);
    await addMember(t.db, { businessId: w.businessId, userId: readOnly.id, role: 'STAFF', permissions: ['products.read'], allBranches: true });
    const staff = await t.client().actAs(readOnly.id);
    expect((await staff.post(url(w.businessId), body, { idempotencyKey: true })).status).toBe(403);

    const writer = await createUser(t.db);
    await addMember(t.db, { businessId: w.businessId, userId: writer.id, role: 'MANAGER', permissions: ['content.write'], allBranches: true });
    const contentManager = await t.client().actAs(writer.id);
    expect((await contentManager.post(url(w.businessId), body, { idempotencyKey: true })).status).toBe(201);

    expect((await t.client().post(url(w.businessId), body, { idempotencyKey: true })).status).toBe(401);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('validates input and rate-limits per user', async () => {
    const w = await world();
    jest.spyOn(provider, 'draft').mockResolvedValue({ text: 'draft', model: 'm' });
    const bad = await w.owner.post(url(w.businessId), { productId: w.productId, targetLocale: 'fr' }, { idempotencyKey: true });
    expect(bad.status).toBe(400);
    const long = await w.owner.post(
      url(w.businessId),
      { productId: w.productId, targetLocale: 'en', instructions: 'x'.repeat(2001) },
      { idempotencyKey: true },
    );
    expect(long.status).toBe(400);

    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) {
      statuses.push((await w.owner.post(url(w.businessId), { productId: w.productId, targetLocale: 'en' }, { idempotencyKey: true })).status);
    }
    expect(statuses.slice(0, 20).every((s) => s === 201)).toBe(true);
    expect(statuses[20]).toBe(429);
  });
});

describe('Snap to add: a product photo read into an editable draft', () => {
  let t: TestApp;
  let provider: AiTextProvider;
  let storage: MediaStorage;
  beforeAll(async () => {
    t = await createTestApp();
    provider = t.app.get(AiTextProvider);
    storage = t.app.get(MediaStorage);
  });
  afterAll(() => t.close());
  afterEach(() => jest.restoreAllMocks());

  const url = (businessId: string) => `/v1/businesses/${businessId}/product-drafts`;
  const raw = {
    recognized: true,
    nameEn: '  Sidr honey,   500 g jar ',
    nameAr: 'عسل سدر، برطمان 500 غ',
    descriptionEn: 'Dark Sidr honey in a glass jar.',
    descriptionAr: 'عسل سدر داكن في برطمان زجاجي.',
    category: 'HONEY' as const,
    categoryOther: '',
    unit: 'jar' as const,
    priceAed: 84.8,
  };

  /** A merchant world with one stored photo (GPS in its EXIF) owned by the business. */
  async function world(status: 'PROCESSING' | 'APPROVED' | 'REJECTED' | 'PENDING_UPLOAD' = 'PROCESSING', kind: 'IMAGE' | 'DOCUMENT' = 'IMAGE') {
    const w = await createMerchantWorld(t.db);
    const photo = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id, status, kind });
    const row = await t.db.one<{ object_key: string }>(`SELECT object_key FROM media_assets WHERE id = $1`, [photo.id]);
    await storage.write(row.object_key, makeJpeg({ width: 64, height: 48, gps: true }));
    const owner = await t.client().actAs(w.owner.id);
    return { ...w, owner, mediaId: photo.id };
  }

  it('is disabled by default: 503 AI_DRAFTS_UNAVAILABLE', async () => {
    const w = await world();
    const res = await w.owner.post(url(w.businessId), { mediaId: w.mediaId }, { idempotencyKey: true });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('AI_DRAFTS_UNAVAILABLE');
  });

  it('returns bounded, editable fields from a metadata-free photo; nothing is created; replays are free', async () => {
    const w = await world();
    let seen: PhotoInput | undefined;
    const spy = jest.spyOn(provider, 'readPhoto').mockImplementation(async (photo) => {
      seen = photo;
      return { draft: raw, model: 'claude-opus-5-5' };
    });

    const key = 'photo-draft-key-0001';
    const res = await w.owner.post(url(w.businessId), { mediaId: w.mediaId }, { idempotencyKey: key });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({
      recognized: true,
      name: { en: 'Sidr honey, 500 g jar', ar: 'عسل سدر، برطمان 500 غ' },
      description: { en: 'Dark Sidr honey in a glass jar.', ar: 'عسل سدر داكن في برطمان زجاجي.' },
      category: 'HONEY',
      unit: 'jar',
      priceMinor: 8500,
      mediaId: w.mediaId,
      requiresOwnerApproval: true,
    });

    // The provider got a real JPEG without the GPS block (location never leaves Liwa).
    expect(seen!.mediaType).toBe('image/jpeg');
    expect(seen!.data.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(seen!.data.toString('latin1')).not.toContain(PLANTED_GPS);

    // Nothing written to the catalog.
    expect(await t.db.one(`SELECT count(*)::int AS n FROM products WHERE business_id = $1`, [w.businessId])).toEqual({ n: 0 });

    const replay = await w.owner.post(url(w.businessId), { mediaId: w.mediaId }, { idempotencyKey: key });
    expect(replay.status).toBe(201);
    expect(replay.body).toEqual(res.body);
    expect(spy).toHaveBeenCalledTimes(1);

    const audit = await t.db.query<{ detail: Record<string, unknown> }>(
      `SELECT detail FROM audit_events WHERE action = 'catalog.photo_draft.created' AND resource_id = $1`,
      [w.mediaId],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0].detail).toMatchObject({ model: 'claude-opus-5-5', recognized: true, priceSuggested: true });
    expect(JSON.stringify(audit[0].detail)).not.toContain('Sidr');
  });

  it('an unrecognized photo gives an empty draft; OTHER becomes a free-text category; a silly price is dropped', async () => {
    const w = await world('APPROVED');
    jest.spyOn(provider, 'readPhoto').mockResolvedValueOnce({ draft: { ...raw, recognized: false }, model: 'm' });
    const blank = await w.owner.post(url(w.businessId), { mediaId: w.mediaId }, { idempotencyKey: true });
    expect(blank.status).toBe(201);
    expect(blank.body.data).toMatchObject({ recognized: false, name: { en: '', ar: '' }, category: '', unit: 'item', priceMinor: null });

    jest
      .spyOn(provider, 'readPhoto')
      .mockResolvedValueOnce({ draft: { ...raw, category: 'OTHER', categoryOther: 'Perfume', priceAed: -3 }, model: 'm' });
    const other = await w.owner.post(url(w.businessId), { mediaId: w.mediaId }, { idempotencyKey: true });
    expect(other.body.data).toMatchObject({ recognized: true, category: 'Perfume', priceMinor: null });
  });

  it('only this business’s finished image uploads, with products.write', async () => {
    const w = await world();
    const other = await world();
    const spy = jest.spyOn(provider, 'readPhoto').mockResolvedValue({ draft: raw, model: 'm' });

    // Another merchant's photo: not found through either business.
    expect((await other.owner.post(url(w.businessId), { mediaId: w.mediaId }, { idempotencyKey: true })).status).toBe(404);
    expect((await other.owner.post(url(other.businessId), { mediaId: w.mediaId }, { idempotencyKey: true })).status).toBe(404);

    const reader = await createUser(t.db);
    await addMember(t.db, { businessId: w.businessId, userId: reader.id, role: 'STAFF', permissions: ['products.read'], allBranches: true });
    expect((await (await t.client().actAs(reader.id)).post(url(w.businessId), { mediaId: w.mediaId }, { idempotencyKey: true })).status).toBe(403);
    expect((await t.client().post(url(w.businessId), { mediaId: w.mediaId }, { idempotencyKey: true })).status).toBe(401);

    const pending = await world('PENDING_UPLOAD');
    const rejected = await world('REJECTED');
    const doc = await world('APPROVED', 'DOCUMENT');
    expect((await pending.owner.post(url(pending.businessId), { mediaId: pending.mediaId }, { idempotencyKey: true })).status).toBe(409);
    const r = await rejected.owner.post(url(rejected.businessId), { mediaId: rejected.mediaId }, { idempotencyKey: true });
    expect([r.status, r.body.error.code]).toEqual([422, 'PHOTO_REJECTED']);
    const d = await doc.owner.post(url(doc.businessId), { mediaId: doc.mediaId }, { idempotencyKey: true });
    expect([d.status, d.body.error.code]).toEqual([422, 'PHOTO_NOT_IMAGE']);
    expect((await w.owner.post(url(w.businessId), { mediaId: 'not-a-uuid' }, { idempotencyKey: true })).status).toBe(400);

    expect(spy).not.toHaveBeenCalled();
  });

  it('provider failure is a retryable 503', async () => {
    const w = await world();
    jest.spyOn(provider, 'readPhoto').mockRejectedValueOnce(new Error('socket hang up'));
    const failed = await w.owner.post(url(w.businessId), { mediaId: w.mediaId }, { idempotencyKey: 'photo-draft-fail-01' });
    expect([failed.status, failed.body.error.code]).toEqual([503, 'AI_DRAFT_UNAVAILABLE']);
    jest.spyOn(provider, 'readPhoto').mockResolvedValueOnce({ draft: raw, model: 'm' });
    expect((await w.owner.post(url(w.businessId), { mediaId: w.mediaId }, { idempotencyKey: 'photo-draft-fail-01' })).status).toBe(201);
  });
});
