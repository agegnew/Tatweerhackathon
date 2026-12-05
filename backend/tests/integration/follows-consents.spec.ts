import { createTestApp, TestApp } from '../support/harness';
import { createBusiness, createMerchantWorld, createRegion, createUser } from '../support/factories/identity';
import { consentEvents, outboxPayloads, publishEvent } from '../support/factories/notifications';
import { ConsentsService } from '../../src/features/notifications/consents.service';

describe('BE-026 follows and separate communication consent', () => {
  let t: TestApp;
  let consents: ConsentsService;
  beforeAll(async () => {
    t = await createTestApp();
    consents = t.app.get(ConsentsService);
  });
  afterAll(() => t.close());

  const merchantConsent = (businessId: string, over: Record<string, unknown> = {}) => ({
    businessId,
    channel: 'EMAIL',
    purpose: 'MERCHANT_MARKETING',
    granted: true,
    policyVersion: 'mkt-2026-12',
    source: 'SETTINGS_PAGE',
    ...over,
  });

  async function consentCount(userId: string) {
    return (await t.db.one(`SELECT count(*)::int AS n FROM communication_consents WHERE user_id = $1`, [userId])).n;
  }

  describe('follows', () => {
    it('requires a signed-in user and a public VERIFIED business; is idempotent', async () => {
      const w = await createMerchantWorld(t.db);
      const guest = await t.client().asGuest();
      const anon = await guest.put(`/v1/me/follows/${w.businessId}`);
      expect(anon.status).toBe(401);
      expect(anon.body.error.code).toBe('SESSION_REQUIRED');

      const c = t.client();
      await c.login();
      const first = await c.put(`/v1/me/follows/${w.businessId}`);
      expect(first.status).toBe(200);
      expect(first.body).toEqual({ data: { accepted: true } });
      expect((await c.put(`/v1/me/follows/${w.businessId}`)).status).toBe(200);
      const rows = await t.db.query(`SELECT * FROM follows WHERE user_id = $1`, [c.userId]);
      expect(rows).toHaveLength(1);

      const draftOwner = await createUser(t.db);
      const draft = await createBusiness(t.db, { ownerId: draftOwner.id, regionId: w.regionId, status: 'PENDING_REVIEW' });
      expect((await c.put(`/v1/me/follows/${draft.id}`)).status).toBe(404);
      const suspended = await createBusiness(t.db, { ownerId: draftOwner.id, regionId: w.regionId, status: 'SUSPENDED' });
      expect((await c.put(`/v1/me/follows/${suspended.id}`)).status).toBe(404);
      expect((await c.put(`/v1/me/follows/${crypto.randomUUID()}`)).status).toBe(404);
      const bad = await c.put('/v1/me/follows/not-a-uuid');
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('VALIDATION_ERROR');
      expect((await c.put(`/v1/me/follows/${w.businessId}`, undefined, { noCsrf: true })).status).toBe(403);
    });

    it('lists own follows as public business cards with stable cursor pagination', async () => {
      const region = await createRegion(t.db);
      const worlds = [];
      for (let i = 0; i < 3; i++) worlds.push(await createMerchantWorld(t.db, { regionId: region.id }));
      const c = t.client();
      await c.login();
      for (const w of worlds) expect((await c.put(`/v1/me/follows/${w.businessId}`)).status).toBe(200);

      const p1 = await c.get('/v1/me/follows?limit=2');
      expect(p1.status).toBe(200);
      expect(p1.headers['cache-control']).toBe('no-store');
      expect(p1.body.data).toHaveLength(2);
      expect(p1.body.page.nextCursor).toEqual(expect.any(String));
      expect(p1.body.data[0]).toMatchObject({
        id: worlds[2].businessId,
        regionId: region.id,
        name: { en: expect.any(String) },
        category: 'FOOD',
        status: 'VERIFIED',
        version: 1,
        ratingAverage: null,
        ratingCount: 0,
      });
      const p2 = await c.get(`/v1/me/follows?limit=2&cursor=${encodeURIComponent(p1.body.page.nextCursor)}`);
      expect(p2.body.data).toHaveLength(1);
      expect(p2.body.page.nextCursor).toBeNull();
      const ids = [...p1.body.data, ...p2.body.data].map((b: { id: string }) => b.id);
      expect(new Set(ids)).toEqual(new Set(worlds.map((w) => w.businessId)));

      const other = t.client();
      await other.login();
      expect((await other.get('/v1/me/follows')).body.data).toEqual([]);
      expect((await c.get('/v1/me/follows?cursor=garbage')).status).toBe(400);
    });
  });

  describe('T-035 nothing but an explicit choice creates consent', () => {
    it('signup, follow, purchase, review and receipt claim leave marketing permission false', async () => {
      const w = await createMerchantWorld(t.db);
      const c = t.client();
      const { user } = await c.login(); // account creation through OTP
      expect((await c.put(`/v1/me/follows/${w.businessId}`)).status).toBe(200);
      const orderId = crypto.randomUUID();
      const base = { orderId, checkoutId: crypto.randomUUID(), businessId: w.businessId, branchId: w.branchId, regionId: w.regionId };
      await publishEvent(t, 'order.confirmed', 'order', orderId, { ...base, customerUserId: user.id, channel: 'IN_STORE', totalMinor: 4500 });
      await publishEvent(t, 'order.completed', 'order', orderId, {
        ...base,
        customerUserId: user.id,
        channel: 'IN_STORE',
        assurance: 'MERCHANT_CONFIRMED',
        eligibleMerchandiseMinor: 4500,
        totalMinor: 4500,
        completedAt: new Date().toISOString(),
      });
      await publishEvent(t, 'order.claimed', 'order', orderId, { orderId, businessId: w.businessId, regionId: w.regionId, customerUserId: user.id, status: 'COMPLETED' });
      await publishEvent(t, 'review.created', 'review', crypto.randomUUID(), { reviewId: crypto.randomUUID(), orderId, businessId: w.businessId, regionId: w.regionId });
      await t.drainOutbox();

      const res = await c.get('/v1/me/consents');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: [], page: { nextCursor: null } });
      expect(await consentCount(user.id)).toBe(0);
      // The purchase did produce operational notices — those never need marketing consent.
      const inbox = await c.get('/v1/me/notifications');
      expect(inbox.body.data.map((n: { kind: string }) => n.kind)).toEqual(['TRANSACTIONAL', 'TRANSACTIONAL']);
    });
  });

  describe('explicit consent', () => {
    it('records sender/channel/purpose/version/source, appends evidence and publishes consent.changed', async () => {
      const w = await createMerchantWorld(t.db);
      const w2 = await createMerchantWorld(t.db, { regionId: w.regionId });
      const c = t.client();
      const { user } = await c.login();

      const granted = await c.put('/v1/me/consents', merchantConsent(w.businessId));
      expect(granted.status).toBe(200);
      expect(granted.body.data).toEqual({
        id: expect.any(String),
        businessId: w.businessId,
        channel: 'EMAIL',
        purpose: 'MERCHANT_MARKETING',
        granted: true,
        policyVersion: 'mkt-2026-12',
        source: 'SETTINGS_PAGE',
        changedAt: expect.any(String),
      });
      const consentId = granted.body.data.id;
      expect(await consentEvents(t.db, consentId)).toEqual([{ granted: true, policy_version: 'mkt-2026-12', source: 'SETTINGS_PAGE' }]);

      // Same choice again: no new evidence. New wording version: re-consent is recorded.
      expect((await c.put('/v1/me/consents', merchantConsent(w.businessId))).body.data.id).toBe(consentId);
      expect(await consentEvents(t.db, consentId)).toHaveLength(1);
      await c.put('/v1/me/consents', merchantConsent(w.businessId, { policyVersion: 'mkt-2027-01', source: 'POLICY_UPDATE_PROMPT' }));
      expect(await consentEvents(t.db, consentId)).toHaveLength(2);

      // Separate sender choices stay independent (FE-030 verification).
      await c.put('/v1/me/consents', merchantConsent(w2.businessId, { channel: 'SMS' }));
      const regional = await c.put('/v1/me/consents', {
        regionId: w.regionId,
        channel: 'EMAIL',
        purpose: 'REGION_MARKETING',
        granted: true,
        policyVersion: 'region-2026-12',
        source: 'SETTINGS_PAGE',
      });
      expect(regional.status).toBe(200);
      expect(regional.body.data).toMatchObject({ regionId: w.regionId, purpose: 'REGION_MARKETING', granted: true });
      expect(regional.body.data.businessId).toBeUndefined();

      const withdrawn = await c.put('/v1/me/consents', merchantConsent(w.businessId, { granted: false, source: 'SETTINGS_PAGE' }));
      expect(withdrawn.status).toBe(200);
      expect(withdrawn.body.data).toMatchObject({ id: consentId, granted: false });
      const events = await consentEvents(t.db, consentId);
      expect(events.map((e) => e.granted)).toEqual([true, true, false]);

      const listed = await c.get('/v1/me/consents');
      const byId = Object.fromEntries(listed.body.data.map((x: { id: string; granted: boolean }) => [x.id, x.granted]));
      expect(byId[consentId]).toBe(false);
      expect(Object.values(byId).filter((g) => g === true)).toHaveLength(2);

      const changed = (await outboxPayloads(t.db, 'consent.changed')).filter((p) => p.userId === user.id);
      expect(changed).toEqual(
        expect.arrayContaining([
          { userId: user.id, businessId: w.businessId, channel: 'EMAIL', purpose: 'MERCHANT_MARKETING', status: 'GRANTED' },
          { userId: user.id, businessId: w.businessId, channel: 'EMAIL', purpose: 'MERCHANT_MARKETING', status: 'WITHDRAWN' },
          { userId: user.id, regionId: w.regionId, channel: 'EMAIL', purpose: 'REGION_MARKETING', status: 'GRANTED' },
        ]),
      );

      // Consent evidence is append-only at the database level.
      await expect(t.db.exec(`UPDATE consent_events SET granted = true WHERE consent_id = $1`, [consentId])).rejects.toThrow(/append-only/);
      await expect(t.db.exec(`DELETE FROM consent_events WHERE consent_id = $1`, [consentId])).rejects.toThrow(/append-only/);
    });

    it('requires exactly one sender matching the purpose and a public sender to opt in', async () => {
      const w = await createMerchantWorld(t.db);
      const c = t.client();
      await c.login();
      const cases = [
        merchantConsent(w.businessId, { regionId: w.regionId }),
        { ...merchantConsent(w.businessId), businessId: undefined, regionId: w.regionId },
        { ...merchantConsent(w.businessId), purpose: 'REGION_MARKETING' },
        merchantConsent(w.businessId, { channel: 'FAX' }),
        merchantConsent(w.businessId, { policyVersion: '' }),
        merchantConsent(w.businessId, { userId: c.userId }),
        merchantConsent(w.businessId, { granted: 'yes' }),
      ];
      for (const body of cases) {
        const res = await c.put('/v1/me/consents', body);
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
      const owner = await createUser(t.db);
      const draft = await createBusiness(t.db, { ownerId: owner.id, regionId: w.regionId, status: 'DRAFT' });
      expect((await c.put('/v1/me/consents', merchantConsent(draft.id))).status).toBe(404);
      expect((await c.put('/v1/me/consents', merchantConsent(crypto.randomUUID()))).status).toBe(404);
      expect(await consentCount(c.userId!)).toBe(0);
      expect((await t.client().get('/v1/me/consents')).status).toBe(401);
    });
  });

  describe('unfollow vs unsubscribe', () => {
    it('unfollow keeps consent; unsubscribe keeps the follow', async () => {
      const w = await createMerchantWorld(t.db);
      const c = t.client();
      const { user } = await c.login();
      await c.put(`/v1/me/follows/${w.businessId}`);
      const consentId = (await c.put('/v1/me/consents', merchantConsent(w.businessId))).body.data.id;

      expect((await c.delete(`/v1/me/follows/${w.businessId}`)).status).toBe(200);
      expect((await c.delete(`/v1/me/follows/${w.businessId}`)).status).toBe(200); // safe repeat
      expect((await c.get('/v1/me/follows')).body.data).toEqual([]);
      expect((await c.get('/v1/me/consents')).body.data).toEqual([expect.objectContaining({ id: consentId, granted: true })]);

      await c.put(`/v1/me/follows/${w.businessId}`);
      const token = consents.unsubscribeToken(consentId, user.id);
      const res = await t.client().post(`/v1/unsubscribe/${token}`, undefined, { noCsrf: true });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: { accepted: true } });
      expect((await c.get('/v1/me/consents')).body.data).toEqual([expect.objectContaining({ id: consentId, granted: false })]);
      expect((await c.get('/v1/me/follows')).body.data.map((b: { id: string }) => b.id)).toEqual([w.businessId]);
      expect((await consentEvents(t.db, consentId)).at(-1)).toMatchObject({ granted: false, source: 'UNSUBSCRIBE_LINK' });
    });
  });

  describe('signed unsubscribe token', () => {
    it('cannot be forged or replayed for another user; repeat is safe; transactional delivery unaffected', async () => {
      const w = await createMerchantWorld(t.db);
      const a = t.client();
      const { user: ua } = await a.login();
      const b = t.client();
      const { user: ub } = await b.login();
      const consentA = (await a.put('/v1/me/consents', merchantConsent(w.businessId))).body.data.id;
      const consentB = (await b.put('/v1/me/consents', merchantConsent(w.businessId))).body.data.id;
      const tokenA = consents.unsubscribeToken(consentA, ua.id);
      const [, , sigA] = tokenA.split('.');
      const hex = (id: string) => Buffer.from(id.replace(/-/g, ''), 'hex');
      const payloadFor = (consentId: string, userId: string) => Buffer.concat([hex(consentId), hex(userId)]).toString('base64url');

      const anon = t.client();
      const forgedForB = await anon.post(`/v1/unsubscribe/u1.${payloadFor(consentB, ub.id)}.${sigA}`, undefined, { noCsrf: true });
      expect(forgedForB.status).toBe(404);
      const retargeted = await anon.post(`/v1/unsubscribe/u1.${payloadFor(consentA, ub.id)}.${sigA}`, undefined, { noCsrf: true });
      expect(retargeted.status).toBe(404);
      const randomSig = await anon.post(`/v1/unsubscribe/u1.${payloadFor(consentB, ub.id)}.${'0'.repeat(64)}`, undefined, { noCsrf: true });
      expect(randomSig.status).toBe(404);
      const malformed = await anon.post('/v1/unsubscribe/not-a-token', undefined, { noCsrf: true });
      expect(malformed.status).toBe(400);
      expect(malformed.body.error.code).toBe('INVALID_TOKEN_FORMAT');
      // A valid signature over a consent that is not the signer's own cannot exist: B's token only touches B.
      const tokenB = consents.unsubscribeToken(consentB, ub.id);
      expect(tokenB).not.toBe(tokenA);

      expect((await anon.post(`/v1/unsubscribe/${tokenA}`, undefined, { noCsrf: true })).status).toBe(200);
      expect((await anon.post(`/v1/unsubscribe/${tokenA}`, undefined, { noCsrf: true })).status).toBe(200);
      expect((await consentEvents(t.db, consentA)).map((e) => e.granted)).toEqual([true, false]);
      expect((await b.get('/v1/me/consents')).body.data).toEqual([expect.objectContaining({ id: consentB, granted: true })]);
      expect((await consentEvents(t.db, consentB)).map((e) => e.granted)).toEqual([true]);

      // Unsubscribing from marketing does not stop operational notices.
      const orderId = crypto.randomUUID();
      await publishEvent(t, 'order.confirmed', 'order', orderId, {
        orderId,
        checkoutId: crypto.randomUUID(),
        businessId: w.businessId,
        branchId: w.branchId,
        regionId: w.regionId,
        customerUserId: ua.id,
        channel: 'IN_STORE',
        totalMinor: 1200,
      });
      await t.drainOutbox();
      const inbox = await a.get('/v1/me/notifications');
      expect(inbox.body.data).toEqual([expect.objectContaining({ kind: 'TRANSACTIONAL', title: 'Order confirmed' })]);
    });
  });
});
