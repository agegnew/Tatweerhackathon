import { createTestApp, TestApp } from '../support/harness';
import { regionMember } from '../support/factories/analytics';
import { createMerchantWorld } from '../support/factories/identity';
import { outboxPayloads } from '../support/factories/notifications';

/** After Liwa (0660): book ahead with a deposit, Bishara day, Tanbeet care, made to order and verified awards. */
describe('After Liwa: seasons and awards', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  const ymd = (offsetDays: number) => {
    const d = new Date(Date.now() + offsetDays * 86_400_000);
    return d.toISOString().slice(0, 10);
  };

  const bishara = (over: Record<string, unknown> = {}) => ({
    kind: 'BISHARA',
    title: { en: 'Bishara: first Khalas rutab', ar: 'بشارة: أول رطب الخلاص' },
    unit: { en: '1 kg basket', ar: 'سلة ١ كغ' },
    variety: 'Khalas',
    priceMinor: 18_000,
    depositMinor: 5_000,
    capacity: 5,
    maxPerBooking: 4,
    windowStart: ymd(150),
    windowEnd: ymd(180),
    ...over,
  });

  async function world() {
    const w = await createMerchantWorld(t.db);
    const owner = await t.client().actAs(w.owner.id);
    return { ...w, owner };
  }

  it('lets a farm open Bishara and a visitor book it for named people, within the cap', async () => {
    const w = await world();
    const created = await w.owner.post(`/v1/businesses/${w.businessId}/season-offers`, bishara());
    expect(created.status).toBe(201);
    const offer = created.body.data;
    expect(offer).toMatchObject({ kind: 'BISHARA', capacity: 5, booked: 0, left: 5, bookable: true, status: 'OPEN' });

    const pub = await t.client().get(`/v1/businesses/${w.businessId}/season-offers`);
    expect(pub.status).toBe(200);
    expect(pub.body.data.map((o: { id: string }) => o.id)).toEqual([offer.id]);
    expect((await t.client().get(`/v1/season-offers?kind=BISHARA`)).body.data.some((o: { id: string }) => o.id === offer.id)).toBe(true);

    const anon = await t.client().asGuest();
    expect((await anon.post(`/v1/season-offers/${offer.id}/bookings`, { quantity: 1, paymentMethod: 'APPLE_PAY' })).status).toBe(401);

    const visitor = t.client();
    await visitor.login();
    const booked = await visitor.post(`/v1/season-offers/${offer.id}/bookings`, {
      quantity: 2,
      paymentMethod: 'APPLE_PAY',
      recipients: [
        { name: 'Umm Khalid', city: 'AL_AIN', phone: '+971 50 123 4567' },
        { name: 'Uncle Saeed', city: 'ABU_DHABI' },
      ],
      giftMessage: 'The first rutab of the season, for you.',
    });
    expect(booked.status).toBe(201);
    const b = booked.body.data;
    expect(b).toMatchObject({ status: 'BOOKED', quantity: 2, totalMinor: 36_000, depositMinor: 10_000, balanceMinor: 26_000, isSimulated: true });
    expect(b.reference).toMatch(/^BSH-[2-9A-Z]{6}$/);
    expect(b.recipients).toEqual([
      { name: 'Umm Khalid', city: 'AL_AIN', phoneLast4: '4567' },
      { name: 'Uncle Saeed', city: 'ABU_DHABI', phoneLast4: null },
    ]);
    // The phone is stored encrypted only.
    const raw = await t.db.one(`SELECT recipients::text AS r FROM season_bookings WHERE id = $1`, [b.id]);
    expect(raw.r).not.toContain('123 4567');
    expect(raw.r).not.toContain('1234567');

    // More recipients than baskets, too many per booking, and over the cap are refused.
    expect(
      (
        await visitor.post(`/v1/season-offers/${offer.id}/bookings`, {
          quantity: 1,
          paymentMethod: 'APPLE_PAY',
          recipients: [
            { name: 'A b', city: 'DUBAI' },
            { name: 'C d', city: 'DUBAI' },
          ],
        })
      ).body.error.code,
    ).toBe('RECIPIENTS_OVER_QUANTITY');
    expect((await visitor.post(`/v1/season-offers/${offer.id}/bookings`, { quantity: 5, paymentMethod: 'APPLE_PAY' })).body.error.code).toBe('TOO_MANY');
    const other = t.client();
    await other.login();
    expect((await other.post(`/v1/season-offers/${offer.id}/bookings`, { quantity: 3, paymentMethod: 'GOOGLE_PAY' })).status).toBe(201);
    const full = await other.post(`/v1/season-offers/${offer.id}/bookings`, { quantity: 1, paymentMethod: 'GOOGLE_PAY' });
    expect(full.status).toBe(409);
    expect(full.body.error.code).toBe('SOLD_OUT');

    // The merchant sees the recipients with full phone numbers to deliver; another visitor sees nothing.
    const managed = await w.owner.get(`/v1/businesses/${w.businessId}/management/season-bookings?offerId=${offer.id}`);
    expect(managed.status).toBe(200);
    const mine = managed.body.data.find((x: { id: string }) => x.id === b.id);
    expect(mine.recipients[0].phone).toBe('+971501234567');
    expect(mine.customer.displayName).toEqual(expect.any(String));
    expect((await other.get(`/v1/me/season-bookings/${b.id}`)).status).toBe(404);
    expect((await visitor.get(`/v1/businesses/${w.businessId}/management/season-bookings`)).status).toBe(404);

    // Cancelling before the farm starts refunds the deposit and frees the places.
    const cancelled = await visitor.post(`/v1/me/season-bookings/${b.id}/cancel`);
    expect(cancelled.body.data).toMatchObject({ status: 'CANCELLED', refundedMinor: 10_000, balanceMinor: 0 });
    expect((await t.client().get(`/v1/season-offers/${offer.id}`)).body.data).toMatchObject({ booked: 3, left: 2 });
  });

  it('tells every visitor at once when Bishara is ready, then delivers', async () => {
    const w = await world();
    const offer = (await w.owner.post(`/v1/businesses/${w.businessId}/season-offers`, bishara())).body.data;
    const visitor = t.client();
    await visitor.login();
    const b = (await visitor.post(`/v1/season-offers/${offer.id}/bookings`, { quantity: 1, paymentMethod: 'PROVIDER_CARD' })).body.data;

    const ready = await w.owner.post(`/v1/businesses/${w.businessId}/season-offers/${offer.id}/ready`, { pickedOn: ymd(0) });
    expect(ready.status).toBe(200);
    expect(ready.body.data).toMatchObject({ status: 'READY', pickedOn: ymd(0) });
    expect((await visitor.get(`/v1/me/season-bookings/${b.id}`)).body.data.status).toBe('READY');
    expect((await visitor.post(`/v1/me/season-bookings/${b.id}/cancel`)).body.error.code).toBe('TOO_LATE_TO_CANCEL');

    const events = (await outboxPayloads(t.db, 'season.booking.ready')).filter((p) => p.bookingId === b.id);
    expect(events).toEqual([expect.objectContaining({ userId: visitor.userId, businessId: w.businessId, kind: 'BISHARA', pickedOn: ymd(0) })]);
    await t.drainOutbox();
    const notice = await t.db.one(`SELECT payload FROM notifications WHERE user_id = $1 AND template_key = 'season.booking.ready'`, [visitor.userId]);
    expect(notice.payload).toMatchObject({ title: 'Bishara is ready', actionPath: `/bookings/${b.id}` });

    const done = await w.owner.post(`/v1/businesses/${w.businessId}/season-offers/${offer.id}/deliver-all`);
    expect(done.body.data).toEqual({ delivered: 1 });
    expect((await visitor.get(`/v1/me/season-bookings/${b.id}`)).body.data.status).toBe('DELIVERED');
  });

  it('keeps the Tanbeet care calendar of a home palm', async () => {
    const w = await world();
    const offer = (
      await w.owner.post(
        `/v1/businesses/${w.businessId}/season-offers`,
        bishara({ kind: 'TANBEET', title: { en: 'Tanbeet kit' }, unit: { en: 'Kit of 3 spathes' }, priceMinor: 9_000, depositMinor: 3_000 }),
      )
    ).body.data;
    const visitor = t.client();
    await visitor.login();
    const gift = await visitor.post(`/v1/season-offers/${offer.id}/bookings`, { quantity: 1, paymentMethod: 'APPLE_PAY', recipients: [{ name: 'Aa bb', city: 'DUBAI' }] });
    expect(gift.body.error.code).toBe('NO_RECIPIENTS');
    const b = (await visitor.post(`/v1/season-offers/${offer.id}/bookings`, { quantity: 1, paymentMethod: 'APPLE_PAY' })).body.data;
    expect(b.reference).toMatch(/^TNB-/);
    expect((await visitor.put(`/v1/me/season-bookings/${b.id}/care`, { step: 'POLLINATE', done: true })).body.data.careDone).toEqual(['POLLINATE']);
    expect((await visitor.put(`/v1/me/season-bookings/${b.id}/care`, { step: 'POLLINATE', done: true })).body.data.careDone).toEqual(['POLLINATE']);
    expect((await visitor.put(`/v1/me/season-bookings/${b.id}/care`, { step: 'THIN', done: true })).body.data.careDone.sort()).toEqual(['POLLINATE', 'THIN']);
    expect((await visitor.put(`/v1/me/season-bookings/${b.id}/care`, { step: 'POLLINATE', done: false })).body.data.careDone).toEqual(['THIN']);
    expect((await visitor.put(`/v1/me/season-bookings/${b.id}/care`, { step: 'WATER', done: true })).status).toBe(400);
  });

  it('runs a made-to-order Talli piece from booking to delivery, and a decline refunds', async () => {
    const w = await world();
    const create = await w.owner.post(
      `/v1/businesses/${w.businessId}/season-offers`,
      bishara({
        kind: 'MADE_TO_ORDER',
        title: { en: 'Talli trim for Eid' },
        unit: { en: 'One trim' },
        variety: undefined,
        priceMinor: 45_000,
        depositMinor: 15_000,
        windowStart: ymd(20),
        windowEnd: ymd(90),
        occasions: ['EID_AL_FITR', 'WEDDING'],
      }),
    );
    expect(create.status).toBe(201);
    const offer = create.body.data;
    const visitor = t.client();
    await visitor.login();
    expect((await visitor.post(`/v1/season-offers/${offer.id}/bookings`, { quantity: 1, paymentMethod: 'APPLE_PAY' })).body.error.code).toBe('OCCASION_REQUIRED');
    expect(
      (await visitor.post(`/v1/season-offers/${offer.id}/bookings`, { quantity: 1, paymentMethod: 'APPLE_PAY', occasion: 'EID_AL_FITR', dueDate: ymd(5) })).body.error.code,
    ).toBe('DUE_DATE_OUT_OF_WINDOW');
    const b = (
      await visitor.post(`/v1/season-offers/${offer.id}/bookings`, {
        quantity: 1,
        paymentMethod: 'APPLE_PAY',
        occasion: 'EID_AL_FITR',
        dueDate: ymd(60),
        note: 'Gold and green, for my daughter',
      })
    ).body.data;
    expect(b).toMatchObject({ status: 'BOOKED', occasion: 'EID_AL_FITR', dueDate: ymd(60), note: 'Gold and green, for my daughter' });

    // Made-to-order pieces are not readied in bulk; they are accepted, shown halfway, then readied one by one.
    expect((await w.owner.post(`/v1/businesses/${w.businessId}/season-offers/${offer.id}/ready`, {})).body.error.code).toBe('ONE_BY_ONE');
    expect((await w.owner.post(`/v1/businesses/${w.businessId}/season-bookings/${b.id}/progress`, { photoUrl: 'https://example.com/a.jpg' })).body.error.code).toBe(
      'NOT_IN_PROGRESS',
    );
    const accepted = await w.owner.post(`/v1/businesses/${w.businessId}/season-bookings/${b.id}/accept`, { madeBy: 'Umm Saeed with her granddaughter Maitha' });
    expect(accepted.body.data).toMatchObject({ status: 'ACCEPTED', madeBy: 'Umm Saeed with her granddaughter Maitha' });
    expect((await visitor.post(`/v1/me/season-bookings/${b.id}/cancel`)).body.error.code).toBe('TOO_LATE_TO_CANCEL');
    const half = await w.owner.post(`/v1/businesses/${w.businessId}/season-bookings/${b.id}/progress`, { photoUrl: '/media/talli-half.jpg', note: 'Half the trim is done' });
    expect(half.body.data.progress).toMatchObject({ photoUrl: '/media/talli-half.jpg', note: 'Half the trim is done' });
    expect((await w.owner.post(`/v1/businesses/${w.businessId}/season-bookings/${b.id}/progress`, { photoUrl: 'javascript:alert(1)' })).status).toBe(400);
    expect((await w.owner.post(`/v1/businesses/${w.businessId}/season-bookings/${b.id}/ready`)).body.data.status).toBe('READY');
    expect((await w.owner.post(`/v1/businesses/${w.businessId}/season-bookings/${b.id}/deliver`)).body.data.status).toBe('DELIVERED');
    const types = (await t.db.query(`SELECT event_type FROM outbox_events WHERE aggregate_id = $1 ORDER BY created_at, id`, [b.id])).map((r) => r.event_type);
    expect(types).toEqual(['season.booking.created', 'season.booking.accepted', 'season.booking.progress', 'season.booking.ready', 'season.booking.delivered']);

    const second = (
      await visitor.post(`/v1/season-offers/${offer.id}/bookings`, { quantity: 1, paymentMethod: 'GOOGLE_PAY', occasion: 'WEDDING', dueDate: ymd(80) })
    ).body.data;
    const declined = await w.owner.post(`/v1/businesses/${w.businessId}/season-bookings/${second.id}/decline`, { note: 'Fully booked before Eid' });
    expect(declined.body.data).toMatchObject({ status: 'DECLINED', refundedMinor: 15_000, makerNote: 'Fully booked before Eid' });
    expect((await outboxPayloads(t.db, 'season.booking.declined')).some((p) => p.bookingId === second.id && p.refundedMinor === 15_000)).toBe(true);
  });

  it('shows verified competition results as badges only the community admin can enter', async () => {
    const w = await world();
    const admin = await regionMember(t, w.regionId, 'COMMUNITY_ADMIN');
    const result = {
      businessId: w.businessId,
      competition: { en: 'Liwa Dates Festival', ar: 'مهرجان ليوا للرطب' },
      category: { en: 'Khalas', ar: 'خلاص' },
      place: 1,
      seasonYear: 2026,
      sourceUrl: 'https://www.wam.ae/en/article/c1dski4-22nd-edition-liwa-dates-festival-successfully',
    };
    // A farm can never give itself a badge.
    expect((await w.owner.post(`/v1/admin/regions/${w.regionId}/awards`, result)).status).toBe(404);
    const created = await admin.post(`/v1/admin/regions/${w.regionId}/awards`, result);
    expect(created.status).toBe(201);
    const award = created.body.data;
    expect(award).toMatchObject({ place: 1, seasonYear: 2026, validUntil: '2027-12-31', category: { en: 'Khalas', ar: 'خلاص' } });
    expect((await admin.post(`/v1/admin/regions/${w.regionId}/awards`, result)).body.error.code).toBe('AWARD_EXISTS');

    const badges = await t.client().get(`/v1/businesses/${w.businessId}/awards`);
    expect(badges.body.data.map((a: { id: string }) => a.id)).toEqual([award.id]);
    expect((await t.client().get(`/v1/awards?category=khalas`)).body.data.some((a: { id: string }) => a.id === award.id)).toBe(true);

    // Champion dates need one of the farm's current awards.
    const champion = (over: Record<string, unknown> = {}) =>
      bishara({ kind: 'CHAMPION', title: { en: 'Champion Khalas for Ramadan' }, unit: { en: '2 kg box' }, windowStart: ymd(50), windowEnd: ymd(80), ...over });
    expect((await w.owner.post(`/v1/businesses/${w.businessId}/season-offers`, champion())).body.error.code).toBe('AWARD_REQUIRED');
    const other = await createMerchantWorld(t.db, { regionId: w.regionId });
    const foreign = await admin.post(`/v1/admin/regions/${w.regionId}/awards`, { ...result, businessId: other.businessId });
    expect((await w.owner.post(`/v1/businesses/${w.businessId}/season-offers`, champion({ awardId: foreign.body.data.id }))).body.error.code).toBe('AWARD_NOT_FOUND');
    const offer = (await w.owner.post(`/v1/businesses/${w.businessId}/season-offers`, champion({ awardId: award.id }))).body.data;
    expect(offer.award).toMatchObject({ id: award.id, place: 1 });

    // Withdrawing the result removes the badge everywhere and stops new champion bookings.
    const revoked = await admin.post(`/v1/admin/regions/${w.regionId}/awards/${award.id}/revoke`);
    expect(revoked.body.data.revokedAt).toEqual(expect.any(String));
    expect((await t.client().get(`/v1/businesses/${w.businessId}/awards`)).body.data).toEqual([]);
    const visitor = t.client();
    await visitor.login();
    expect((await visitor.post(`/v1/season-offers/${offer.id}/bookings`, { quantity: 1, paymentMethod: 'APPLE_PAY' })).status).toBe(404);
    const audit = await t.db.query(`SELECT action FROM audit_events WHERE resource_id = $1 ORDER BY created_at`, [award.id]);
    expect(audit.map((a) => a.action)).toEqual(['farm_award.created', 'farm_award.revoked']);
  });

  it('checks the offer rules and the merchant permissions', async () => {
    const w = await world();
    const post = (body: Record<string, unknown>) => w.owner.post(`/v1/businesses/${w.businessId}/season-offers`, body);
    expect((await post(bishara({ depositMinor: 20_000 }))).body.error.code).toBe('DEPOSIT_OVER_PRICE');
    expect((await post(bishara({ windowEnd: ymd(100) }))).body.error.code).toBe('WINDOW_ORDER');
    expect((await post(bishara({ occasions: ['WEDDING'] }))).body.error.code).toBe('NO_OCCASIONS');
    expect((await post(bishara({ kind: 'MADE_TO_ORDER' }))).body.error.code).toBe('OCCASION_REQUIRED');

    const offer = (await post(bishara())).body.data;
    const paused = await w.owner.patch(`/v1/businesses/${w.businessId}/season-offers/${offer.id}`, { status: 'PAUSED' });
    expect(paused.body.data.status).toBe('PAUSED');
    expect((await t.client().get(`/v1/businesses/${w.businessId}/season-offers`)).body.data).toEqual([]);
    expect((await t.client().get(`/v1/season-offers/${offer.id}`)).status).toBe(404);
    await w.owner.patch(`/v1/businesses/${w.businessId}/season-offers/${offer.id}`, { status: 'OPEN' });

    const visitor = t.client();
    await visitor.login();
    await visitor.post(`/v1/season-offers/${offer.id}/bookings`, { quantity: 2, paymentMethod: 'APPLE_PAY' });
    expect((await w.owner.patch(`/v1/businesses/${w.businessId}/season-offers/${offer.id}`, { capacity: 1 })).body.error.code).toBe('CAPACITY_BELOW_BOOKED');
    expect((await visitor.post(`/v1/businesses/${w.businessId}/season-offers`, bishara())).status).toBe(404);
    expect((await visitor.post(`/v1/businesses/${w.businessId}/season-offers/${offer.id}/ready`, {})).status).toBe(404);

    const list = await w.owner.get(`/v1/businesses/${w.businessId}/management/season-offers`);
    expect(list.body.data[0]).toMatchObject({ id: offer.id, counts: { BOOKED: 1 } });
  });
});
