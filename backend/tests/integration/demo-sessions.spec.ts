import { AppConfig } from '../../src/core/config/app-config';
import { createTestApp, TestApp } from '../support/harness';

/** One-tap demo sign-in (local/demo only): issues the same session as OTP verify for a demo fixture account. */
describe('dev demo sessions', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
    for (const account of ['visitor', 'owner1', 'cashier', 'operator']) {
      const u = await t.db.one<{ id: string }>(
        `INSERT INTO users(display_name, locale, terms_version, terms_accepted_at) VALUES ($1,'en','2026-12-01', now()) RETURNING id`,
        [`Demo ${account}`],
      );
      await t.db.exec(`INSERT INTO user_identities(user_id, kind, normalized_identifier, verified_at) VALUES ($1,'EMAIL',$2, now())`, [
        u.id,
        `${account}@example.invalid`,
      ]);
    }
  });
  afterAll(async () => {
    await t.close();
  });

  const signIn = (account: unknown) => t.client().post('/v1/dev/demo-sessions', { account });

  it('issues a session for each account', async () => {
    for (const account of ['visitor', 'owner1', 'cashier', 'operator']) {
      const res = await signIn(account);
      expect(res.status).toBe(200);
      expect(res.body.data.displayName).toBe(`Demo ${account}`);
      expect(String(res.headers['set-cookie'] ?? '')).toMatch(/=/);
      expect(res.headers['cache-control']).toContain('no-store');
    }
  });

  it('issues a session twice in a row', async () => {
    expect((await signIn('visitor')).status).toBe(200);
    expect((await signIn('visitor')).status).toBe(200);
  });

  it('the session works for /v1/me', async () => {
    const c = t.client();
    const res = await c.post('/v1/dev/demo-sessions', { account: 'owner1' });
    expect(res.status).toBe(200);
    const me = await c.get('/v1/me');
    expect(me.status).toBe(200);
    expect(me.body.data.id).toBe(res.body.data.id);
  });

  it('400 for an unknown account', async () => {
    expect((await signIn('root')).status).toBe(400);
    expect((await signIn(undefined)).status).toBe(400);
  });

  it('404 for a fixture account that is not seeded', async () => {
    expect((await signIn('owner4')).status).toBe(404);
  });

  it('404 when demo features are off', async () => {
    const config = t.app.get(AppConfig);
    const demo = jest.spyOn(config, 'demoEnabled', 'get').mockReturnValue(false);
    expect((await signIn('visitor')).status).toBe(404);
    demo.mockRestore();
    const prod = jest.spyOn(config, 'isProductionLike', 'get').mockReturnValue(true);
    expect((await signIn('visitor')).status).toBe(404);
    prod.mockRestore();
  });
});
