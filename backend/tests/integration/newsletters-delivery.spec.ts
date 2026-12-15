import { DevRecordingNotificationProvider } from '../../src/core/integrations/notifications/notification-provider';
import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { CAMPAIGN_JOB, NotificationDeliveryService } from '../../src/features/notifications/delivery.service';
import { TestClient } from '../support/client';
import { contractProblems } from '../support/contract';
import { createMerchantWorld, createUser } from '../support/factories/identity';
import { addEmailIdentity, devProvider, grantConsentDirect } from '../support/factories/notifications';
import { createTestApp, TestApp } from '../support/harness';

/**
 * B11: a newsletter reports its delivery outcomes (aggregate counts only) once sending started — delivered, failed
 * after bounded retries, and suppressed (consent withdrawn, cancelled, no destination). Never recipient identities.
 */
describe('B11 newsletter delivery outcomes', () => {
  let t: TestApp;
  let provider: DevRecordingNotificationProvider;
  beforeAll(async () => {
    t = await createTestApp();
    provider = devProvider(t);
  });
  afterAll(() => t.close());
  beforeEach(() => {
    provider.reset();
    t.app.get(RateLimiter).reset();
  });

  const newsletter = (over: Record<string, unknown> = {}) => ({
    channel: 'EMAIL',
    subject: 'New harvest this weekend (synthetic)',
    body: 'Come taste the new harvest at our stall (synthetic demo content).',
    audience: 'CONSENTED_ALL',
    ...over,
  });

  async function world(recipients = 3) {
    const w = await createMerchantWorld(t.db);
    const owner = await t.client().actAs(w.owner.id);
    const users = [];
    for (let i = 0; i < recipients; i++) {
      const u = await createUser(t.db);
      await addEmailIdentity(t.db, u.id);
      await grantConsentDirect(t.db, { userId: u.id, businessId: w.businessId, channel: 'EMAIL' });
      users.push(u);
    }
    return { w, owner, users };
  }

  const base = (businessId: string) => `/v1/businesses/${businessId}`;
  async function listed(owner: TestClient, businessId: string, id: string) {
    const res = await owner.get(`${base(businessId)}/management/newsletters`);
    expect(res.status).toBe(200);
    return { item: res.body.data.find((n: { id: string }) => n.id === id), text: JSON.stringify(res.body) };
  }

  it('counts sent, failed and suppressed deliveries once sending started; drafts and scheduled newsletters have none', async () => {
    const { w, owner, users } = await world(3);
    const created = await owner.post(`${base(w.businessId)}/newsletters`, newsletter(), { idempotencyKey: true });
    expect(created.status).toBe(201);
    expect(created.body.data.delivery).toBeUndefined();
    expect(contractProblems('Newsletter', created.body.data)).toEqual([]);
    const id = created.body.data.id as string;
    const sent = await owner.post(`${base(w.businessId)}/newsletters/${id}/send`, undefined, { idempotencyKey: true });
    expect(sent.status).toBe(202);
    expect(sent.body.data).toMatchObject({ status: 'SCHEDULED', eligibleRecipientCount: 3 });
    expect(sent.body.data.delivery).toBeUndefined();

    await t.jobs.runNow(CAMPAIGN_JOB); // materializes one QUEUED delivery per recipient
    const { item } = await listed(owner, w.businessId, id);
    expect(item).toMatchObject({ status: 'SENDING', eligibleRecipientCount: 3, delivery: { sent: 0, failed: 0, suppressed: 0 } });
    expect(contractProblems('Newsletter', item)).toEqual([]);

    const rows = await t.db.query<{ id: string; user_id: string }>(`SELECT id, user_id FROM notifications WHERE campaign_id = $1`, [id]);
    const rowOf = (userId: string) => rows.find((r) => r.user_id === userId)!.id;
    const service = t.app.get(NotificationDeliveryService);
    expect(await service.deliverOne(rowOf(users[0].id))).toBe('SENT');
    provider.failNext(1, { retryable: false });
    expect(await service.deliverOne(rowOf(users[1].id))).toBe('FAILED');
    // Consent withdrawn before dispatch: the send-time recheck suppresses it.
    await t.db.exec(`UPDATE communication_consents SET granted = false WHERE user_id = $1 AND business_id = $2`, [users[2].id, w.businessId]);
    expect(await service.deliverOne(rowOf(users[2].id))).toBe('SUPPRESSED');

    await t.jobs.runNow(CAMPAIGN_JOB);
    const after = await listed(owner, w.businessId, id);
    // A failed delivery never turns into a claimed send: SENT means the run finished, delivery says what happened.
    expect(after.item).toMatchObject({ status: 'SENT', eligibleRecipientCount: 2, delivery: { sent: 1, failed: 1, suppressed: 1 } });
    expect(contractProblems('Newsletter', after.item)).toEqual([]);
    for (const u of users) expect(after.text).not.toContain(u.id);
    expect(after.text).not.toContain('@example.test');
  });

  it('a newsletter cancelled after materialization reports its unsent deliveries as suppressed', async () => {
    const { w, owner } = await world(2);
    const created = await owner.post(`${base(w.businessId)}/newsletters`, newsletter(), { idempotencyKey: true });
    const id = created.body.data.id as string;
    expect((await owner.post(`${base(w.businessId)}/newsletters/${id}/send`, undefined, { idempotencyKey: true })).status).toBe(202);
    await t.jobs.runNow(CAMPAIGN_JOB);
    const cancelled = await owner.post(`${base(w.businessId)}/newsletters/${id}/cancel`, undefined, { idempotencyKey: true });
    expect(cancelled.status).toBe(201);
    expect(cancelled.body.data).toMatchObject({ status: 'CANCELLED', delivery: { sent: 0, failed: 0, suppressed: 2 } });
    expect(contractProblems('Newsletter', cancelled.body.data)).toEqual([]);
    expect(provider.calls).toBe(0);

    // Cancelling before sending keeps the unsent shape.
    const draft = await owner.post(`${base(w.businessId)}/newsletters`, newsletter({ subject: 'Second note (synthetic)' }), { idempotencyKey: true });
    const scheduled = await owner.post(`${base(w.businessId)}/newsletters/${draft.body.data.id}/send`, undefined, { idempotencyKey: true });
    expect(scheduled.body.data.delivery).toBeUndefined();
  });
});
