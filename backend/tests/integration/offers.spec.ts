import { CHECKOUT_EXPIRY_JOB } from '../../src/features/airpay/checkouts.service';
import { OFFERS_END_JOB } from '../../src/features/offers/offers.service';
import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { contractProblems } from '../support/contract';
import { createPublishedOffer } from '../support/factories/discovery';
import { addMember, createUser } from '../support/factories/identity';
import {
  createOffer,
  draftWithOffer,
  makePassportHolder,
  offerInput,
  openCheckoutWithOffer,
  openDraft,
  orderIntent,
  pauseOffer,
  prepareOrder,
  publishOffer,
  updateOffer,
  usagesOf,
} from '../support/factories/offers';
import {
  addStockedVariant,
  ageCheckout,
  claimAs,
  createSaleSetup,
  eventsOf,
  newCustomer,
  newGuest,
  newStaff,
  payByCash,
  SaleSetup,
} from '../support/factories/sale';
import { createTestApp, TestApp } from '../support/harness';

const reasonOf = (res: { body: { error?: { details?: Array<{ reason?: string }> } } }) => res.body.error?.details?.[0]?.reason;

describe('BE-022 merchant offers and pricing eligibility', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.app.get(RateLimiter).reset());

  async function versionsOf(offerId: string) {
    return t.db.query<{ version: number; published_at: Date | null; rules: Record<string, unknown> }>(
      `SELECT version, published_at, rules FROM offer_versions WHERE offer_id = $1 ORDER BY version`,
      [offerId],
    );
  }

  // =============================================================================================== lifecycle
  describe('lifecycle, versioned terms and permissions', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t);
    });

    it('creates DRAFT offers idempotently, then publish and pause are idempotent 201 transitions with events', async () => {
      const body = offerInput();
      const first = await s.merchant.post(`/v1/businesses/${s.businessId}/offers`, body, { idempotencyKey: 'offer-create-key-0001' });
      expect(first.status).toBe(201);
      expect(first.headers.etag).toBe('"1"');
      expect(first.body.data).toMatchObject({ businessId: s.businessId, kind: 'PERCENT', status: 'DRAFT', version: 1 });
      expect(first.body.data.rules).toMatchObject({ percentBps: 1000, audience: 'ALL', stackable: false });
      const replay = await s.merchant.post(`/v1/businesses/${s.businessId}/offers`, body, { idempotencyKey: 'offer-create-key-0001' });
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.id).toBe(first.body.data.id);
      expect((await t.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM offers WHERE business_id = $1`, [s.businessId])).n).toBe(1);
      const id = first.body.data.id;

      const pub = await s.merchant.post(`/v1/businesses/${s.businessId}/offers/${id}/publish`, undefined, { idempotencyKey: true });
      expect(pub.status).toBe(201);
      expect(pub.body.data).toMatchObject({ status: 'PUBLISHED', version: 2 });
      const again = await s.merchant.post(`/v1/businesses/${s.businessId}/offers/${id}/publish`, undefined, { idempotencyKey: true });
      expect(again.status).toBe(201);
      expect(again.body.data).toMatchObject({ status: 'PUBLISHED', version: 2 });
      expect(await eventsOf(t, 'offer.published', id)).toHaveLength(1);
      expect((await versionsOf(id))[0].published_at).not.toBeNull();

      const paused = await pauseOffer(s, id);
      expect(paused.status).toBe(201);
      expect(paused.body.data).toMatchObject({ status: 'PAUSED', version: 3 });
      expect((await pauseOffer(s, id)).body.data).toMatchObject({ status: 'PAUSED', version: 3 });
      expect(await eventsOf(t, 'offer.paused', id)).toHaveLength(1);
      const resumed = await s.merchant.post(`/v1/businesses/${s.businessId}/offers/${id}/publish`, undefined, { idempotencyKey: true });
      expect(resumed.body.data).toMatchObject({ status: 'PUBLISHED', version: 4 });
      expect(await eventsOf(t, 'offer.published', id)).toHaveLength(2);
      const audit = await t.db.query(`SELECT action FROM audit_events WHERE resource_id = $1 ORDER BY created_at, id`, [id]);
      expect(audit.map((a) => a.action)).toEqual(['offer.published', 'offer.paused', 'offer.published']);

      const bodyOnPublish = await s.merchant.post(`/v1/businesses/${s.businessId}/offers/${id}/publish`, { force: true }, { idempotencyKey: true });
      expect(bodyOnPublish.status).toBe(400);
    });

    it('validates terms: kind/benefit consistency, windows, unknown fields, foreign SKUs, unpublishable math or dates', async () => {
      const bad = async (body: unknown) => s.merchant.post(`/v1/businesses/${s.businessId}/offers`, body, { idempotencyKey: true });
      expect((await bad(offerInput({ kind: 'BOGO', rules: { buyQuantity: 1 } }))).status).toBe(400);
      expect((await bad(offerInput({ rules: { percentBps: 1000, fixedMinor: 100 } }))).status).toBe(400);
      expect((await bad(offerInput({ kind: 'PASSPORT', rules: { percentBps: 500 } }))).status).toBe(400); // audience must be PASSPORT_HOLDER
      expect((await bad(offerInput({ startsAt: new Date(Date.now() + 86_400_000).toISOString(), endsAt: new Date().toISOString() }))).status).toBe(400);
      expect((await bad(offerInput({ endsAt: new Date(Date.now() + 400 * 86_400_000).toISOString() }))).status).toBe(400);
      expect((await bad(offerInput({ rules: { discountMinor: 5 } }))).status).toBe(400);
      expect((await bad({ ...offerInput(), status: 'PUBLISHED' })).status).toBe(400);
      expect((await bad(offerInput({ rules: { perCustomerLimit: 10, maxRedemptions: 3 } }))).status).toBe(400);

      const other = await createSaleSetup(t);
      const foreign = await bad(offerInput({ rules: { eligibleVariantIds: [other.variantId] } }));
      expect(foreign.status).toBe(422);
      expect(foreign.body.error.code).toBe('VARIANT_UNAVAILABLE');

      const past = await createOffer(s, offerInput({ startsAt: new Date(Date.now() - 7_200_000).toISOString(), endsAt: new Date(Date.now() - 3_600_000).toISOString() }));
      const expired = await s.merchant.post(`/v1/businesses/${s.businessId}/offers/${past.id}/publish`, undefined, { idempotencyKey: true });
      expect(expired.status).toBe(422);
      expect(expired.body.error).toMatchObject({ code: 'OFFER_NOT_PUBLISHABLE', details: [{ field: 'endsAt', reason: 'EXPIRED' }] });

      // 3 units of a 4500 product cost 13500: a 20000 bundle price is not a discount.
      const bundle = await createOffer(s, offerInput({ kind: 'BUNDLE', rules: { buyQuantity: 3, bundlePriceMinor: 20000, eligibleVariantIds: [s.variantId] } }));
      const math = await s.merchant.post(`/v1/businesses/${s.businessId}/offers/${bundle.id}/publish`, undefined, { idempotencyKey: true });
      expect(math.status).toBe(422);
      expect(math.body.error.details[0]).toMatchObject({ reason: 'INVALID_DISCOUNT_MATH' });
    });

    it('updates with If-Match: drafts in place, live economic edits create a new published version, old terms are immutable', async () => {
      const draft = await createOffer(s, offerInput());
      const noMatch = await s.merchant.patch(`/v1/businesses/${s.businessId}/offers/${draft.id}`, offerInput());
      expect(noMatch.status).toBe(400);
      expect(noMatch.body.error.code).toBe('IF_MATCH_REQUIRED');
      const edited = await updateOffer(s, draft.id, 1, offerInput({ rules: { percentBps: 1500 } }));
      expect(edited.status).toBe(200);
      expect(edited.body.data).toMatchObject({ version: 2, status: 'DRAFT', rules: { percentBps: 1500 } });
      expect(await versionsOf(draft.id)).toHaveLength(1);
      const stale = await updateOffer(s, draft.id, 1, offerInput({ rules: { percentBps: 2000 } }));
      expect(stale.status).toBe(412);

      const base = offerInput({ title: { en: 'Eid dates (synthetic)' } });
      const live = await publishOffer(s, base);
      const titleOnly = await updateOffer(s, live.id, live.version, { ...base, title: { en: 'Eid dates — renamed (synthetic)', ar: 'تمور العيد' } });
      expect(titleOnly.status).toBe(200);
      expect(titleOnly.body.data.title).toEqual({ en: 'Eid dates — renamed (synthetic)', ar: 'تمور العيد' });
      expect(await versionsOf(live.id)).toHaveLength(1);
      const economic = await updateOffer(s, live.id, titleOnly.body.data.version, {
        ...base,
        title: { en: 'Eid dates — renamed (synthetic)' },
        rules: { ...base.rules, percentBps: 2500 },
      });
      expect(economic.status).toBe(200);
      expect(economic.body.data).toMatchObject({ status: 'PUBLISHED', rules: { percentBps: 2500 } });
      const versions = await versionsOf(live.id);
      expect(versions.map((v) => [v.version, v.rules.percentBps, !!v.published_at])).toEqual([
        [1, 1000, true],
        [2, 2500, true],
      ]);
      // While paused, an economic edit is a pending (unpublished) revision; resuming publishes it. Older terms stay.
      const paused = await pauseOffer(s, live.id);
      const pending = await updateOffer(s, live.id, paused.body.data.version, { ...base, rules: { ...base.rules, percentBps: 3000 } });
      expect(pending.status).toBe(200);
      expect(pending.body.data).toMatchObject({ status: 'PAUSED', rules: { percentBps: 3000 } });
      expect((await versionsOf(live.id)).map((v) => [v.version, v.rules.percentBps, !!v.published_at])).toEqual([
        [1, 1000, true],
        [2, 2500, true],
        [3, 3000, false],
      ]);
      const resumed = await s.merchant.post(`/v1/businesses/${s.businessId}/offers/${live.id}/publish`, undefined, { idempotencyKey: true });
      expect(resumed.body.data).toMatchObject({ status: 'PUBLISHED', rules: { percentBps: 3000 } });
      expect((await versionsOf(live.id)).map((v) => [v.version, v.rules.percentBps, !!v.published_at])).toEqual([
        [1, 1000, true],
        [2, 2500, true],
        [3, 3000, true],
      ]);
    });

    it('scopes management to members with offers.read / offers.manage of that business', async () => {
      const outsider = await newCustomer(t);
      expect((await outsider.get(`/v1/businesses/${s.businessId}/management/offers`)).status).toBe(404);
      expect((await outsider.post(`/v1/businesses/${s.businessId}/offers`, offerInput(), { idempotencyKey: true })).status).toBe(404);
      expect((await t.client().get(`/v1/businesses/${s.businessId}/management/offers`)).status).toBe(401);

      const staff = await newStaff(t, s);
      expect((await staff.get(`/v1/businesses/${s.businessId}/management/offers`)).status).toBe(403);

      const mgrUser = await createUser(t.db);
      await addMember(t.db, { businessId: s.businessId, userId: mgrUser.id, role: 'MANAGER', allBranches: true });
      const manager = await t.client().actAs(mgrUser.id);
      const listed = await manager.get(`/v1/businesses/${s.businessId}/management/offers`);
      expect(listed.status).toBe(200);
      expect(listed.body.data.length).toBeGreaterThan(0);
      expect(listed.body.data.map((o: { status: string }) => o.status)).toContain('DRAFT');
      expect((await manager.post(`/v1/businesses/${s.businessId}/offers`, offerInput(), { idempotencyKey: true })).status).toBe(403);

      const granted = await createUser(t.db);
      await addMember(t.db, { businessId: s.businessId, userId: granted.id, role: 'MANAGER', permissions: ['offers.manage'], allBranches: true });
      const marketer = await t.client().actAs(granted.id);
      const created = await createOffer(s, offerInput(), marketer);
      expect(created.status).toBe('DRAFT');

      // An offer id of business A addressed through business B (even by B's owner) does not exist.
      const b = await createSaleSetup(t);
      expect((await b.merchant.post(`/v1/businesses/${b.businessId}/offers/${created.id}/publish`, undefined, { idempotencyKey: true })).status).toBe(404);
      expect((await b.merchant.patch(`/v1/businesses/${b.businessId}/offers/${created.id}`, offerInput(), { ifMatch: 1 })).status).toBe(404);
    });

    it('lists publicly only published, running, valid offers of VERIFIED businesses', async () => {
      const p = await createSaleSetup(t);
      const running = await publishOffer(p, offerInput({ title: { en: 'Running (synthetic)' } }));
      await createOffer(p, offerInput({ title: { en: 'Draft (synthetic)' } }));
      await publishOffer(p, offerInput({ title: { en: 'Future (synthetic)' }, startsAt: new Date(Date.now() + 86_400_000).toISOString(), endsAt: new Date(Date.now() + 2 * 86_400_000).toISOString() }));
      const paused = await publishOffer(p, offerInput({ title: { en: 'Paused (synthetic)' } }));
      expect((await pauseOffer(p, paused.id)).status).toBe(201);
      await createPublishedOffer(t.db, { businessId: p.businessId }); // legacy/invalid stored terms: never shown or applied

      const anon = t.client();
      const res = await anon.get(`/v1/businesses/${p.businessId}/offers`);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toContain('public');
      expect(res.body.data.map((o: { id: string }) => o.id)).toEqual([running.id]);
      expect(res.body.data[0]).toMatchObject({ status: 'PUBLISHED', title: { en: 'Running (synthetic)' } });

      await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [p.businessId]);
      expect((await anon.get(`/v1/businesses/${p.businessId}/offers`)).status).toBe(404);
      expect((await anon.get(`/v1/businesses/not-a-uuid/offers`)).status).toBe(404);
    });
  });

  // =============================================================================================== eligibility
  describe('server-side eligibility at checkout', () => {
    let s: SaleSetup;
    let cheap: string;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 200 });
      cheap = await addStockedVariant(t, s, { priceMinor: 1200, stock: 200, nameEn: 'Date syrup (synthetic)' });
    });

    it('applies a percent offer from server prices and freezes the offer version in the opened checkout', async () => {
      const offer = await publishOffer(s, offerInput({ rules: { percentBps: 1000 } }));
      const draft = await draftWithOffer(s, offer.id);
      expect(draft.status).toBe(201);
      expect(draft.body.data.money).toMatchObject({ subtotalMinor: 9000, discountMinor: 900, totalMinor: 8100 });
      const opened = await openDraft(s, draft.body.data);
      expect(opened.status).toBe(201);
      expect(opened.body.data.checkout.lines[0]).toMatchObject({ unitPriceMinor: 4500, quantity: 2, discountMinor: 900, paidAllocationMinor: 8100 });
      const row = await t.db.one(`SELECT snapshot FROM checkouts WHERE id = $1`, [opened.body.data.checkout.id]);
      const v1 = await t.db.one(`SELECT id FROM offer_versions WHERE offer_id = $1 AND version = 1`, [offer.id]);
      expect(row.snapshot.pricing).toMatchObject({ rules: 'merchant-offers', appliedOffers: [{ offerId: offer.id, offerVersionId: v1.id, discountMinor: 900, termsVersion: 1 }] });
      expect(await usagesOf(t.db, offer.id)).toEqual([expect.objectContaining({ status: 'RESERVED', checkout_id: opened.body.data.checkout.id })]);
    });

    it('enforces SKU scope, minimum spend, quantity, validity window and publication with explicit reasons', async () => {
      const scoped = await publishOffer(s, offerInput({ kind: 'FIXED', rules: { fixedMinor: 5000, eligibleVariantIds: [cheap] } }));
      const outOfScope = await draftWithOffer(s, scoped.id);
      expect(outOfScope.status).toBe(422);
      expect(outOfScope.body.error.code).toBe('INELIGIBLE');
      expect(reasonOf(outOfScope)).toBe('NO_ELIGIBLE_ITEMS');
      // Mixed basket: the fixed discount never exceeds the eligible line (1200), other lines untouched.
      const mixed = await draftWithOffer(s, scoped.id, [
        { variantId: s.variantId, quantity: 1 },
        { variantId: cheap, quantity: 1 },
      ]);
      expect(mixed.status).toBe(201);
      expect(mixed.body.data.money).toMatchObject({ subtotalMinor: 5700, discountMinor: 1200, totalMinor: 4500 });
      const byVariant = Object.fromEntries(mixed.body.data.lines.map((l: { variantId: string; discountMinor: number }) => [l.variantId, l.discountMinor]));
      expect(byVariant).toEqual({ [s.variantId]: 0, [cheap]: 1200 });

      const minSpend = await publishOffer(s, offerInput({ rules: { minimumSpendMinor: 10_000 } }));
      expect(reasonOf(await draftWithOffer(s, minSpend.id))).toBe('MINIMUM_SPEND_NOT_MET');
      expect((await draftWithOffer(s, minSpend.id, [{ variantId: s.variantId, quantity: 3 }])).status).toBe(201);

      const bogo = await publishOffer(s, offerInput({ kind: 'BOGO', rules: { buyQuantity: 1, freeQuantity: 1, eligibleVariantIds: [s.variantId] } }));
      expect(reasonOf(await draftWithOffer(s, bogo.id, [{ variantId: s.variantId, quantity: 1 }]))).toBe('QUANTITY_NOT_MET');
      const free = await draftWithOffer(s, bogo.id, [{ variantId: s.variantId, quantity: 3 }]);
      expect(free.body.data.money).toMatchObject({ subtotalMinor: 13500, discountMinor: 4500, totalMinor: 9000 });

      const future = await publishOffer(s, offerInput({ startsAt: new Date(Date.now() + 3_600_000).toISOString(), endsAt: new Date(Date.now() + 7_200_000).toISOString() }));
      expect(reasonOf(await draftWithOffer(s, future.id))).toBe('OFFER_NOT_STARTED');
      const draftOffer = await createOffer(s, offerInput());
      expect(reasonOf(await draftWithOffer(s, draftOffer.id))).toBe('OFFER_NOT_PUBLISHED');
      const other = await createSaleSetup(t);
      const foreign = await publishOffer(other, offerInput());
      expect(reasonOf(await draftWithOffer(s, foreign.id))).toBe('OFFER_NOT_FOUND');
    });

    it('rejects stacking (one promotion per purchase) and identity-limited audiences without a payer', async () => {
      const offer = await publishOffer(s, offerInput());
      const stacked = await s.merchant.post(
        `/v1/businesses/${s.businessId}/checkouts`,
        { branchId: s.branchId, lines: [{ variantId: s.variantId, quantity: 1 }], offerId: offer.id, rewardGrantId: '00000000-0000-4000-8000-0000000000aa' },
        { idempotencyKey: true },
      );
      expect(stacked.status).toBe(422);
      expect(stacked.body.error).toMatchObject({ code: 'INELIGIBLE', details: [{ field: 'rewardGrantId', reason: 'STACKING_NOT_ALLOWED' }] });
      const rewardOnly = await s.merchant.post(
        `/v1/businesses/${s.businessId}/checkouts`,
        { branchId: s.branchId, lines: [{ variantId: s.variantId, quantity: 1 }], rewardGrantId: '00000000-0000-4000-8000-0000000000aa' },
        { idempotencyKey: true },
      );
      expect(rewardOnly.body.error).toMatchObject({ code: 'INELIGIBLE', details: [{ field: 'rewardGrantId', reason: 'REWARD_USE_REDEMPTION' }] });

      const passport = await publishOffer(s, offerInput({ kind: 'PASSPORT', rules: { percentBps: 1500, audience: 'PASSPORT_HOLDER' } }));
      expect(reasonOf(await draftWithOffer(s, passport.id))).toBe('CUSTOMER_IDENTITY_REQUIRED');
    });

    it('applies audience offers to the identified online payer only (passport holders, returning customers)', async () => {
      const passport = await publishOffer(s, offerInput({ kind: 'PASSPORT', rules: { percentBps: 2000, audience: 'PASSPORT_HOLDER' } }));
      const holder = await newCustomer(t);
      await makePassportHolder(t.db, s, holder.userId!);
      const ok = await prepareOrder(holder, orderIntent(s, { offerId: passport.id }));
      expect(ok.status).toBe(201);
      expect(ok.body.data.checkout.money).toMatchObject({ subtotalMinor: 4500, discountMinor: 900, totalMinor: 3600 });
      const stranger = await newCustomer(t);
      expect(reasonOf(await prepareOrder(stranger, orderIntent(s, { offerId: passport.id })))).toBe('AUDIENCE_NOT_MET');
      const guest = await newGuest(t);
      expect(reasonOf(await prepareOrder(guest, orderIntent(s, { offerId: passport.id })))).toBe('CUSTOMER_IDENTITY_REQUIRED');

      const loyal = await publishOffer(s, offerInput({ kind: 'RETURNING_CUSTOMER', rules: { fixedMinor: 500, audience: 'RETURNING_CUSTOMER' } }));
      const firstTimer = await newCustomer(t);
      expect(reasonOf(await prepareOrder(firstTimer, orderIntent(s, { offerId: loyal.id })))).toBe('AUDIENCE_NOT_MET');
      // A completed purchase makes the customer a returning customer of this business.
      const draft = await draftWithOffer(s, undefined, [{ variantId: s.variantId, quantity: 1 }]);
      const opened = await openDraft(s, draft.body.data);
      const url: string = opened.body.data.checkoutUrl;
      const claimed = await claimAs(firstTimer, url.slice(url.indexOf('#') + 1), opened.body.data.checkout.version);
      expect((await payByCash(s, claimed.body.data)).status).toBe(201);
      const returning = await prepareOrder(firstTimer, orderIntent(s, { offerId: loyal.id }));
      expect(returning.status).toBe(201);
      expect(returning.body.data.checkout.money.discountMinor).toBe(500);
    });

    it('never discounts beyond the value: a zero total is routed to reward redemption, nothing reserved', async () => {
      const everything = await publishOffer(s, offerInput({ kind: 'FIXED', rules: { fixedMinor: 1_000_000 } }));
      const draft = await draftWithOffer(s, everything.id, [{ variantId: cheap, quantity: 2 }]);
      expect(draft.status).toBe(201);
      expect(draft.body.data.money).toMatchObject({ subtotalMinor: 2400, discountMinor: 2400, totalMinor: 0 });
      const open = await openDraft(s, draft.body.data);
      expect(open.status).toBe(422);
      expect(open.body.error.code).toBe('ZERO_TOTAL_USE_REDEMPTION');
      expect(await usagesOf(t.db, everything.id)).toHaveLength(0);
      expect((await t.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM inventory_reservations WHERE checkout_id = $1`, [draft.body.data.id])).n).toBe(0);
      const customer = await newCustomer(t);
      const online = await prepareOrder(customer, orderIntent(s, { lines: [{ variantId: cheap, quantity: 1 }], offerId: everything.id }));
      expect(online.status).toBe(422);
      expect(online.body.error.code).toBe('ZERO_TOTAL_USE_REDEMPTION');
    });
  });

  // =============================================================================================== caps
  describe('redemption caps are reserved atomically', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 200 });
    });

    it('never oversells the total cap under concurrent opens; cancelled/expired checkouts free capacity', async () => {
      const offer = await publishOffer(s, offerInput({ rules: { maxRedemptions: 2, perCustomerLimit: 1 } }));
      const drafts = [];
      for (let i = 0; i < 6; i++) {
        const d = await draftWithOffer(s, offer.id, [{ variantId: s.variantId, quantity: 1 }]);
        expect(d.status).toBe(201);
        drafts.push(d.body.data);
      }
      const results = await Promise.all(drafts.map((d) => openDraft(s, d)));
      const opened = results.filter((r) => r.status === 201);
      const rejected = results.filter((r) => r.status !== 201);
      expect(opened).toHaveLength(2);
      expect(rejected).toHaveLength(4);
      for (const r of rejected) {
        expect(r.status).toBe(422);
        expect(reasonOf(r)).toBe('OFFER_CAP_REACHED');
      }
      expect((await usagesOf(t.db, offer.id)).filter((u) => u.status === 'RESERVED')).toHaveLength(2);
      // Rejected opens held nothing.
      const held = await t.db.one<{ n: number }>(
        `SELECT count(*)::int AS n FROM inventory_reservations WHERE checkout_id = ANY($1::uuid[]) AND status = 'HELD'`,
        [drafts.map((d) => d.id)],
      );
      expect(held.n).toBe(2);

      // Cancelling an unpaid checkout releases its capacity immediately.
      const cancelled = await s.merchant.post(`/v1/checkouts/${opened[0].body.data.checkout.id}/cancel`, { reason: 'Customer left (synthetic)' }, { idempotencyKey: true });
      expect(cancelled.status).toBe(201);
      const retry = await draftWithOffer(s, offer.id, [{ variantId: s.variantId, quantity: 1 }]);
      expect((await openDraft(s, retry.body.data)).status).toBe(201);
      await t.drainOutbox();
      expect((await usagesOf(t.db, offer.id)).map((u) => u.status).sort()).toEqual(['RELEASED', 'RESERVED', 'RESERVED']);

      // An expired hold frees capacity as well (job + consumer keep the usage rows tidy).
      await ageCheckout(t, opened[1].body.data.checkout.id, 3600);
      const late = await draftWithOffer(s, offer.id, [{ variantId: s.variantId, quantity: 1 }]);
      expect((await openDraft(s, late.body.data)).status).toBe(201);
      await t.jobs.runNow(CHECKOUT_EXPIRY_JOB);
      await t.drainOutbox();
      expect((await usagesOf(t.db, offer.id)).filter((u) => u.status === 'RELEASED')).toHaveLength(2);
    });

    it('enforces the per-customer limit when the payer claims, and marks paid usages APPLIED', async () => {
      const offer = await publishOffer(s, offerInput({ rules: { maxRedemptions: 50, perCustomerLimit: 1 } }));
      const a = await openCheckoutWithOffer(s, offer.id, [{ variantId: s.variantId, quantity: 1 }]);
      const b = await openCheckoutWithOffer(s, offer.id, [{ variantId: s.variantId, quantity: 1 }]);
      const customer = await newCustomer(t);
      const claimA = await claimAs(customer, a.token, a.checkout.version);
      expect(claimA.status).toBe(201);
      const claimB = await claimAs(customer, b.token, b.checkout.version);
      expect(claimB.status).toBe(422);
      expect(reasonOf(claimB)).toBe('PER_CUSTOMER_LIMIT_REACHED');
      expect((await t.db.one(`SELECT payer_user_id FROM checkouts WHERE id = $1`, [b.checkout.id])).payer_user_id).toBeNull();
      const someoneElse = await newCustomer(t);
      expect((await claimAs(someoneElse, b.token, b.checkout.version)).status).toBe(201);

      const paid = await payByCash(s, claimA.body.data);
      expect(paid.status).toBe(201);
      await t.drainOutbox();
      const usages = await usagesOf(t.db, offer.id);
      expect(usages.find((u) => u.checkout_id === a.checkout.id)).toMatchObject({ status: 'APPLIED', user_id: customer.userId });
      expect(usages.find((u) => u.checkout_id === b.checkout.id)).toMatchObject({ status: 'RESERVED', user_id: someoneElse.userId });
      // Still limited after payment: the applied use counts.
      const c = await openCheckoutWithOffer(s, offer.id, [{ variantId: s.variantId, quantity: 1 }]);
      expect(reasonOf(await claimAs(customer, c.token, c.checkout.version))).toBe('PER_CUSTOMER_LIMIT_REACHED');
    });

    it('B10: managed views count paid (applied) and still-held (reserved) usages; public views never show usage', async () => {
      const created = await createOffer(s, offerInput({ rules: { percentBps: 500, maxRedemptions: 50 } }));
      expect(created.usage).toEqual({ applied: 0, reserved: 0 });
      const published = await s.merchant.post(`/v1/businesses/${s.businessId}/offers/${created.id}/publish`, undefined, { idempotencyKey: true });
      expect(published.body.data.usage).toEqual({ applied: 0, reserved: 0 });
      const one = [{ variantId: s.variantId, quantity: 1 }];
      const [a, b, c] = [await openCheckoutWithOffer(s, created.id, one), await openCheckoutWithOffer(s, created.id, one), await openCheckoutWithOffer(s, created.id, one)];
      const usage = async () => {
        const res = await s.merchant.get(`/v1/businesses/${s.businessId}/management/offers?limit=100`);
        expect(res.status).toBe(200);
        const mine = res.body.data.find((o: { id: string }) => o.id === created.id);
        expect(contractProblems('Offer', mine)).toEqual([]);
        return mine.usage;
      };
      expect(await usage()).toEqual({ applied: 0, reserved: 3 });

      expect((await payByCash(s, a.checkout)).status).toBe(201);
      await t.drainOutbox();
      await ageCheckout(t, c.checkout.id, 3600); // hold lapsed: no longer counts, even before the expiry job
      expect(await usage()).toEqual({ applied: 1, reserved: 1 });
      const cancelled = await s.merchant.post(`/v1/checkouts/${b.checkout.id}/cancel`, { reason: 'Customer left (synthetic)' }, { idempotencyKey: true });
      expect(cancelled.status).toBe(201);
      expect(await usage()).toEqual({ applied: 1, reserved: 0 });

      const paused = await pauseOffer(s, created.id);
      expect(paused.body.data.usage).toEqual({ applied: 1, reserved: 0 });
      // A live economic edit drafts a new version: usage spans every version of the offer.
      const republished = await s.merchant.post(`/v1/businesses/${s.businessId}/offers/${created.id}/publish`, undefined, { idempotencyKey: true });
      const edited = await updateOffer(s, created.id, republished.body.data.version, offerInput({ rules: { percentBps: 700, maxRedemptions: 50 } }));
      expect(edited.status).toBe(200);
      expect(edited.body.data.usage).toEqual({ applied: 1, reserved: 0 });
      expect(contractProblems('Offer', edited.body.data)).toEqual([]);

      const publicList = await t.client().get(`/v1/businesses/${s.businessId}/offers`);
      expect(publicList.status).toBe(200);
      expect(publicList.body.data.find((o: { id: string }) => o.id === created.id)?.usage).toBeUndefined();
      expect(JSON.stringify(publicList.body)).not.toContain('"usage"');
    });

    it('serializes concurrent online orders of one customer against the per-customer limit', async () => {
      const offer = await publishOffer(s, offerInput({ rules: { maxRedemptions: 50, perCustomerLimit: 1 } }));
      const customer = await newCustomer(t);
      const results = await Promise.all([0, 1, 2, 3].map(() => prepareOrder(customer, orderIntent(s, { offerId: offer.id }))));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      for (const r of results.filter((x) => x.status !== 201)) {
        expect(r.status).toBe(422);
        expect(reasonOf(r)).toBe('PER_CUSTOMER_LIMIT_REACHED');
      }
      expect((await usagesOf(t.db, offer.id)).filter((u) => u.user_id === customer.userId)).toHaveLength(1);
    });
  });

  // =============================================================================================== frozen terms
  describe('frozen terms: edits, pauses and expiry never change opened or paid checkouts', () => {
    let s: SaleSetup;
    beforeAll(async () => {
      s = await createSaleSetup(t, { stock: 200 });
    });

    it('keeps the opened checkout and the paid order on the terms version they accepted', async () => {
      const offer = await publishOffer(s, offerInput({ rules: { percentBps: 1000 } }));
      const before = await openCheckoutWithOffer(s, offer.id);
      expect(before.checkout.money).toMatchObject({ discountMinor: 900, totalMinor: 8100 });

      const revised = await updateOffer(s, offer.id, offer.version, offerInput({ rules: { percentBps: 5000 } }));
      expect(revised.status).toBe(200);
      const fresh = await draftWithOffer(s, offer.id);
      expect(fresh.body.data.money).toMatchObject({ discountMinor: 4500, totalMinor: 4500 });

      const view = await s.merchant.get(`/v1/businesses/${s.businessId}/checkouts/${before.checkout.id}`);
      expect(view.body.data.money).toMatchObject({ discountMinor: 900, totalMinor: 8100 });
      const customer = await newCustomer(t);
      const claimed = await claimAs(customer, before.token, before.checkout.version);
      expect(claimed.status).toBe(201);
      const paid = await payByCash(s, claimed.body.data);
      expect(paid.status).toBe(201);
      expect(paid.body.data.checkout.money).toMatchObject({ discountMinor: 900, totalMinor: 8100 });
      const orderId = paid.body.data.checkout.orderIds[0];
      const order = await t.db.one(`SELECT total_minor, terms_snapshot FROM orders WHERE id = $1`, [orderId]);
      const v1 = await t.db.one(`SELECT id FROM offer_versions WHERE offer_id = $1 AND version = 1`, [offer.id]);
      expect(order.total_minor).toBe(8100);
      expect(order.terms_snapshot.appliedOffers).toEqual([expect.objectContaining({ offerId: offer.id, offerVersionId: v1.id, termsVersion: 1, discountMinor: 900 })]);
      const line = await t.db.one(`SELECT paid_minor, snapshot FROM order_lines WHERE order_id = $1`, [orderId]);
      expect(line.paid_minor).toBe(8100);
      expect(line.snapshot.appliedOffer).toMatchObject({ offerVersionId: v1.id, discountMinor: 900 });
    });

    it('a paused offer rejects new quotes but an already opened checkout is still paid at its frozen price', async () => {
      const offer = await publishOffer(s, offerInput({ rules: { percentBps: 2000 } }));
      const opened = await openCheckoutWithOffer(s, offer.id);
      expect((await pauseOffer(s, offer.id)).status).toBe(201);
      expect(reasonOf(await draftWithOffer(s, offer.id))).toBe('OFFER_PAUSED');
      const guest = await newGuest(t);
      expect(reasonOf(await prepareOrder(guest, orderIntent(s, { offerId: offer.id })))).toBe('OFFER_PAUSED');

      const customer = await newCustomer(t);
      const claimed = await claimAs(customer, opened.token, opened.checkout.version);
      expect(claimed.status).toBe(201);
      const paid = await payByCash(s, claimed.body.data);
      expect(paid.status).toBe(201);
      expect(paid.body.data.checkout.money).toMatchObject({ discountMinor: 1800, totalMinor: 7200 });
    });

    it('an expired offer rejects new quotes, keeps opened checkouts, and ends (immutable afterwards)', async () => {
      const endsAt = Date.now() + 4000;
      const offer = await publishOffer(s, offerInput({ rules: { percentBps: 1000 }, endsAt: new Date(endsAt).toISOString() }));
      const opened = await openCheckoutWithOffer(s, offer.id);
      await new Promise((r) => setTimeout(r, Math.max(0, endsAt - Date.now()) + 200));

      expect(['OFFER_EXPIRED', 'OFFER_ENDED']).toContain(reasonOf(await draftWithOffer(s, offer.id)));
      const managed = await s.merchant.get(`/v1/businesses/${s.businessId}/management/offers`);
      expect(managed.body.data.find((o: { id: string }) => o.id === offer.id).status).toBe('ENDED');
      expect((await t.client().get(`/v1/businesses/${s.businessId}/offers`)).body.data.map((o: { id: string }) => o.id)).not.toContain(offer.id);

      const customer = await newCustomer(t);
      const claimed = await claimAs(customer, opened.token, opened.checkout.version);
      expect(claimed.status).toBe(201);
      const paid = await payByCash(s, claimed.body.data);
      expect(paid.status).toBe(201);
      expect(paid.body.data.checkout.money).toMatchObject({ discountMinor: 900, totalMinor: 8100 });

      await t.jobs.runNow(OFFERS_END_JOB);
      const row = await t.db.one(`SELECT status, version FROM offers WHERE id = $1`, [offer.id]);
      expect(row.status).toBe('ENDED');
      expect(reasonOf(await draftWithOffer(s, offer.id))).toBe('OFFER_ENDED');
      const edit = await updateOffer(s, offer.id, row.version, offerInput());
      expect(edit.status).toBe(409);
      expect(edit.body.error.code).toBe('OFFER_STATE_CONFLICT');
      expect((await s.merchant.post(`/v1/businesses/${s.businessId}/offers/${offer.id}/publish`, undefined, { idempotencyKey: true })).status).toBe(409);
    });
  });
});
