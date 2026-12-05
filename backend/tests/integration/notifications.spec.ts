import { createTestApp, TestApp } from '../support/harness';
import { TestClient } from '../support/client';
import { addMember, addRegionMember, createBusiness, createMerchantWorld, createUser } from '../support/factories/identity';
import {
  addEmailIdentity,
  createCompletedOrder,
  devProvider,
  followDirect,
  grantConsentDirect,
  publishEvent,
} from '../support/factories/notifications';
import { AppConfig, parseEnv } from '../../src/core/config/app-config';
import {
  DevRecordingNotificationProvider,
  DisabledNotificationProvider,
} from '../../src/core/integrations/notifications/notification-provider';
import { notificationProviderFor } from '../../src/core/integrations/notifications/notification-provider.module';
import { CAMPAIGN_JOB, DELIVERY_JOB, MAX_DELIVERY_ATTEMPTS, NotificationDeliveryService } from '../../src/features/notifications/delivery.service';

describe('BE-027 transactional and consented notifications', () => {
  let t: TestApp;
  let provider: DevRecordingNotificationProvider;
  beforeAll(async () => {
    t = await createTestApp();
    provider = devProvider(t);
  });
  afterAll(() => t.close());
  beforeEach(() => provider.reset());

  const runCampaigns = () => t.jobs.runNow(CAMPAIGN_JOB);
  const runDeliveries = () => t.jobs.runNow(DELIVERY_JOB);
  const deliveries = (campaignId: string) =>
    t.db.query(`SELECT user_id, status, last_error_code, attempt_count, channel FROM notifications WHERE campaign_id = $1 ORDER BY user_id`, [
      campaignId,
    ]);
  const newsletter = (over: Record<string, unknown> = {}) => ({
    channel: 'EMAIL',
    subject: 'Fresh Khalas harvest this weekend',
    body: 'Come taste the new harvest at our stall (synthetic demo content).',
    audience: 'CONSENTED_ALL',
    ...over,
  });

  /** Merchant world with an owner client and recipients with chosen consent/follow states. */
  async function audienceWorld(channel: 'EMAIL' | 'IN_APP' = 'EMAIL') {
    const w = await createMerchantWorld(t.db);
    const other = await createMerchantWorld(t.db, { regionId: w.regionId });
    const owner = await t.client().actAs(w.owner.id);
    const consentedFollower = await createUser(t.db);
    const consentedOnly = await createUser(t.db);
    const followerOnly = await createUser(t.db);
    const otherMerchantOnly = await createUser(t.db);
    const regionalOnly = await createUser(t.db);
    for (const u of [consentedFollower, consentedOnly, followerOnly, otherMerchantOnly, regionalOnly]) await addEmailIdentity(t.db, u.id);
    await grantConsentDirect(t.db, { userId: consentedFollower.id, businessId: w.businessId, channel });
    await grantConsentDirect(t.db, { userId: consentedOnly.id, businessId: w.businessId, channel });
    await grantConsentDirect(t.db, { userId: otherMerchantOnly.id, businessId: other.businessId, channel });
    await grantConsentDirect(t.db, { userId: regionalOnly.id, regionId: w.regionId, channel });
    await followDirect(t.db, consentedFollower.id, w.businessId);
    await followDirect(t.db, followerOnly.id, w.businessId);
    return { w, other, owner, consentedFollower, consentedOnly, followerOnly, otherMerchantOnly, regionalOnly };
  }

  async function createAndSend(owner: TestClient, businessId: string, body = newsletter()) {
    const created = await owner.post(`/v1/businesses/${businessId}/newsletters`, body, { idempotencyKey: true });
    expect(created.status).toBe(201);
    const sent = await owner.post(`/v1/businesses/${businessId}/newsletters/${created.body.data.id}/send`, undefined, { idempotencyKey: true });
    expect(sent.status).toBe(202);
    return created.body.data.id as string;
  }

  describe('transactional notices from domain events', () => {
    it('creates one operational in-app notice per event/recipient/type without consent; guests get none', async () => {
      const w = await createMerchantWorld(t.db);
      const c = t.client();
      const { user } = await c.login();
      const orderId = crypto.randomUUID();
      const order = { orderId, checkoutId: crypto.randomUUID(), businessId: w.businessId, branchId: w.branchId, regionId: w.regionId };
      const grant = { rewardGrantId: crypto.randomUUID(), rewardDefinitionId: crypto.randomUUID(), userId: user.id, businessId: w.businessId };
      await publishEvent(t, 'order.confirmed', 'order', orderId, { ...order, customerUserId: user.id, channel: 'IN_STORE', totalMinor: 20000 });
      await publishEvent(t, 'order.completed', 'order', orderId, {
        ...order,
        customerUserId: user.id,
        channel: 'IN_STORE',
        assurance: 'MERCHANT_CONFIRMED',
        eligibleMerchandiseMinor: 20000,
        totalMinor: 20000,
        completedAt: new Date().toISOString(),
      });
      const refundId = crypto.randomUUID();
      await publishEvent(t, 'refund.succeeded', 'refund', refundId, {
        refundId,
        orderId,
        businessId: w.businessId,
        regionId: w.regionId,
        customerUserId: user.id,
        amountMinor: 5000,
        remainingEligibleMerchandiseMinor: 15000,
        fullyRefunded: false,
      });
      const stampId = crypto.randomUUID();
      await publishEvent(t, 'passport.stamp.awarded', 'stamp', stampId, {
        stampId,
        passportId: crypto.randomUUID(),
        userId: user.id,
        programId: crypto.randomUUID(),
        kind: 'PURCHASE',
        businessId: w.businessId,
        orderId,
        regionId: w.regionId,
      });
      for (const type of ['reward.granted', 'reward.redeemed', 'reward.revoked']) await publishEvent(t, type, 'reward_grant', grant.rewardGrantId, grant);
      // Unclaimed guest purchase: no recipient, nothing created.
      const guestOrder = crypto.randomUUID();
      await publishEvent(t, 'order.confirmed', 'order', guestOrder, { ...order, orderId: guestOrder, customerUserId: null, channel: 'IN_STORE', totalMinor: 100 });
      await t.drainOutbox();

      const res = await c.get('/v1/me/notifications');
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.data).toHaveLength(7);
      expect(res.body.data.every((n: { kind: string; read: boolean }) => n.kind === 'TRANSACTIONAL' && n.read === false)).toBe(true);
      const titles = res.body.data.map((n: { title: string }) => n.title).sort();
      expect(titles).toEqual(
        ['New passport stamp', 'Order completed', 'Order confirmed', 'Refund completed', 'Reward redeemed', 'Reward unlocked', 'Reward withdrawn'].sort(),
      );
      const confirmed = res.body.data.find((n: { title: string }) => n.title === 'Order confirmed');
      expect(confirmed).toMatchObject({ body: expect.stringContaining('AED 200.00'), actionPath: `/orders/${orderId}` });
      expect(confirmed.body).toContain('Synthetic Dates Stall');
      expect((await t.db.one(`SELECT count(*)::int AS n FROM communication_consents WHERE user_id = $1`, [user.id])).n).toBe(0);
      const guestRows = await t.db.query(`SELECT id FROM notifications WHERE deduplication_key LIKE $1`, [`tx:order.confirmed:${guestOrder}:%`]);
      expect(guestRows).toHaveLength(0);
    });

    it('duplicate event delivery (redelivery and duplicate publication) creates exactly one notice', async () => {
      const w = await createMerchantWorld(t.db);
      const c = t.client();
      const { user } = await c.login();
      const orderId = crypto.randomUUID();
      const payload = {
        orderId,
        checkoutId: crypto.randomUUID(),
        businessId: w.businessId,
        branchId: w.branchId,
        regionId: w.regionId,
        customerUserId: user.id,
        channel: 'ONLINE',
        totalMinor: 9900,
      };
      const first = await publishEvent(t, 'order.confirmed', 'order', orderId, payload);
      await publishEvent(t, 'order.confirmed', 'order', orderId, payload); // producer published the same fact twice
      await t.drainOutbox();
      // Crash before acknowledgement: the dispatcher sees the same event again.
      await t.db.exec(`UPDATE outbox_events SET status = 'PENDING', available_at = now() WHERE id = $1`, [first]);
      await t.db.exec(`DELETE FROM consumer_inbox WHERE event_id = $1`, [first]);
      await t.drainOutbox();
      // Concurrent duplicate deliveries.
      const again = await publishEvent(t, 'order.confirmed', 'order', orderId, payload);
      await Promise.all([t.outbox.drainOnce(), t.outbox.drainOnce()]);
      const rows = await t.db.query(`SELECT id FROM notifications WHERE user_id = $1 AND template_key = 'order.confirmed'`, [user.id]);
      expect(rows).toHaveLength(1);
      const status = await t.db.one(`SELECT status FROM outbox_events WHERE id = $1`, [again]);
      expect(status.status).toBe('PUBLISHED');
    });
  });

  describe('private inbox', () => {
    it('only the owner lists or marks notices read; pagination is stable', async () => {
      const w = await createMerchantWorld(t.db);
      const owner = t.client();
      const { user } = await owner.login();
      const intruder = t.client();
      await intruder.login();
      for (let i = 0; i < 3; i++) {
        const stampId = crypto.randomUUID();
        await publishEvent(t, 'passport.stamp.awarded', 'stamp', stampId, {
          stampId,
          passportId: crypto.randomUUID(),
          userId: user.id,
          programId: crypto.randomUUID(),
          kind: 'PURCHASE',
          businessId: w.businessId,
          regionId: w.regionId,
        });
      }
      await t.drainOutbox();
      const p1 = await owner.get('/v1/me/notifications?limit=2');
      expect(p1.body.data).toHaveLength(2);
      const p2 = await owner.get(`/v1/me/notifications?limit=2&cursor=${encodeURIComponent(p1.body.page.nextCursor)}`);
      expect(p2.body.data).toHaveLength(1);
      expect(p2.body.page.nextCursor).toBeNull();
      const target = p1.body.data[0].id;

      expect((await intruder.get('/v1/me/notifications')).body.data).toEqual([]);
      const stolen = await intruder.post(`/v1/me/notifications/${target}/read`);
      expect(stolen.status).toBe(404);
      expect((await t.client().get('/v1/me/notifications')).status).toBe(401);

      const read = await owner.post(`/v1/me/notifications/${target}/read`);
      expect(read.status).toBe(200);
      expect(read.body.data).toMatchObject({ id: target, read: true, kind: 'TRANSACTIONAL' });
      expect((await owner.post(`/v1/me/notifications/${target}/read`)).status).toBe(200);
      expect((await owner.post(`/v1/me/notifications/${crypto.randomUUID()}/read`)).status).toBe(404);
      const after = await owner.get('/v1/me/notifications');
      expect(after.body.data.filter((n: { read: boolean }) => n.read)).toHaveLength(1);
    });
  });

  describe('merchant newsletters', () => {
    it('counts only consented recipients, sends one delivery per recipient with sender, purpose and unsubscribe', async () => {
      const a = await audienceWorld('EMAIL');
      const all = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters`, newsletter(), { idempotencyKey: true });
      expect(all.status).toBe(201);
      expect(all.body.data).toEqual({
        id: expect.any(String),
        channel: 'EMAIL',
        subject: 'Fresh Khalas harvest this weekend',
        body: expect.any(String),
        audience: 'CONSENTED_ALL',
        status: 'DRAFT',
        eligibleRecipientCount: 2, // follow alone, other merchant's and regional consent do not count
      });
      const followers = await a.owner.post(
        `/v1/businesses/${a.w.businessId}/newsletters`,
        newsletter({ audience: 'CONSENTED_FOLLOWERS' }),
        { idempotencyKey: true },
      );
      expect(followers.body.data.eligibleRecipientCount).toBe(1);
      const previous = await a.owner.post(
        `/v1/businesses/${a.w.businessId}/newsletters`,
        newsletter({ audience: 'CONSENTED_PREVIOUS_CUSTOMERS' }),
        { idempotencyKey: true },
      );
      expect(previous.body.data.eligibleRecipientCount).toBe(0);
      await createCompletedOrder(t.db, { regionId: a.w.regionId, businessId: a.w.businessId, branchId: a.w.branchId, customerUserId: a.consentedOnly.id });
      await createCompletedOrder(t.db, { regionId: a.w.regionId, businessId: a.w.businessId, branchId: a.w.branchId, customerUserId: a.followerOnly.id });
      const listed = await a.owner.get(`/v1/businesses/${a.w.businessId}/management/newsletters`);
      expect(listed.status).toBe(200);
      const prevListed = listed.body.data.find((n: { id: string }) => n.id === previous.body.data.id);
      expect(prevListed.eligibleRecipientCount).toBe(1); // purchase without consent is not an audience member

      const id = all.body.data.id;
      const sendKey = 'send-key-0001';
      const sent = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters/${id}/send`, undefined, { idempotencyKey: sendKey });
      expect(sent.status).toBe(202);
      expect(sent.body.data).toMatchObject({ id, status: 'SCHEDULED', eligibleRecipientCount: 2, sendAt: expect.any(String) });
      const replay = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters/${id}/send`, undefined, { idempotencyKey: sendKey });
      expect(replay.status).toBe(202);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      const again = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters/${id}/send`, undefined, { idempotencyKey: true });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('INVALID_STATE');

      await runCampaigns();
      await runCampaigns(); // re-materialization cannot duplicate deliveries
      let rows = await deliveries(id);
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.status === 'QUEUED')).toBe(true);
      expect(new Set(rows.map((r) => r.user_id))).toEqual(new Set([a.consentedFollower.id, a.consentedOnly.id]));

      await runDeliveries();
      await runDeliveries();
      rows = await deliveries(id);
      expect(rows.every((r) => r.status === 'SENT' && r.attempt_count === 1)).toBe(true);
      const recorded = provider.deliveries();
      expect(recorded).toHaveLength(2);
      for (const m of recorded) {
        expect(m).toMatchObject({
          kind: 'MARKETING',
          channel: 'EMAIL',
          sender: { type: 'BUSINESS', id: a.w.businessId, name: 'Synthetic Dates Stall (demo)' },
          purpose: 'MERCHANT_MARKETING',
          subject: 'Fresh Khalas harvest this weekend',
          destinationMasked: expect.stringMatching(/^v\*\*\*@example\.test$/),
        });
        expect(m.unsubscribeUrl).toMatch(/^http:\/\/localhost:3000\/unsubscribe\/u1\./);
        expect(m.body).toContain('Sent by Synthetic Dates Stall (demo)');
        expect(m.body).toContain(`Unsubscribe: ${m.unsubscribeUrl}`);
      }

      await runCampaigns();
      const final = await a.owner.get(`/v1/businesses/${a.w.businessId}/management/newsletters`);
      expect(final.body.data.find((n: { id: string }) => n.id === id)).toMatchObject({ status: 'SENT', eligibleRecipientCount: 2 });
      // Management responses expose aggregate counts only — never recipient identities or contacts.
      const text = JSON.stringify(final.body);
      for (const u of [a.consentedFollower, a.consentedOnly]) expect(text).not.toContain(u.id);
      expect(text).not.toContain('@example.test');

      // The emailed unsubscribe link withdraws exactly that consent.
      const mine = recorded.find((m) => m.recipientRef === a.consentedOnly.id)!;
      const token = mine.unsubscribeUrl!.split('/unsubscribe/')[1];
      expect((await t.client().post(`/v1/unsubscribe/${token}`, undefined, { noCsrf: true })).status).toBe(200);
      const consent = await t.db.one(`SELECT granted FROM communication_consents WHERE user_id = $1 AND business_id = $2`, [
        a.consentedOnly.id,
        a.w.businessId,
      ]);
      expect(consent.granted).toBe(false);
      const followerStill = await t.db.one(`SELECT granted FROM communication_consents WHERE user_id = $1 AND business_id = $2`, [
        a.consentedFollower.id,
        a.w.businessId,
      ]);
      expect(followerStill.granted).toBe(true);
    });

    it('T-036: withdrawal while a newsletter is queued suppresses it (immediately and at send time)', async () => {
      const a = await audienceWorld('EMAIL');
      const viaApi = await t.client().actAs(a.consentedOnly.id);
      const id = await createAndSend(a.owner, a.w.businessId);
      await runCampaigns();
      expect((await deliveries(id)).map((r) => r.status)).toEqual(['QUEUED', 'QUEUED']);

      // 1) Customer withdraws through their settings: the queued delivery is suppressed in the same transaction.
      const withdrawn = await viaApi.put('/v1/me/consents', {
        businessId: a.w.businessId,
        channel: 'EMAIL',
        purpose: 'MERCHANT_MARKETING',
        granted: false,
        policyVersion: 'mkt-test-v1',
        source: 'SETTINGS_PAGE',
      });
      expect(withdrawn.status).toBe(200);
      let rows = await deliveries(id);
      expect(rows.find((r) => r.user_id === a.consentedOnly.id)).toMatchObject({ status: 'SUPPRESSED', last_error_code: 'CONSENT_WITHDRAWN' });

      // 2) A withdrawal that bypassed the queue clean-up (race) is still caught by the send-time recheck.
      await t.db.exec(`UPDATE communication_consents SET granted = false WHERE user_id = $1 AND business_id = $2`, [
        a.consentedFollower.id,
        a.w.businessId,
      ]);
      await runDeliveries();
      rows = await deliveries(id);
      expect(rows.find((r) => r.user_id === a.consentedFollower.id)).toMatchObject({ status: 'SUPPRESSED', last_error_code: 'CONSENT_WITHDRAWN' });
      expect(provider.calls).toBe(0);
      await runCampaigns();
      const list = await a.owner.get(`/v1/businesses/${a.w.businessId}/management/newsletters`);
      expect(list.body.data.find((n: { id: string }) => n.id === id)).toMatchObject({ status: 'SENT', eligibleRecipientCount: 0 });
    });

    it('IN_APP newsletters reach the inbox as MARKETING; cancel stops unsent deliveries', async () => {
      const a = await audienceWorld('IN_APP');
      const cancelledId = await createAndSend(a.owner, a.w.businessId, newsletter({ channel: 'IN_APP' }));
      await runCampaigns();
      const cancel = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters/${cancelledId}/cancel`, undefined, { idempotencyKey: true });
      expect(cancel.status).toBe(201);
      expect(cancel.body.data).toMatchObject({ id: cancelledId, status: 'CANCELLED', eligibleRecipientCount: 0 });
      expect((await deliveries(cancelledId)).every((r) => r.status === 'SUPPRESSED' && r.last_error_code === 'CAMPAIGN_CANCELLED')).toBe(true);
      const again = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters/${cancelledId}/cancel`, undefined, { idempotencyKey: true });
      expect(again.status).toBe(201);
      expect(again.body.data.status).toBe('CANCELLED');
      await runDeliveries();
      const recipient = await t.client().actAs(a.consentedFollower.id);
      expect((await recipient.get('/v1/me/notifications')).body.data).toEqual([]);

      // A cancelled draft never materializes.
      const draft = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters`, newsletter({ channel: 'IN_APP' }), { idempotencyKey: true });
      await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters/${draft.body.data.id}/cancel`, undefined, { idempotencyKey: true });
      expect((await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters/${draft.body.data.id}/send`, undefined, { idempotencyKey: true })).status).toBe(409);

      const id = await createAndSend(a.owner, a.w.businessId, newsletter({ channel: 'IN_APP', subject: 'Market night' }));
      await runCampaigns();
      await runDeliveries();
      await runCampaigns();
      const inbox = await recipient.get('/v1/me/notifications');
      expect(inbox.body.data).toEqual([
        expect.objectContaining({ kind: 'MARKETING', title: 'Synthetic Dates Stall (demo): Market night', read: false, actionPath: `/businesses/${a.w.businessId}` }),
      ]);
      expect(provider.calls).toBe(0); // in-app needs no external provider
      const late = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters/${id}/cancel`, undefined, { idempotencyKey: true });
      expect(late.status).toBe(409);
      // A non-consented follower never sees it.
      const follower = await t.client().actAs(a.followerOnly.id);
      expect((await follower.get('/v1/me/notifications')).body.data).toEqual([]);
    });

    it('scheduled sendAt in the future waits; an empty audience cannot be sent', async () => {
      const a = await audienceWorld('EMAIL');
      const future = new Date(Date.now() + 3600_000).toISOString();
      const created = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters`, newsletter({ sendAt: future }), { idempotencyKey: true });
      expect(created.body.data.sendAt).toBe(future);
      await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters/${created.body.data.id}/send`, undefined, { idempotencyKey: true });
      await runCampaigns();
      expect(await deliveries(created.body.data.id)).toHaveLength(0);

      const push = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters`, newsletter({ channel: 'PUSH' }), { idempotencyKey: true });
      expect(push.body.data.eligibleRecipientCount).toBe(0);
      const empty = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters/${push.body.data.id}/send`, undefined, { idempotencyKey: true });
      expect(empty.status).toBe(422);
      expect(empty.body.error.code).toBe('EMPTY_AUDIENCE');

      const invalid = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters`, newsletter({ recipients: ['x'] }), { idempotencyKey: true });
      expect(invalid.status).toBe(400);
      const noKey = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters`, newsletter());
      expect(noKey.status).toBe(400);
      expect(noKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    });

    it('concurrent sends with different keys schedule once', async () => {
      const a = await audienceWorld('EMAIL');
      const created = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters`, newsletter(), { idempotencyKey: true });
      const path = `/v1/businesses/${a.w.businessId}/newsletters/${created.body.data.id}/send`;
      const results = await Promise.all([a.owner.post(path, undefined, { idempotencyKey: true }), a.owner.post(path, undefined, { idempotencyKey: true })]);
      expect(results.map((r) => r.status).sort()).toEqual([202, 409]);
      const cancelled = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters/${created.body.data.id}/cancel`, undefined, {
        idempotencyKey: true,
      });
      expect(cancelled.body.data.status).toBe('CANCELLED');
    });
  });

  describe('provider failures', () => {
    it('retry within bounds without replaying any business transaction', async () => {
      const a = await audienceWorld('EMAIL');
      await t.db.exec(`UPDATE communication_consents SET granted = false WHERE user_id = $1 AND business_id = $2`, [a.consentedOnly.id, a.w.businessId]);
      const id = await createAndSend(a.owner, a.w.businessId);
      await runCampaigns();
      const before = await t.db.one(
        `SELECT (SELECT count(*)::int FROM outbox_events) AS events, (SELECT count(*)::int FROM notifications) AS notifications,
                (SELECT count(*)::int FROM audit_events) AS audits`,
      );

      provider.failNext(2);
      await runDeliveries();
      let [row] = await deliveries(id);
      expect(row).toMatchObject({ status: 'QUEUED', attempt_count: 1, last_error_code: 'PROVIDER_TIMEOUT' });
      await runDeliveries(); // backoff not elapsed: no new attempt
      expect(provider.calls).toBe(1);
      await t.db.exec(`UPDATE notifications SET next_attempt_at = now() WHERE campaign_id = $1`, [id]);
      await runDeliveries();
      [row] = await deliveries(id);
      expect(row).toMatchObject({ status: 'QUEUED', attempt_count: 2 });
      await t.db.exec(`UPDATE notifications SET next_attempt_at = now() WHERE campaign_id = $1`, [id]);
      await runDeliveries();
      [row] = await deliveries(id);
      expect(row).toMatchObject({ status: 'SENT', attempt_count: 3 });
      expect(provider.deliveries()).toHaveLength(1);
      expect(provider.calls).toBe(3);

      const after = await t.db.one(
        `SELECT (SELECT count(*)::int FROM outbox_events) AS events, (SELECT count(*)::int FROM notifications) AS notifications,
                (SELECT count(*)::int FROM audit_events) AS audits`,
      );
      expect(after).toEqual(before);
    });

    it('stops after MAX_DELIVERY_ATTEMPTS and fails permanently on a non-retryable error', async () => {
      const a = await audienceWorld('EMAIL');
      const id = await createAndSend(a.owner, a.w.businessId);
      await runCampaigns();
      provider.failNext(1, { retryable: false });
      provider.failNext(100);
      const service = t.app.get(NotificationDeliveryService);
      const rows = await t.db.query<{ id: string }>(`SELECT id FROM notifications WHERE campaign_id = $1 ORDER BY id`, [id]);
      expect(await service.deliverOne(rows[0].id)).toBe('FAILED');
      let outcome = '';
      for (let i = 0; i < MAX_DELIVERY_ATTEMPTS + 2; i++) {
        await t.db.exec(`UPDATE notifications SET next_attempt_at = now() WHERE id = $1 AND status = 'QUEUED'`, [rows[1].id]);
        outcome = await service.deliverOne(rows[1].id);
        if (outcome === 'FAILED') break;
      }
      expect(outcome).toBe('FAILED');
      const final = await t.db.query(`SELECT status, attempt_count, last_error_code FROM notifications WHERE campaign_id = $1 ORDER BY id`, [id]);
      expect(final[0]).toMatchObject({ status: 'FAILED', attempt_count: 1, last_error_code: 'PROVIDER_REJECTED' });
      expect(final[1]).toMatchObject({ status: 'FAILED', attempt_count: MAX_DELIVERY_ATTEMPTS, last_error_code: 'PROVIDER_TIMEOUT' });
      expect(await service.deliverOne(rows[1].id)).toBe('SKIPPED');
      await runCampaigns();
      const list = await a.owner.get(`/v1/businesses/${a.w.businessId}/management/newsletters`);
      expect(list.body.data.find((n: { id: string }) => n.id === id).status).toBe('SENT');
    });

    it('bounce feedback suppresses the channel; provider unsubscribe withdraws consent', async () => {
      const a = await audienceWorld('EMAIL');
      const id = await createAndSend(a.owner, a.w.businessId);
      await runCampaigns();
      await runDeliveries();
      const sent = provider.deliveries();
      const bounced = sent.find((m) => m.recipientRef === a.consentedFollower.id)!;
      const unsub = sent.find((m) => m.recipientRef === a.consentedOnly.id)!;
      const service = t.app.get(NotificationDeliveryService);
      const applied = await service.ingestFeedback(
        JSON.stringify({
          feedback: [
            { kind: 'BOUNCE', providerReference: bounced.providerReference },
            { kind: 'UNSUBSCRIBE', providerReference: unsub.providerReference },
            { kind: 'BOUNCE', providerReference: 'unknown-reference' },
          ],
        }),
      );
      expect(applied).toBe(2);
      expect(await t.db.one(`SELECT channel, reason, active FROM notification_suppressions WHERE user_id = $1`, [a.consentedFollower.id])).toEqual({
        channel: 'EMAIL',
        reason: 'BOUNCE',
        active: true,
      });
      const consent = await t.db.one(`SELECT id, granted FROM communication_consents WHERE user_id = $1 AND business_id = $2`, [
        a.consentedOnly.id,
        a.w.businessId,
      ]);
      expect(consent.granted).toBe(false);
      const ev = await t.db.one(`SELECT source FROM consent_events WHERE consent_id = $1 ORDER BY created_at DESC LIMIT 1`, [consent.id]);
      expect(ev.source).toBe('PROVIDER_UNSUBSCRIBE');
      // Neither recipient is in the next audience; the delivered history stays truthful.
      const next = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters`, newsletter(), { idempotencyKey: true });
      expect(next.body.data.eligibleRecipientCount).toBe(0);
      expect((await deliveries(id)).map((r) => r.status)).toEqual(['SENT', 'SENT']);
      await expect(service.ingestFeedback('{"feedback":[{"kind":"NOPE"}]}')).rejects.toThrow();
    });
  });

  describe('audience isolation and permissions', () => {
    it("a merchant cannot read or send to another business's audience; grants are required", async () => {
      const a = await audienceWorld('EMAIL');
      const theirs = await t.client().actAs(a.other.owner.id);
      const theirDraft = await theirs.post(`/v1/businesses/${a.other.businessId}/newsletters`, newsletter(), { idempotencyKey: true });
      expect(theirDraft.body.data.eligibleRecipientCount).toBe(1); // only their own consented customer

      expect((await a.owner.get(`/v1/businesses/${a.other.businessId}/management/newsletters`)).status).toBe(404);
      expect((await a.owner.post(`/v1/businesses/${a.other.businessId}/newsletters`, newsletter(), { idempotencyKey: true })).status).toBe(404);
      const crossSend = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters/${theirDraft.body.data.id}/send`, undefined, {
        idempotencyKey: true,
      });
      expect(crossSend.status).toBe(404);
      const crossCancel = await a.owner.post(`/v1/businesses/${a.w.businessId}/newsletters/${theirDraft.body.data.id}/cancel`, undefined, {
        idempotencyKey: true,
      });
      expect(crossCancel.status).toBe(404);

      const staffUser = await createUser(t.db);
      await addMember(t.db, { businessId: a.w.businessId, userId: staffUser.id, role: 'STAFF', allBranches: true });
      const staff = await t.client().actAs(staffUser.id);
      expect((await staff.get(`/v1/businesses/${a.w.businessId}/management/newsletters`)).status).toBe(403);
      const mgrUser = await createUser(t.db);
      await addMember(t.db, { businessId: a.w.businessId, userId: mgrUser.id, role: 'MANAGER', allBranches: true, permissions: ['marketing.manage'] });
      const mgr = await t.client().actAs(mgrUser.id);
      const draft = await mgr.post(`/v1/businesses/${a.w.businessId}/newsletters`, newsletter(), { idempotencyKey: true });
      expect(draft.status).toBe(201);
      const denied = await mgr.post(`/v1/businesses/${a.w.businessId}/newsletters/${draft.body.data.id}/send`, undefined, { idempotencyKey: true });
      expect(denied.status).toBe(403);

      const pendingOwner = await createUser(t.db);
      const pending = await createBusiness(t.db, { ownerId: pendingOwner.id, regionId: a.w.regionId, status: 'PENDING_REVIEW' });
      const pc = await t.client().actAs(pendingOwner.id);
      const blocked = await pc.post(`/v1/businesses/${pending.id}/newsletters`, newsletter(), { idempotencyKey: true });
      expect(blocked.status).toBe(422);
      expect(blocked.body.error.code).toBe('BUSINESS_NOT_OPERATIONAL');
      const customer = await t.client().actAs(a.consentedOnly.id);
      expect((await customer.post(`/v1/businesses/${a.w.businessId}/newsletters`, newsletter(), { idempotencyKey: true })).status).toBe(404);
    });

    it('regional newsletters use only regional consent and are scoped to assigned regions', async () => {
      const a = await audienceWorld('EMAIL');
      const elsewhere = await createMerchantWorld(t.db);
      const adminUser = await createUser(t.db);
      await addRegionMember(t.db, { regionId: a.w.regionId, userId: adminUser.id });
      const admin = await t.client().actAs(adminUser.id);
      const created = await admin.post(`/v1/admin/regions/${a.w.regionId}/newsletters`, newsletter(), { idempotencyKey: true });
      expect(created.status).toBe(201);
      expect(created.body.data.eligibleRecipientCount).toBe(1); // regional consent only; merchant consent does not imply it
      const followers = await admin.post(`/v1/admin/regions/${a.w.regionId}/newsletters`, newsletter({ audience: 'CONSENTED_FOLLOWERS' }), {
        idempotencyKey: true,
      });
      expect(followers.body.data.eligibleRecipientCount).toBe(0);
      expect((await admin.post(`/v1/admin/regions/${elsewhere.regionId}/newsletters`, newsletter(), { idempotencyKey: true })).status).toBe(404);
      expect((await admin.get(`/v1/admin/regions/${elsewhere.regionId}/newsletters`)).status).toBe(404);
      const noSend = await admin.post(`/v1/admin/regions/${a.w.regionId}/newsletters/${created.body.data.id}/send`, undefined, { idempotencyKey: true });
      expect(noSend.status).toBe(403); // region.marketing.send must be granted explicitly

      await t.db.exec(`UPDATE region_memberships SET permissions = '{region.marketing.send}' WHERE user_id = $1`, [adminUser.id]);
      const sent = await admin.post(`/v1/admin/regions/${a.w.regionId}/newsletters/${created.body.data.id}/send`, undefined, { idempotencyKey: true });
      expect(sent.status).toBe(202);
      await runCampaigns();
      await runDeliveries();
      const recorded = provider.deliveries();
      expect(recorded).toHaveLength(1);
      expect(recorded[0]).toMatchObject({ recipientRef: a.regionalOnly.id, purpose: 'REGION_MARKETING', sender: { type: 'REGION', id: a.w.regionId } });
      const listed = await admin.get(`/v1/admin/regions/${a.w.regionId}/newsletters?limit=1`);
      expect(listed.status).toBe(200);
      expect(listed.body.data).toHaveLength(1);
      expect(listed.body.page.nextCursor).toEqual(expect.any(String));
      const cancel = await admin.post(`/v1/admin/regions/${a.w.regionId}/newsletters/${followers.body.data.id}/cancel`, undefined, { idempotencyKey: true });
      expect(cancel.status).toBe(201);
      expect(cancel.body.data.status).toBe('CANCELLED');
    });
  });

  describe('demo/CI safety', () => {
    it('uses a recording adapter that never reaches real recipients; production-like config fails closed', async () => {
      expect(provider).toBeInstanceOf(DevRecordingNotificationProvider);
      expect(provider.deliversExternally).toBe(false);
      const env = parseEnv(process.env);
      expect(notificationProviderFor(new AppConfig({ ...env, APP_ENV: 'staging' }))).toBeInstanceOf(DisabledNotificationProvider);
      expect(notificationProviderFor(new AppConfig({ ...env, APP_ENV: 'production' }))).toBeInstanceOf(DisabledNotificationProvider);
      const disabled = new DisabledNotificationProvider();
      await expect(
        disabled.send(),
      ).rejects.toMatchObject({ retryable: false, code: 'PROVIDER_NOT_CONFIGURED' });
    });
  });
});
