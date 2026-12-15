import { createTestApp, TestApp } from '../support/harness';
import { addMember, createUser } from '../support/factories/identity';
import {
  createOrder,
  createSaleWorld,
  publishModerationDecision,
  refundOrder,
  SaleWorld,
} from '../support/factories/orders-fixtures';

describe('BE-019 transaction-linked reviews and seller replies', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  const PUBLIC_KEYS = ['assurance', 'authorDisplayName', 'body', 'businessId', 'createdAt', 'id', 'purchaseRefunded', 'rating', 'status'];

  async function purchase(w?: SaleWorld, opts: Parameters<typeof createOrder>[2] = {}) {
    const world = w ?? (await createSaleWorld(t));
    const customer = await createUser(t.db, { displayName: 'Mariam (synthetic)' });
    const order = await createOrder(t, world, { customerUserId: customer.id, ...opts });
    const client = await t.client().actAs(customer.id);
    return { w: world, customer, order, client };
  }

  it('lets the order owner review a completed order exactly once', async () => {
    const { w, customer, order, client } = await purchase();
    const key = `review-${crypto.randomUUID()}`;
    const res = await client.post(`/v1/orders/${order.orderId}/reviews`, { rating: 4, body: 'Fresh khalas dates, friendly stall.' }, { idempotencyKey: key });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({
      id: expect.any(String),
      orderId: order.orderId,
      businessId: w.businessId,
      authorDisplayName: 'Mariam (synthetic)',
      rating: 4,
      body: 'Fresh khalas dates, friendly stall.',
      createdAt: expect.any(String),
      assurance: 'MERCHANT_CONFIRMED',
      purchaseRefunded: false,
      status: 'PUBLISHED',
    });
    const reviewId = res.body.data.id;

    const replay = await client.post(`/v1/orders/${order.orderId}/reviews`, { rating: 4, body: 'Fresh khalas dates, friendly stall.' }, { idempotencyKey: key });
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.data.id).toBe(reviewId);

    const dup = await client.post(`/v1/orders/${order.orderId}/reviews`, { rating: 1, body: 'second try' }, { idempotencyKey: true });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('REVIEW_ALREADY_EXISTS');

    const events = await t.db.query(`SELECT * FROM outbox_events WHERE event_type = 'review.created' AND aggregate_id = $1`, [reviewId]);
    expect(events).toHaveLength(1);
    expect(events[0].payload).toEqual({ reviewId, orderId: order.orderId, businessId: w.businessId, regionId: w.regionId });
    expect((await t.db.one(`SELECT count(*)::int AS n FROM review_revisions WHERE review_id = $1`, [reviewId])).n).toBe(1);
    expect((await t.db.one(`SELECT user_id FROM reviews WHERE id = $1`, [reviewId])).user_id).toBe(customer.id);

    // Concurrent submissions with different keys: one review, the rest conflict.
    const second = await createOrder(t, w, { customerUserId: customer.id });
    const raced = await Promise.all(
      [1, 2, 3, 4].map((i) => client.post(`/v1/orders/${second.orderId}/reviews`, { rating: i, body: `attempt ${i}` }, { idempotencyKey: true })),
    );
    expect(raced.filter((r) => r.status === 201)).toHaveLength(1);
    expect(raced.filter((r) => r.status === 409)).toHaveLength(3);
    expect((await t.db.one(`SELECT count(*)::int AS n FROM reviews WHERE order_id = $1`, [second.orderId])).n).toBe(1);
  });

  it('lets the author read their own review in any status, linked from the order; nobody else can', async () => {
    const { w, order, client } = await purchase();
    const before = await client.get(`/v1/orders/${order.orderId}`);
    expect(before.body.data).toMatchObject({ canReview: true });
    expect(before.body.data.reviewId).toBeUndefined();
    const reviewId = (await client.post(`/v1/orders/${order.orderId}/reviews`, { rating: 5, body: 'Lovely saffron dates' }, { idempotencyKey: true })).body.data.id;

    const linked = await client.get(`/v1/orders/${order.orderId}`);
    expect(linked.body.data.reviewId).toBe(reviewId);
    expect(linked.body.data.canReview).toBeUndefined();
    expect((await client.get('/v1/me/orders')).body.data.find((o: { id: string }) => o.id === order.orderId).reviewId).toBe(reviewId);

    const own = await client.get(`/v1/reviews/${reviewId}`);
    expect(own.status).toBe(200);
    expect(own.headers['cache-control']).toContain('no-store');
    expect(own.body.data).toMatchObject({ id: reviewId, orderId: order.orderId, businessId: w.businessId, rating: 5, body: 'Lovely saffron dates', status: 'PUBLISHED' });

    // Still readable by its author after moderation hides it from the public.
    await t.db.exec(`UPDATE reviews SET status = 'HIDDEN', moderation_reason = 'Under review (synthetic)' WHERE id = $1`, [reviewId]);
    expect((await client.get(`/v1/reviews/${reviewId}`)).body.data.status).toBe('HIDDEN');

    const stranger = await t.client().actAs((await createUser(t.db)).id);
    expect((await stranger.get(`/v1/reviews/${reviewId}`)).status).toBe(404);
    expect((await stranger.get(`/v1/reviews/${crypto.randomUUID()}`)).status).toBe(404);
    expect((await (await t.client().actAs(w.owner.id)).get(`/v1/reviews/${reviewId}`)).status).toBe(404);
    expect((await t.client().get(`/v1/reviews/${reviewId}`)).status).toBe(401);
    expect((await client.get('/v1/reviews/not-a-uuid')).status).toBe(400);
  });

  it('hides other users orders, rejects incomplete orders, guests, self-reviews and unsafe input', async () => {
    const { w, order, customer } = await purchase();
    const stranger = await t.client().actAs((await createUser(t.db)).id);
    const forged = await stranger.post(`/v1/orders/${order.orderId}/reviews`, { rating: 1, body: 'fake' }, { idempotencyKey: true });
    expect(forged.status).toBe(404);
    expect(forged.body.error.code).toBe('NOT_FOUND');
    expect((await stranger.post(`/v1/orders/${crypto.randomUUID()}/reviews`, { rating: 1, body: 'x' }, { idempotencyKey: true })).status).toBe(404);
    expect((await stranger.post(`/v1/orders/not-a-uuid/reviews`, { rating: 1, body: 'x' }, { idempotencyKey: true })).status).toBe(400);

    const owner = await t.client().actAs(customer.id);
    const shipped = await createOrder(t, w, { customerUserId: customer.id, channel: 'ONLINE', status: 'SHIPPED' });
    const notDone = await owner.post(`/v1/orders/${shipped.orderId}/reviews`, { rating: 5, body: 'early' }, { idempotencyKey: true });
    expect(notDone.status).toBe(422);
    expect(notDone.body.error.code).toBe('INELIGIBLE');

    const guestOrder = await createOrder(t, w, { guest: true });
    expect((await owner.post(`/v1/orders/${guestOrder.orderId}/reviews`, { rating: 5, body: 'x' }, { idempotencyKey: true })).status).toBe(404);
    const guest = await t.client().asGuest();
    expect((await guest.post(`/v1/orders/${order.orderId}/reviews`, { rating: 5, body: 'x' }, { idempotencyKey: true })).status).toBe(401);

    const selfOrder = await createOrder(t, w, { customerUserId: w.owner.id });
    const merchant = await t.client().actAs(w.owner.id);
    const self = await merchant.post(`/v1/orders/${selfOrder.orderId}/reviews`, { rating: 5, body: 'Best shop!' }, { idempotencyKey: true });
    expect(self.status).toBe(422);
    expect(self.body.error.code).toBe('INELIGIBLE');

    for (const bad of [{ rating: 6, body: 'x' }, { rating: 0, body: 'x' }, { rating: 4.5, body: 'x' }, { rating: 4 }, { rating: 4, body: 'x', userId: customer.id }, { rating: 4, body: 'a\u0000b' }, { rating: 4, body: 'x'.repeat(3001) }]) {
      const r = await owner.post(`/v1/orders/${order.orderId}/reviews`, bad, { idempotencyKey: true });
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect((await t.db.one(`SELECT count(*)::int AS n FROM reviews WHERE business_id = $1`, [w.businessId])).n).toBe(0);
  });

  it('keeps every version when the author edits; nobody else can edit', async () => {
    const { w, order, client } = await purchase();
    const created = await client.post(`/v1/orders/${order.orderId}/reviews`, { rating: 5, body: 'Lovely' }, { idempotencyKey: true });
    const reviewId = created.body.data.id;

    const edited = await client.patch(`/v1/reviews/${reviewId}`, { rating: 2, body: 'Dates were dry on the second day.' });
    expect(edited.status).toBe(200);
    expect(edited.body.data).toMatchObject({ id: reviewId, orderId: order.orderId, rating: 2, body: 'Dates were dry on the second day.', status: 'PUBLISHED' });
    const same = await client.patch(`/v1/reviews/${reviewId}`, { rating: 2, body: 'Dates were dry on the second day.' });
    expect(same.status).toBe(200);
    const revisions = await t.db.query(`SELECT rating, body FROM review_revisions WHERE review_id = $1 ORDER BY created_at`, [reviewId]);
    expect(revisions).toEqual([
      { rating: 5, body: 'Lovely' },
      { rating: 2, body: 'Dates were dry on the second day.' },
    ]);
    expect((await t.db.one(`SELECT edited_at FROM reviews WHERE id = $1`, [reviewId])).edited_at).toBeInstanceOf(Date);

    const stranger = await t.client().actAs((await createUser(t.db)).id);
    expect((await stranger.patch(`/v1/reviews/${reviewId}`, { rating: 5, body: 'hijack' })).status).toBe(404);
    const merchant = await t.client().actAs(w.owner.id);
    expect((await merchant.patch(`/v1/reviews/${reviewId}`, { rating: 5, body: 'Actually perfect' })).status).toBe(404);
    expect((await t.db.one(`SELECT rating, body FROM reviews WHERE id = $1`, [reviewId]))).toEqual({ rating: 2, body: 'Dates were dry on the second day.' });
  });

  it('lets an authorized merchant reply once (repeat edits it) but never delete or hide the review', async () => {
    const { w, order, client } = await purchase();
    const reviewId = (await client.post(`/v1/orders/${order.orderId}/reviews`, { rating: 1, body: 'Rude service' }, { idempotencyKey: true })).body.data.id;
    const owner = await t.client().actAs(w.owner.id);

    const reply = await owner.post(`/v1/businesses/${w.businessId}/reviews/${reviewId}/reply`, { body: 'Sorry, please visit again.' }, { idempotencyKey: true });
    expect(reply.status).toBe(201);
    expect(Object.keys(reply.body.data).sort()).toEqual([...PUBLIC_KEYS, 'reply'].sort());
    expect(reply.body.data).toMatchObject({ id: reviewId, reply: 'Sorry, please visit again.', body: 'Rude service', status: 'PUBLISHED' });

    const edit = await owner.post(`/v1/businesses/${w.businessId}/reviews/${reviewId}/reply`, { body: 'We are sorry; we have retrained staff.' }, { idempotencyKey: true });
    expect(edit.status).toBe(201);
    expect(edit.body.data.reply).toBe('We are sorry; we have retrained staff.');
    expect((await t.db.one(`SELECT count(*)::int AS n FROM review_replies WHERE review_id = $1`, [reviewId])).n).toBe(1);
    const audit = await t.db.query(`SELECT * FROM audit_events WHERE action = 'review.reply.edited' AND business_id = $1`, [w.businessId]);
    expect(audit).toHaveLength(1);
    expect(audit[0].detail).toMatchObject({ reviewId, previousBody: 'Sorry, please visit again.' });

    // Permission and scope: manager without the grant 403, with it 201; non-members and other businesses 404.
    const manager = await createUser(t.db);
    await addMember(t.db, { businessId: w.businessId, userId: manager.id, role: 'MANAGER', allBranches: true });
    const m = await t.client().actAs(manager.id);
    expect((await m.post(`/v1/businesses/${w.businessId}/reviews/${reviewId}/reply`, { body: 'x' }, { idempotencyKey: true })).status).toBe(403);
    const granted = await createUser(t.db);
    await addMember(t.db, { businessId: w.businessId, userId: granted.id, role: 'MANAGER', allBranches: true, permissions: ['reviews.reply'] });
    const g = await t.client().actAs(granted.id);
    expect((await g.post(`/v1/businesses/${w.businessId}/reviews/${reviewId}/reply`, { body: 'Manager reply' }, { idempotencyKey: true })).status).toBe(201);
    expect((await client.post(`/v1/businesses/${w.businessId}/reviews/${reviewId}/reply`, { body: 'x' }, { idempotencyKey: true })).status).toBe(404);
    const otherWorld = await createSaleWorld(t);
    const other = await t.client().actAs(otherWorld.owner.id);
    expect((await other.post(`/v1/businesses/${otherWorld.businessId}/reviews/${reviewId}/reply`, { body: 'x' }, { idempotencyKey: true })).status).toBe(404);
    expect((await owner.post(`/v1/businesses/${w.businessId}/reviews/${reviewId}/reply`, { body: '   ' }, { idempotencyKey: true })).status).toBe(400);

    // No delete/hide capability for merchants.
    expect((await owner.delete(`/v1/reviews/${reviewId}`)).status).toBe(404);
    expect((await owner.delete(`/v1/businesses/${w.businessId}/reviews/${reviewId}`)).status).toBe(404);
    expect((await owner.patch(`/v1/reviews/${reviewId}`, { rating: 5, body: 'Great' })).status).toBe(404);
    expect((await owner.patch(`/v1/businesses/${w.businessId}/reviews/${reviewId}`, { status: 'HIDDEN' })).status).toBe(404);
    const row = await t.db.one(`SELECT status, rating, body FROM reviews WHERE id = $1`, [reviewId]);
    expect(row).toEqual({ status: 'PUBLISHED', rating: 1, body: 'Rude service' });
    const list = await t.client().get(`/v1/businesses/${w.businessId}/reviews`);
    expect(list.body.data.map((r: { id: string }) => r.id)).toContain(reviewId);
  });

  it('retains a review after a refund and labels the purchase accurately', async () => {
    const { w, order, client } = await purchase(undefined, { assurance: 'PROVIDER_VERIFIED' });
    const reviewId = (await client.post(`/v1/orders/${order.orderId}/reviews`, { rating: 1, body: 'Box arrived crushed.' }, { idempotencyKey: true })).body.data.id;
    await refundOrder(t, order.orderId, { lines: [{ orderLineId: order.lineIds[0], amountMinor: 9000, quantity: 2 }] });
    await t.drainOutbox();

    const list = await t.client().get(`/v1/businesses/${w.businessId}/reviews`);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ id: reviewId, body: 'Box arrived crushed.', purchaseRefunded: true, assurance: 'PROVIDER_VERIFIED', status: 'PUBLISHED' });
    expect((await t.db.one(`SELECT status FROM reviews WHERE id = $1`, [reviewId])).status).toBe('PUBLISHED');
    const mine = await client.patch(`/v1/reviews/${reviewId}`, { rating: 2, body: 'Box arrived crushed; refund was quick.' });
    expect(mine.body.data).toMatchObject({ purchaseRefunded: true, rating: 2 });

    // A partially refunded completed purchase can still be reviewed, with the label.
    const p = await purchase(w, { lines: [{ unitPriceMinor: 4500 }, { unitPriceMinor: 3000 }] });
    await refundOrder(t, p.order.orderId, { lines: [{ orderLineId: p.order.lineIds[1], amountMinor: 3000 }] });
    const late = await p.client.post(`/v1/orders/${p.order.orderId}/reviews`, { rating: 3, body: 'One jar was missing.' }, { idempotencyKey: true });
    expect(late.status).toBe(201);
    expect(late.body.data.purchaseRefunded).toBe(true);
  });

  it('serves a public projection without private data and returns content as plain text', async () => {
    const { w, order, client, customer } = await purchase();
    const body = '<script>alert("x")</script> <b>bold</b> & "quotes" — تمر ممتاز\nline two';
    const reviewId = (await client.post(`/v1/orders/${order.orderId}/reviews`, { rating: 5, body }, { idempotencyKey: true })).body.data.id;
    for (let i = 0; i < 2; i++) {
      const more = await purchase(w);
      await more.client.post(`/v1/orders/${more.order.orderId}/reviews`, { rating: 3, body: `Review ${i}` }, { idempotencyKey: true });
    }

    const anon = t.client();
    const page1 = await anon.get(`/v1/businesses/${w.businessId}/reviews?limit=2`);
    expect(page1.status).toBe(200);
    expect(page1.headers['content-type']).toMatch(/application\/json/);
    expect(page1.headers['cache-control']).toBe('public, max-age=60');
    expect(page1.body.data).toHaveLength(2);
    const page2 = await anon.get(`/v1/businesses/${w.businessId}/reviews?limit=2&cursor=${page1.body.page.nextCursor}`);
    expect(page2.body.data).toHaveLength(1);
    expect(page2.body.page.nextCursor).toBeNull();
    const all = [...page1.body.data, ...page2.body.data];
    const mine = all.find((r: { id: string }) => r.id === reviewId);
    expect(mine.body).toBe(body);
    for (const r of all) expect(Object.keys(r).sort()).toEqual(PUBLIC_KEYS);
    const raw = JSON.stringify(page1.body) + JSON.stringify(page2.body);
    expect(raw).not.toContain(order.orderId);
    expect(raw).not.toContain(customer.id);
    expect(raw).not.toContain(customer.phone);

    expect((await anon.get(`/v1/businesses/${crypto.randomUUID()}/reviews`)).status).toBe(404);
    await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [w.businessId]);
    expect((await anon.get(`/v1/businesses/${w.businessId}/reviews`)).status).toBe(404);
    await t.db.exec(`UPDATE businesses SET status = 'VERIFIED' WHERE id = $1`, [w.businessId]);
  });

  it('hides a review only on an explicit moderation decision, in order, and restores it', async () => {
    const { w, order, client } = await purchase();
    const reviewId = (await client.post(`/v1/orders/${order.orderId}/reviews`, { rating: 2, body: 'Overpriced' }, { idempotencyKey: true })).body.data.id;
    const visible = async () => (await t.client().get(`/v1/businesses/${w.businessId}/reviews`)).body.data.map((r: { id: string }) => r.id);

    await publishModerationDecision(t, { resourceType: 'REVIEW', resourceId: reviewId, decision: 'DISMISS', regionId: w.regionId });
    const otherRegion = await createSaleWorld(t);
    await publishModerationDecision(t, { resourceType: 'REVIEW', resourceId: reviewId, decision: 'HIDE', regionId: otherRegion.regionId });
    await publishModerationDecision(t, { resourceType: 'PRODUCT', resourceId: reviewId, decision: 'HIDE', regionId: w.regionId });
    await t.drainOutbox();
    expect(await visible()).toEqual([reviewId]);

    await publishModerationDecision(t, { resourceType: 'REVIEW', resourceId: reviewId, decision: 'HIDE', regionId: w.regionId, reason: 'Contains personal data' });
    await t.drainOutbox();
    expect(await visible()).toEqual([]);
    expect(await t.db.one(`SELECT status, moderation_reason FROM reviews WHERE id = $1`, [reviewId])).toEqual({ status: 'HIDDEN', moderation_reason: 'Contains personal data' });
    const own = await client.patch(`/v1/reviews/${reviewId}`, { rating: 2, body: 'Overpriced (edited)' });
    expect(own.body.data.status).toBe('HIDDEN');

    // Reordering: an older HIDE delivered after a newer RESTORE must not win.
    const olderHide = await publishModerationDecision(t, { resourceType: 'REVIEW', resourceId: reviewId, decision: 'HIDE', regionId: w.regionId });
    await t.db.exec(`UPDATE outbox_events SET available_at = now() + interval '1 hour' WHERE id = $1`, [olderHide]);
    await new Promise((r) => setTimeout(r, 20));
    await publishModerationDecision(t, { resourceType: 'REVIEW', resourceId: reviewId, decision: 'RESTORE', regionId: w.regionId });
    await t.drainOutbox();
    expect(await visible()).toEqual([reviewId]);
    await t.db.exec(`UPDATE outbox_events SET available_at = now() WHERE id = $1`, [olderHide]);
    await t.drainOutbox();
    expect(await visible()).toEqual([reviewId]);
    expect((await t.db.one(`SELECT status FROM outbox_events WHERE id = $1`, [olderHide])).status).toBe('PUBLISHED');
  });
});
