import { createTestApp, TestApp } from '../support/harness';
import { createUser } from '../support/factories/identity';
import {
  claimGuestOrder,
  createOrder,
  createPassportProgram,
  createSaleWorld,
  publishOrderClaimed,
  publishOrderCompleted,
  refundOrder,
  setOrderStatus,
} from '../support/factories/orders-fixtures';
import { OutboxService } from '../../src/core/messaging/outbox.service';
import { PassportService } from '../../src/features/passport/passport.service';

describe('BE-016 persistent passport and purchase stamps', () => {
  let t: TestApp;
  let passports: PassportService;
  beforeAll(async () => {
    t = await createTestApp();
    passports = t.app.get(PassportService);
  });
  afterAll(() => t.close());

  const stampsOf = (orderId: string) => t.db.query(`SELECT * FROM stamps WHERE order_id = $1 ORDER BY awarded_at`, [orderId]);
  const eventsOf = (type: string, key: string, value: string) =>
    t.db.query(`SELECT * FROM outbox_events WHERE event_type = $1 AND payload->>$2 = $3`, [type, key, value]);
  /** Simulates a crash after the effect but before acknowledgement: forget inbox rows and redeliver. */
  const redeliver = async (consumer: string, eventIds: string[]) => {
    await t.db.exec(`DELETE FROM consumer_inbox WHERE consumer_name = $1 AND event_id = ANY($2::uuid[])`, [consumer, eventIds]);
    await t.db.exec(`UPDATE outbox_events SET status = 'PENDING', available_at = now() WHERE id = ANY($1::uuid[])`, [eventIds]);
    await t.drainOutbox();
  };

  async function setup(policy?: unknown) {
    const w = await createSaleWorld(t);
    const program = await createPassportProgram(t.db, { regionId: w.regionId, policy });
    const customer = await createUser(t.db, { displayName: 'Visitor (synthetic)' });
    return { w, program, customer };
  }

  it('lists only active programs of an active region (public, paginated)', async () => {
    const w = await createSaleWorld(t);
    const p1 = await createPassportProgram(t.db, { regionId: w.regionId });
    await createPassportProgram(t.db, { regionId: w.regionId, active: false, nameEn: 'Retired (synthetic)' });
    const p2 = await createPassportProgram(t.db, { regionId: w.regionId, nameEn: 'Second', nameAr: null, policyVersion: 3 });
    const other = await createSaleWorld(t);
    await createPassportProgram(t.db, { regionId: other.regionId });

    const c = t.client();
    const first = await c.get(`/v1/regions/${w.regionId}/passport-programs?limit=1`);
    expect(first.status).toBe(200);
    expect(first.headers['cache-control']).toBe('public, max-age=60');
    expect(first.body.data).toEqual([{ id: p1.id, regionId: w.regionId, name: { en: 'Liwa Passport (synthetic)', ar: 'جواز ليوا' }, policyVersion: 1, active: true }]);
    expect(first.body.page.nextCursor).toEqual(expect.any(String));
    const second = await c.get(`/v1/regions/${w.regionId}/passport-programs?limit=1&cursor=${first.body.page.nextCursor}`);
    expect(second.body.data).toEqual([{ id: p2.id, regionId: w.regionId, name: { en: 'Second' }, policyVersion: 3, active: true }]);
    expect(second.body.page.nextCursor).toBeNull();

    expect((await c.get(`/v1/regions/${crypto.randomUUID()}/passport-programs`)).status).toBe(404);
    expect((await c.get(`/v1/regions/not-a-uuid/passport-programs`)).status).toBe(400);
    expect((await c.get(`/v1/regions/${w.regionId}/passport-programs?cursor=garbage`)).body.error.code).toBe('INVALID_CURSOR');
  });

  it('initializes the caller passport idempotently without marketing enrollment', async () => {
    const { w, program, customer } = await setup();
    const c = await t.client().actAs(customer.id);

    const missing = await c.get(`/v1/me/passport?programId=${program.id}`);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('PASSPORT_NOT_INITIALIZED');

    const key = `init-${crypto.randomUUID()}`;
    const created = await c.post('/v1/me/passports', { programId: program.id }, { idempotencyKey: key });
    expect(created.status).toBe(201);
    expect(created.body.data).toEqual({
      id: expect.any(String),
      programId: program.id,
      stamps: [],
      activeStampCount: 0,
      historicalStampCount: 0,
      challengeProgress: [],
      nextCursor: null,
    });
    const replay = await c.post('/v1/me/passports', { programId: program.id }, { idempotencyKey: key });
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const again = await Promise.all(
      [1, 2, 3].map(() => c.post('/v1/me/passports', { programId: program.id }, { idempotencyKey: true })),
    );
    for (const r of again) {
      expect(r.status).toBe(201);
      expect(r.body.data.id).toBe(created.body.data.id);
    }
    expect((await t.db.one(`SELECT count(*)::int AS n FROM passports WHERE user_id = $1`, [customer.id])).n).toBe(1);
    expect((await t.db.one(`SELECT count(*)::int AS n FROM communication_consents WHERE user_id = $1`, [customer.id])).n).toBe(0);
    expect((await c.get(`/v1/me/passport?programId=${program.id}`)).body.data.id).toBe(created.body.data.id);

    const inactive = await createPassportProgram(t.db, { regionId: w.regionId, active: false });
    const r422 = await c.post('/v1/me/passports', { programId: inactive.id }, { idempotencyKey: true });
    expect(r422.status).toBe(422);
    expect(r422.body.error.code).toBe('INELIGIBLE');
    expect((await c.post('/v1/me/passports', { programId: crypto.randomUUID() }, { idempotencyKey: true })).status).toBe(404);
    expect((await c.post('/v1/me/passports', { programId: program.id, marketing: true }, { idempotencyKey: true })).status).toBe(400);
    expect((await c.post('/v1/me/passports', { programId: program.id })).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const guest = await t.client().asGuest();
    expect((await guest.post('/v1/me/passports', { programId: program.id }, { idempotencyKey: true })).status).toBe(401);
    expect((await guest.get(`/v1/me/passport?programId=${program.id}`)).status).toBe(401);
  });

  it('awards exactly one stamp per order under duplicate and re-delivered completion events', async () => {
    const { w, program, customer } = await setup();
    const order = await createOrder(t, w, { customerUserId: customer.id });
    await publishOrderCompleted(t, order.orderId); // duplicate completion event
    await t.drainOutbox();

    const stamps = await stampsOf(order.orderId);
    expect(stamps).toHaveLength(1);
    expect(stamps[0]).toMatchObject({
      user_id: customer.id,
      program_id: program.id,
      business_id: w.businessId,
      kind: 'PURCHASE',
      channel: 'IN_STORE',
      assurance: 'MERCHANT_CONFIRMED',
      status: 'ACTIVE',
      qualifying_net_minor: 9000,
    });
    expect(stamps[0].rule_snapshot).toMatchObject({
      programId: program.id,
      policyVersion: 1,
      purchaseRule: { minimumNetMerchandiseMinor: 1, completionRequired: true, oneStampPerOrder: true },
      evaluatedNetMerchandiseMinor: 9000,
      provenance: { eventType: 'order.completed', eventId: expect.any(String) },
      order: { channel: 'IN_STORE', assurance: 'MERCHANT_CONFIRMED' },
    });
    expect((await t.db.one(`SELECT count(*)::int AS n FROM passports WHERE user_id = $1`, [customer.id])).n).toBe(1);

    const completed = await eventsOf('order.completed', 'orderId', order.orderId);
    await redeliver('passport.purchase-stamps', completed.map((e) => e.id));
    expect(await stampsOf(order.orderId)).toHaveLength(1);
    const awarded = await eventsOf('passport.stamp.awarded', 'orderId', order.orderId);
    expect(awarded).toHaveLength(1);
    expect(awarded[0].payload).toEqual({
      stampId: stamps[0].id,
      passportId: stamps[0].passport_id,
      userId: customer.id,
      programId: program.id,
      kind: 'PURCHASE',
      businessId: w.businessId,
      orderId: order.orderId,
      regionId: w.regionId,
    });

    const c = await t.client().actAs(customer.id);
    const view = await c.get(`/v1/me/passport?programId=${program.id}`);
    expect(view.status).toBe(200);
    expect(view.headers['cache-control']).toBe('no-store');
    expect(view.body.data).toMatchObject({ activeStampCount: 1, historicalStampCount: 1, challengeProgress: [], nextCursor: null });
    expect(view.body.data.stamps).toEqual([
      {
        id: stamps[0].id,
        businessId: w.businessId,
        programId: program.id,
        kind: 'PURCHASE',
        channel: 'IN_STORE',
        status: 'ACTIVE',
        awardedAt: expect.any(String),
        assurance: 'MERCHANT_CONFIRMED',
        orderId: order.orderId,
      },
    ]);
  });

  it('never creates a second stamp or passport under concurrent processing', async () => {
    const { w, customer } = await setup();
    const order = await createOrder(t, w, { customerUserId: customer.id, publish: false });
    const outcomes = await Promise.all([1, 2, 3, 4].map(() => passports.awardPurchaseStamps(order.orderId)));
    const flat = outcomes.flat();
    expect(flat.filter((o) => o.outcome === 'AWARDED')).toHaveLength(1);
    expect(flat.filter((o) => o.outcome === 'ALREADY_AWARDED')).toHaveLength(3);
    expect(await stampsOf(order.orderId)).toHaveLength(1);
    expect((await t.db.one(`SELECT count(*)::int AS n FROM passports WHERE user_id = $1`, [customer.id])).n).toBe(1);

    // Several workers delivering duplicate completion events in parallel.
    const second = await createOrder(t, w, { customerUserId: customer.id, publish: false });
    for (let i = 0; i < 3; i++) await publishOrderCompleted(t, second.orderId);
    await Promise.all([t.outbox.drainOnce(1), t.outbox.drainOnce(1), t.outbox.drainOnce(1)]);
    await t.drainOutbox();
    expect(await stampsOf(second.orderId)).toHaveLength(1);
    expect(await eventsOf('passport.stamp.awarded', 'orderId', second.orderId)).toHaveLength(1);
  });

  it('gives an unclaimed guest order no stamp until it is claimed, then exactly one', async () => {
    const { w, customer } = await setup();
    const order = await createOrder(t, w, { guest: true });
    await t.drainOutbox();
    expect(await stampsOf(order.orderId)).toHaveLength(0);
    expect((await t.db.one(`SELECT count(*)::int AS n FROM passports WHERE user_id = $1`, [customer.id])).n).toBe(0);

    await claimGuestOrder(t, order.orderId, customer.id);
    await t.drainOutbox();
    let stamps = await stampsOf(order.orderId);
    expect(stamps).toHaveLength(1);
    expect(stamps[0].user_id).toBe(customer.id);

    // Repeated claim (same owner) and replayed completion do not duplicate it.
    await claimGuestOrder(t, order.orderId, customer.id);
    await publishOrderCompleted(t, order.orderId);
    await t.drainOutbox();
    expect(await stampsOf(order.orderId)).toHaveLength(1);

    // Claim race: duplicate claim + completion events processed by parallel workers.
    const raced = await createOrder(t, w, { guest: true, publish: false });
    await claimGuestOrder(t, raced.orderId, customer.id, { publish: false });
    await publishOrderClaimed(t, raced.orderId);
    await publishOrderClaimed(t, raced.orderId);
    await publishOrderCompleted(t, raced.orderId);
    await Promise.all([t.outbox.drainOnce(1), t.outbox.drainOnce(1), t.outbox.drainOnce(1)]);
    await t.drainOutbox();
    stamps = await stampsOf(raced.orderId);
    expect(stamps).toHaveLength(1);
    expect(await eventsOf('passport.stamp.awarded', 'orderId', raced.orderId)).toHaveLength(1);

    // A claim before fulfillment completes earns nothing yet; completion awards it once.
    const pending = await createOrder(t, w, { guest: true, channel: 'ONLINE', status: 'SHIPPED' });
    await claimGuestOrder(t, pending.orderId, customer.id);
    await t.drainOutbox();
    expect(await stampsOf(pending.orderId)).toHaveLength(0);
    await setOrderStatus(t, pending.orderId, 'COMPLETED');
    await t.drainOutbox();
    expect(await stampsOf(pending.orderId)).toHaveLength(1);
  });

  it('online is a channel attribute: no stamp while paid-but-unfulfilled, one ONLINE stamp after completion', async () => {
    const { w, program, customer } = await setup();
    const before = (await t.db.one(`SELECT count(*)::int AS n FROM stamps WHERE user_id = $1`, [customer.id])).n;

    // A QR scan / opened checkout is not a purchase.
    await t.db.transaction(() =>
      t.app.get(OutboxService).publish({
        type: 'checkout.opened',
        aggregateType: 'checkout',
        aggregateId: crypto.randomUUID(),
        payload: { checkoutId: crypto.randomUUID(), businessId: w.businessId, branchId: w.branchId },
      }),
    );
    const order = await createOrder(t, w, { customerUserId: customer.id, channel: 'ONLINE', status: 'SHIPPED', assurance: 'PROVIDER_VERIFIED' });
    await publishOrderCompleted(t, order.orderId); // premature hint: the database says SHIPPED
    await t.drainOutbox();
    expect(await stampsOf(order.orderId)).toHaveLength(0);
    expect((await t.db.one(`SELECT count(*)::int AS n FROM stamps WHERE user_id = $1`, [customer.id])).n).toBe(before);

    await setOrderStatus(t, order.orderId, 'COMPLETED');
    await publishOrderCompleted(t, order.orderId);
    await t.drainOutbox();
    const stamps = await stampsOf(order.orderId);
    expect(stamps).toHaveLength(1);
    expect(stamps[0]).toMatchObject({ kind: 'PURCHASE', channel: 'ONLINE', assurance: 'PROVIDER_VERIFIED', program_id: program.id });
    expect((await t.db.one(`SELECT count(*)::int AS n FROM stamps WHERE user_id = $1`, [customer.id])).n).toBe(before + 1);
  });

  it('keeps the stamp on a partial refund and reverses it (retained) when eligible value is gone', async () => {
    const { w, program, customer } = await setup();
    const order = await createOrder(t, w, {
      customerUserId: customer.id,
      lines: [{ unitPriceMinor: 4500 }, { unitPriceMinor: 3000 }],
      deliveryMinor: 1500,
    });
    await t.drainOutbox();
    const [stamp] = await stampsOf(order.orderId);
    expect(stamp.status).toBe('ACTIVE');

    await refundOrder(t, order.orderId, { lines: [{ orderLineId: order.lineIds[0], amountMinor: 4500, quantity: 1 }] });
    await refundOrder(t, order.orderId, { lines: [{ orderLineId: order.lineIds[1], amountMinor: 3000 }], status: 'PENDING' });
    await t.drainOutbox();
    expect((await stampsOf(order.orderId))[0].status).toBe('ACTIVE');
    expect(await eventsOf('passport.stamp.reversed', 'orderId', order.orderId)).toHaveLength(0);

    await refundOrder(t, order.orderId, { lines: [{ orderLineId: order.lineIds[1], amountMinor: 3000, quantity: 1 }] });
    await t.drainOutbox();
    const after = await stampsOf(order.orderId);
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(stamp.id);
    expect(after[0].status).toBe('REVERSED');
    expect(after[0].reversed_at).toBeInstanceOf(Date);
    expect(after[0].reversal_reason).toMatch(/Refund confirmed: .*AED 0\.00.*AED 0\.01/);
    expect(after[0].qualifying_net_minor).toBe(7500); // award-time evidence is not rewritten

    const refundEvents = await eventsOf('refund.succeeded', 'orderId', order.orderId);
    await redeliver('passport.refund-reevaluation', refundEvents.map((e) => e.id));
    await publishOrderCompleted(t, order.orderId);
    await t.drainOutbox();
    const reversed = await eventsOf('passport.stamp.reversed', 'orderId', order.orderId);
    expect(reversed).toHaveLength(1);
    expect(reversed[0].payload).toMatchObject({ stampId: stamp.id, userId: customer.id, programId: program.id, kind: 'PURCHASE' });
    expect(await stampsOf(order.orderId)).toHaveLength(1);

    const c = await t.client().actAs(customer.id);
    const view = await c.get(`/v1/me/passport?programId=${program.id}`);
    expect(view.body.data).toMatchObject({ activeStampCount: 0, historicalStampCount: 1 });
    expect(view.body.data.stamps[0]).toMatchObject({ id: stamp.id, status: 'REVERSED', reversalReason: expect.stringContaining('Refund confirmed') });
  });

  it('re-evaluates refunds against the original terms frozen with the stamp', async () => {
    const policy = { purchaseRule: { minimumNetMerchandiseMinor: 5000, allowedAssurance: ['MERCHANT_CONFIRMED'] } };
    const { w, program, customer } = await setup(policy);
    const order = await createOrder(t, w, { customerUserId: customer.id, lines: [{ unitPriceMinor: 6000 }, { unitPriceMinor: 2000 }] });
    await t.drainOutbox();
    expect((await stampsOf(order.orderId))[0].status).toBe('ACTIVE');

    // The program later becomes much harsher; the existing stamp keeps its original threshold.
    await t.db.exec(
      `UPDATE passport_programs SET policy = $2, policy_version = 2 WHERE id = $1`,
      [program.id, JSON.stringify({ purchaseRule: { minimumNetMerchandiseMinor: 1_000_000 } })],
    );
    await refundOrder(t, order.orderId, { lines: [{ orderLineId: order.lineIds[1], amountMinor: 2000 }] });
    await t.drainOutbox();
    expect((await stampsOf(order.orderId))[0].status).toBe('ACTIVE'); // 6000 >= original 5000

    await refundOrder(t, order.orderId, { lines: [{ orderLineId: order.lineIds[0], amountMinor: 1500 }] });
    await t.drainOutbox();
    const [s] = await stampsOf(order.orderId);
    expect(s.status).toBe('REVERSED'); // 4500 < original 5000
    expect(s.reversal_reason).toContain('AED 50.00');
    expect(s.reversal_reason).toContain('policy v1');
  });

  it('applies assurance, shipping/fee exclusion, completion, active-program and per-program rules', async () => {
    // Program accepts provider-verified evidence only.
    const strict = await setup({ purchaseRule: { allowedAssurance: ['PROVIDER_VERIFIED'] } });
    const cash = await createOrder(t, strict.w, { customerUserId: strict.customer.id, assurance: 'MERCHANT_CONFIRMED' });
    const card = await createOrder(t, strict.w, { customerUserId: strict.customer.id, assurance: 'PROVIDER_VERIFIED' });
    // Missing policy fields use safe defaults: simulated evidence is not accepted unless the program says so.
    const defaults = await setup({});
    const simulated = await createOrder(t, defaults.w, { customerUserId: defaults.customer.id, assurance: 'SIMULATED' });
    const merchant = await createOrder(t, defaults.w, { customerUserId: defaults.customer.id, assurance: 'MERCHANT_CONFIRMED' });
    // Only delivery and fees were paid: no qualifying merchandise.
    const feesOnly = await createOrder(t, defaults.w, {
      customerUserId: defaults.customer.id,
      lines: [{ unitPriceMinor: 2000, discountMinor: 2000 }],
      deliveryMinor: 1500,
      feeMinor: 500,
    });
    const cancelled = await createOrder(t, defaults.w, { customerUserId: defaults.customer.id, status: 'CANCELLED' });
    await publishOrderCompleted(t, cancelled.orderId);
    await t.drainOutbox();

    expect(await stampsOf(cash.orderId)).toHaveLength(0);
    expect(await stampsOf(card.orderId)).toHaveLength(1);
    expect(await stampsOf(simulated.orderId)).toHaveLength(0);
    expect(await stampsOf(merchant.orderId)).toHaveLength(1);
    expect(await stampsOf(feesOnly.orderId)).toHaveLength(0);
    expect(await stampsOf(cancelled.orderId)).toHaveLength(0);

    const outcome = await passports.awardPurchaseStamps(feesOnly.orderId);
    expect(outcome).toEqual([{ programId: defaults.program.id, outcome: 'NOT_ELIGIBLE', reasons: ['BELOW_MINIMUM'], netEligibleMerchandiseMinor: 0 }]);

    // Two active programs in one region: one stamp per program; inactive programs award nothing.
    const multi = await setup();
    const second = await createPassportProgram(t.db, { regionId: multi.w.regionId });
    const retired = await createPassportProgram(t.db, { regionId: multi.w.regionId, active: false });
    const order = await createOrder(t, multi.w, { customerUserId: multi.customer.id });
    await t.drainOutbox();
    const stamps = await stampsOf(order.orderId);
    expect(stamps.map((s) => s.program_id).sort()).toEqual([multi.program.id, second.id].sort());
    expect(stamps.some((s) => s.program_id === retired.id)).toBe(false);
  });

  it('ignores completion processed after a full refund (reordering) and orders of unrelated regions', async () => {
    const { w, customer } = await setup();
    const order = await createOrder(t, w, { customerUserId: customer.id, publish: false });
    await refundOrder(t, order.orderId, { lines: [{ orderLineId: order.lineIds[0], amountMinor: 9000, quantity: 2 }] });
    await t.drainOutbox(); // refund event first: nothing to reverse yet
    await publishOrderCompleted(t, order.orderId); // completion processed late
    await t.drainOutbox();
    expect(await stampsOf(order.orderId)).toHaveLength(0);

    const noProgram = await createSaleWorld(t);
    const elsewhere = await createOrder(t, noProgram, { customerUserId: customer.id });
    await t.drainOutbox();
    expect(await stampsOf(elsewhere.orderId)).toHaveLength(0);
  });

  it('shows each user only their own collection', async () => {
    const { w, program, customer } = await setup();
    await createOrder(t, w, { customerUserId: customer.id });
    await t.drainOutbox();
    const other = await createUser(t.db, { displayName: 'Someone else' });

    const a = await t.client().actAs(customer.id);
    const b = await t.client().actAs(other.id);
    expect((await a.get(`/v1/me/passport?programId=${program.id}`)).body.data.stamps).toHaveLength(1);
    const bView = await b.get(`/v1/me/passport?programId=${program.id}`);
    expect(bView.status).toBe(404);
    expect(bView.body.error.code).toBe('PASSPORT_NOT_INITIALIZED');
    const bInit = await b.post('/v1/me/passports', { programId: program.id }, { idempotencyKey: true });
    expect(bInit.status).toBe(201);
    expect(bInit.body.data.stamps).toEqual([]);
    expect(bInit.body.data.id).not.toBe((await a.get(`/v1/me/passport?programId=${program.id}`)).body.data.id);
    expect((await b.get('/v1/me/passport')).status).toBe(400);

    // There is no endpoint that awards an arbitrary stamp.
    expect((await a.post('/v1/me/passport/stamps', { orderId: crypto.randomUUID() }, { idempotencyKey: true })).status).toBe(404);
  });

  it('pages the stamp collection newest first with a stable cursor', async () => {
    const { w, program, customer } = await setup();
    const orders = [];
    for (let i = 0; i < 3; i++) orders.push(await createOrder(t, w, { customerUserId: customer.id }));
    await t.drainOutbox();
    const c = await t.client().actAs(customer.id);
    const p1 = await c.get(`/v1/me/passport?programId=${program.id}&limit=2`);
    expect(p1.body.data.stamps).toHaveLength(2);
    expect(p1.body.data.activeStampCount).toBe(3);
    const p2 = await c.get(`/v1/me/passport?programId=${program.id}&limit=2&cursor=${p1.body.data.nextCursor}`);
    expect(p2.body.data.stamps).toHaveLength(1);
    expect(p2.body.data.nextCursor).toBeNull();
    const seen = [...p1.body.data.stamps, ...p2.body.data.stamps].map((s: { orderId: string }) => s.orderId).sort();
    expect(seen).toEqual(orders.map((o) => o.orderId).sort());
    expect((await passports.listStamps(customer.id, program.id)).items).toHaveLength(3);
  });
});
