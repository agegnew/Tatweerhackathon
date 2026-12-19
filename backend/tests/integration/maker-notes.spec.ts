import { addMember, createUser } from '../support/factories/identity';
import { createSaleSetup, newCustomer, newGuest, newStaff, SaleSetup } from '../support/factories/sale';
import { createTestApp, TestApp } from '../support/harness';

const NOTE = { speaker: { en: 'Hamdan, synthetic farm', ar: 'حمدان' }, message: { en: 'Thank you for choosing our dates.', ar: 'شكرًا لاختياركم تمورنا.' } };
const voiceOf = (businessId: string) => `/voice/makers/${businessId}.mp3`;

describe('Meet the maker: a shop message behind the product sticker', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  const path = (s: SaleSetup) => `/v1/businesses/${s.businessId}/maker-note`;

  it('the owner writes the message and anyone can read it; a second save replaces it', async () => {
    const s = await createSaleSetup(t);
    const visitor = t.client();
    expect((await visitor.get(path(s))).status).toBe(404);
    expect((await s.merchant.get(`/v1/businesses/${s.businessId}/management/maker-note`)).body.data).toBeNull();

    const saved = await s.merchant.put(path(s), NOTE);
    expect(saved.status).toBe(200);
    expect(saved.body.data).toEqual({ ...NOTE, voice: null });
    expect((await visitor.get(path(s))).body.data).toEqual({ ...NOTE, voice: null });

    const english = { speaker: { en: 'Hamdan' }, message: { en: 'See you next harvest.' } };
    expect((await s.merchant.put(path(s), english)).status).toBe(200);
    expect((await visitor.get(path(s))).body.data).toEqual({ ...english, voice: null });
    expect((await s.merchant.get(`/v1/businesses/${s.businessId}/management/maker-note`)).body.data).toEqual({ ...english, voice: null });
  });

  it('keeps a recording when the text changes, and says when it is only a sample', async () => {
    const s = await createSaleSetup(t);
    await s.merchant.put(path(s), NOTE);
    await t.db.exec(`UPDATE maker_notes SET voice_path = $2, voice_seconds = 9 WHERE business_id = $1`, [s.businessId, voiceOf(s.businessId)]);
    await s.merchant.put(path(s), { ...NOTE, message: { en: 'A new line.' } });
    expect((await t.client().get(path(s))).body.data.voice).toEqual({ url: voiceOf(s.businessId), seconds: 9, sample: true });
  });

  it('never stores an outside address, or a real voice without the date the family agreed', async () => {
    const s = await createSaleSetup(t);
    await s.merchant.put(path(s), NOTE);
    const set = (sql: string, params: unknown[] = []) => t.db.exec(`UPDATE maker_notes SET ${sql} WHERE business_id = $1`, [s.businessId, ...params]);
    await expect(set(`voice_path = 'https://example.com/a.mp3', voice_seconds = 9`)).rejects.toThrow();
    await expect(set(`voice_path = $2, voice_seconds = 9, voice_sample = false`, [voiceOf(s.businessId)])).rejects.toThrow();
    await set(`voice_path = $2, voice_seconds = 9, voice_sample = false, voice_consent_at = now()`, [voiceOf(s.businessId)]);
    expect((await t.client().get(path(s))).body.data.voice.sample).toBe(false);
  });

  it('accepts only short one-line text, and no recording from the shop', async () => {
    const s = await createSaleSetup(t);
    const put = async (body: unknown) => (await s.merchant.put(path(s), body)).status;
    expect(await put({ ...NOTE, message: { en: '' } })).toBe(400);
    expect(await put({ ...NOTE, message: { en: 'x'.repeat(281) } })).toBe(400);
    expect(await put({ ...NOTE, speaker: { en: 'x'.repeat(81) } })).toBe(400);
    expect(await put({ ...NOTE, message: { en: 'two\nlines' } })).toBe(400);
    expect(await put({ ...NOTE, voice: { url: voiceOf(s.businessId), seconds: 9 } })).toBe(400);
  });

  it('only someone who may edit the shop profile can change it', async () => {
    const s = await createSaleSetup(t);
    const other = await createSaleSetup(t);
    expect((await (await newGuest(t)).put(path(s), NOTE)).status).toBe(401);
    expect((await (await newCustomer(t)).put(path(s), NOTE)).status).toBe(404);
    expect((await other.merchant.put(path(s), NOTE)).status).toBe(404);
    expect((await (await newStaff(t, s)).put(path(s), NOTE)).status).toBe(403);
    const manager = await createUser(t.db);
    await addMember(t.db, { businessId: s.businessId, userId: manager.id, role: 'MANAGER', permissions: ['business.profile.write'], allBranches: true });
    expect((await (await t.client().actAs(manager.id)).put(path(s), NOTE)).status).toBe(200);
  });

  it('finds the maker from the product on the sticker, also when the product is no longer sold', async () => {
    const s = await createSaleSetup(t);
    const visitor = t.client();
    const maker = () => visitor.get(`/v1/products/${s.productId}/maker`);
    expect((await maker()).body.data).toEqual({ businessId: s.businessId, note: null });
    await s.merchant.put(path(s), NOTE);
    await t.db.exec(`UPDATE products SET status = 'ARCHIVED' WHERE id = $1`, [s.productId]);
    expect((await visitor.get(`/v1/products/${s.productId}`)).status).toBe(404);
    expect((await maker()).body.data).toEqual({ businessId: s.businessId, note: { ...NOTE, voice: null } });
    expect((await visitor.get('/v1/products/not-an-id/maker')).status).toBe(404);
    await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [s.businessId]);
    expect((await maker()).status).toBe(404);
  });

  it('hides the message of a suspended shop', async () => {
    const s = await createSaleSetup(t);
    await s.merchant.put(path(s), NOTE);
    await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [s.businessId]);
    expect((await t.client().get(path(s))).status).toBe(404);
    expect((await t.client().get('/v1/businesses/not-an-id/maker-note')).status).toBe(404);
  });
});
