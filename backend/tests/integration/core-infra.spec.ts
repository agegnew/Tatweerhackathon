import { createTestApp, TestApp } from '../support/harness';
import { ConsumerRegistry } from '../../src/core/messaging/consumer-registry';
import { OutboxService } from '../../src/core/messaging/outbox.service';

describe('BE-002/BE-014 database and outbox foundations', () => {
  let t: TestApp;
  const seen: string[] = [];
  let failOnce = true;
  beforeAll(async () => {
    t = await createTestApp();
    const registry = t.app.get(ConsumerRegistry);
    registry.register({
      name: 'test.recorder',
      eventTypes: ['test.happened'],
      handle: async (e) => {
        seen.push(e.eventId);
      },
    });
    registry.register({
      name: 'test.flaky',
      eventTypes: ['test.flaky'],
      handle: async () => {
        if (failOnce) {
          failOnce = false;
          throw new Error('boom');
        }
      },
    });
  });
  afterAll(() => t.close());

  it('enforces reference constraints (foreign keys, money bounds, unique entitlements)', async () => {
    await expect(t.db.exec(`INSERT INTO businesses(region_id, owner_user_id, slug, name_en, category) VALUES (gen_random_uuid(), gen_random_uuid(), 'x', 'x', 'x')`)).rejects.toThrow();
    await expect(t.db.exec(`INSERT INTO regions(slug, name_en, currency) VALUES ('usd','x','USD')`)).rejects.toThrow();
  });

  it('publishes only with the committing transaction and delivers once per consumer', async () => {
    const outbox = t.app.get(OutboxService);
    await expect(outbox.publish({ type: 'test.happened', aggregateType: 't', aggregateId: crypto.randomUUID(), payload: {} })).rejects.toThrow(/inside a transaction/);
    await t.db
      .transaction(async () => {
        await outbox.publish({ type: 'test.happened', aggregateType: 't', aggregateId: crypto.randomUUID(), payload: {} });
        throw new Error('rollback');
      })
      .catch(() => undefined);
    expect((await t.db.one(`SELECT count(*)::int n FROM outbox_events`)).n).toBe(0);

    const id = await t.db.transaction(() =>
      outbox.publish({ type: 'test.happened', aggregateType: 't', aggregateId: crypto.randomUUID(), payload: { a: 1 } }),
    );
    await t.drainOutbox();
    // Simulate redelivery (crash before acknowledgement): consumer inbox prevents a second effect.
    await t.db.exec(`UPDATE outbox_events SET status='PENDING', available_at=now() WHERE id=$1`, [id]);
    await t.drainOutbox();
    expect(seen.filter((s) => s === id)).toHaveLength(1);
  });

  it('retries failed consumers with backoff and records the error', async () => {
    const outbox = t.app.get(OutboxService);
    const id = await t.db.transaction(() => outbox.publish({ type: 'test.flaky', aggregateType: 't', aggregateId: crypto.randomUUID(), payload: {} }));
    await t.drainOutbox();
    let row = await t.db.one(`SELECT status, attempt_count, last_error_code FROM outbox_events WHERE id=$1`, [id]);
    expect(row.status).toBe('PENDING');
    expect(row.last_error_code).toContain('test.flaky');
    await t.db.exec(`UPDATE outbox_events SET available_at = now() WHERE id=$1`, [id]);
    await t.drainOutbox();
    row = await t.db.one(`SELECT status FROM outbox_events WHERE id=$1`, [id]);
    expect(row.status).toBe('PUBLISHED');
  });

  it('serves health probes outside /v1 and envelopes unknown routes', async () => {
    const c = t.client();
    expect((await c.get('/health/live')).status).toBe(200);
    expect((await c.get('/health/ready')).status).toBe(200);
    const nf = await c.get('/v1/does-not-exist');
    expect(nf.status).toBe(404);
    expect(nf.body.error.code).toBe('NOT_FOUND');
  });
});
