import { AppConfig } from '../../src/core/config/app-config';
import { createTestApp, TestApp } from '../support/harness';

/**
 * Worker job runner under load. Each run holds its advisory-lock transaction (one pooled connection) while the job
 * works on another connection. When the worker started every job timer at once, more due jobs than pool connections
 * took every connection for their locks and then waited forever for a second one: the whole worker, outbox dispatch
 * included, froze at boot (found on the live demo: stamps never awarded, ten sessions "idle in transaction").
 */
describe('JobRegistry: concurrent job runs never exhaust the connection pool', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  it('runs more simultaneously-due jobs than there are pool connections, all to completion', async () => {
    const poolMax = t.app.get(AppConfig).env.DATABASE_POOL_MAX;
    const names = Array.from({ length: poolMax + 4 }, (_, i) => `test.pool-pressure-${i}`);
    const ran: string[] = [];
    for (const name of names) {
      t.jobs.register({
        name,
        intervalMs: 60_000,
        run: async () => {
          await t.db.query('SELECT pg_sleep(0.02)');
          ran.push(name);
        },
      });
    }

    let timer: NodeJS.Timeout | undefined;
    const stalled = new Promise<'stalled'>((resolve) => {
      timer = setTimeout(() => resolve('stalled'), 15_000);
    });
    const outcome = await Promise.race([Promise.all(names.map((n) => t.jobs.runNow(n))), stalled]);
    clearTimeout(timer);

    expect(outcome).toEqual(names.map(() => true));
    expect(ran.sort()).toEqual([...names].sort());
    // The pool is still usable afterwards (nothing left holding a connection).
    await expect(t.db.query('SELECT 1 AS ok')).resolves.toEqual([{ ok: 1 }]);
  }, 30_000);
});
