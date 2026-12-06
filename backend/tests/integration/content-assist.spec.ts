import { createTestApp, TestApp } from '../support/harness';
import { addMember, createMerchantWorld, createUser } from '../support/factories/identity';
import { createProduct } from '../support/factories/catalog';
import { AiDraftPrompt, AiTextProvider } from '../../src/features/content-assist/ai-text-provider';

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
