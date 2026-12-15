import { AppConfig } from '../../src/core/config/app-config';
import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { createTestApp, TestApp } from '../support/harness';
import { uniquePhone } from '../support/client';

describe('BE-003 OTP authentication and sessions', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  it('issues a guest CSRF context and rejects mutations without the token', async () => {
    const c = t.client();
    const csrf = await c.get('/v1/auth/csrf');
    expect(csrf.status).toBe(200);
    expect(csrf.body.data.csrfToken).toEqual(expect.any(String));
    expect(c.cookies.has('liwa_guest')).toBe(true);
    const res = await c.post('/v1/auth/otp/request', { identifier: uniquePhone(), channel: 'PHONE', purpose: 'LOGIN' }, { noCsrf: true });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
    expect(res.body.error.requestId).toEqual(expect.any(String));
  });

  it('logs in with a one-time code, creates the account once and exposes /me', async () => {
    const c = t.client();
    const phone = uniquePhone();
    const { user } = await c.login(phone);
    const me = await c.get('/v1/me');
    expect(me.status).toBe(200);
    expect(me.body.data).toMatchObject({ id: user.id, locale: 'en', verifiedChannels: ['PHONE'] });
    expect(me.body.data.stepUpExpiresAt).toEqual(expect.any(String));

    const again = t.client();
    await new Promise((r) => setTimeout(r, 10));
    await t.db.exec(`UPDATE otp_challenges SET created_at = now() - interval '1 minute'`);
    const second = await again.login(phone);
    expect(second.user.id).toBe(user.id);
    const count = await t.db.one(`SELECT count(*)::int AS n FROM users`);
    expect(count.n).toBe(1);
  });

  it('rejects unknown fields, wrong codes, replay and enforces attempt limits', async () => {
    const c = t.client();
    const phone = uniquePhone();
    const bad = await c.post('/v1/auth/otp/request', { identifier: phone, channel: 'PHONE', purpose: 'LOGIN', role: 'OWNER' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');

    const ch = await c.post('/v1/auth/otp/request', { identifier: phone, channel: 'PHONE', purpose: 'LOGIN' });
    expect(ch.status).toBe(202);
    const challengeId = ch.body.data.challengeId;
    const code = t.otp.latest(phone)!.code;
    const wrong = code === '000000' ? '111111' : '000000';
    const w = await c.post('/v1/auth/otp/verify', { challengeId, code: wrong, termsVersion: 'v1' });
    expect(w.status).toBe(400);
    expect(w.body.error.code).toBe('OTP_INVALID');
    const ok = await c.post('/v1/auth/otp/verify', { challengeId, code, termsVersion: 'v1' });
    expect(ok.status).toBe(200);
    const replay = await t.client().post('/v1/auth/otp/verify', { challengeId, code, termsVersion: 'v1' });
    expect(replay.status).toBe(410);
    expect(replay.body.error.code).toBe('OTP_EXPIRED');

    const phone2 = uniquePhone();
    const c2 = t.client();
    const ch2 = await c2.post('/v1/auth/otp/request', { identifier: phone2, channel: 'PHONE', purpose: 'LOGIN' });
    const code2 = t.otp.latest(phone2)!.code;
    const wrong2 = code2 === '000000' ? '111111' : '000000';
    let last;
    for (let i = 0; i < 5; i++) last = await c2.post('/v1/auth/otp/verify', { challengeId: ch2.body.data.challengeId, code: wrong2, termsVersion: 'v1' });
    expect(last!.body.error.code).toBe('OTP_ATTEMPTS_EXCEEDED');
    const late = await c2.post('/v1/auth/otp/verify', { challengeId: ch2.body.data.challengeId, code: code2, termsVersion: 'v1' });
    expect(late.status).toBe(410);
  });

  it('requires terms for a new account without consuming the challenge', async () => {
    const c = t.client();
    const phone = uniquePhone();
    const ch = await c.post('/v1/auth/otp/request', { identifier: phone, channel: 'PHONE', purpose: 'LOGIN' });
    const code = t.otp.latest(phone)!.code;
    const noTerms = await c.post('/v1/auth/otp/verify', { challengeId: ch.body.data.challengeId, code });
    expect(noTerms.status).toBe(422);
    expect(noTerms.body.error.code).toBe('TERMS_REQUIRED');
    const withTerms = await c.post('/v1/auth/otp/verify', { challengeId: ch.body.data.challengeId, code, termsVersion: 'v1' });
    expect(withTerms.status).toBe(200);
  });

  it('enforces the resend cooldown', async () => {
    const c = t.client();
    const phone = uniquePhone();
    expect((await c.post('/v1/auth/otp/request', { identifier: phone, channel: 'PHONE', purpose: 'LOGIN' })).status).toBe(202);
    const again = await c.post('/v1/auth/otp/request', { identifier: phone, channel: 'PHONE', purpose: 'LOGIN' });
    expect(again.status).toBe(429);
    expect(Number(again.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('takes the per-IP abuse limits from configuration (raised for a venue on one shared network)', async () => {
    const env = t.app.get(AppConfig).env;
    const limiter = t.app.get(RateLimiter);
    const saved = { guest: env.RATE_LIMIT_GUEST_SESSION_PER_IP, otp: env.RATE_LIMIT_OTP_REQUEST_PER_IP };
    try {
      limiter.reset();
      env.RATE_LIMIT_GUEST_SESSION_PER_IP = 2;
      expect((await t.client().get('/v1/auth/csrf')).status).toBe(200);
      expect((await t.client().get('/v1/auth/csrf')).status).toBe(200);
      const third = await t.client().get('/v1/auth/csrf');
      expect(third.status).toBe(429);
      expect(third.body.error.code).toBe('RATE_LIMITED');

      limiter.reset();
      env.RATE_LIMIT_GUEST_SESSION_PER_IP = saved.guest;
      env.RATE_LIMIT_OTP_REQUEST_PER_IP = 1;
      const c = t.client();
      expect((await c.post('/v1/auth/otp/request', { identifier: uniquePhone(), channel: 'PHONE', purpose: 'LOGIN' })).status).toBe(202);
      expect((await c.post('/v1/auth/otp/request', { identifier: uniquePhone(), channel: 'PHONE', purpose: 'LOGIN' })).status).toBe(429);
    } finally {
      env.RATE_LIMIT_GUEST_SESSION_PER_IP = saved.guest;
      env.RATE_LIMIT_OTP_REQUEST_PER_IP = saved.otp;
      limiter.reset();
    }
  });

  it('binds STEP_UP to the initiating session and its own identity', async () => {
    const a = t.client();
    const { phone } = await a.login();
    const other = uniquePhone();
    const notLinked = await a.post('/v1/auth/otp/request', { identifier: other, channel: 'PHONE', purpose: 'STEP_UP' });
    expect(notLinked.status).toBe(422);
    await t.db.exec(`UPDATE otp_challenges SET created_at = now() - interval '1 minute'`);
    const ch = await a.post('/v1/auth/otp/request', { identifier: phone, channel: 'PHONE', purpose: 'STEP_UP' });
    expect(ch.status).toBe(202);
    const code = t.otp.latest(phone)!.code;
    // A different session cannot consume someone else's step-up challenge.
    const b = t.client();
    await b.login();
    const hijack = await b.post('/v1/auth/otp/verify', { challengeId: ch.body.data.challengeId, code });
    expect(hijack.status).toBe(400);
    const own = await a.post('/v1/auth/otp/verify', { challengeId: ch.body.data.challengeId, code });
    expect(own.status).toBe(200);
    expect(own.body.data.id).toBe(a.userId);
  });

  it('logout revokes the session server-side', async () => {
    const c = t.client();
    await c.login();
    const token = c.cookies.get('liwa_session')!;
    expect((await c.post('/v1/auth/logout')).status).toBe(200);
    expect(c.cookies.has('liwa_session')).toBe(false);
    c.cookies.set('liwa_session', token);
    const me = await c.get('/v1/me');
    expect(me.status).toBe(401);
  });

  it('never returns session credentials in JSON bodies', async () => {
    const c = t.client();
    await c.login();
    const me = await c.get('/v1/me');
    expect(JSON.stringify(me.body)).not.toContain(c.cookies.get('liwa_session')!);
    expect(me.headers['cache-control']).toBe('no-store');
  });

  it('binds CSRF to the authorizing session: a planted guest cookie cannot mint a token for a user request', async () => {
    const attacker = await t.client().asGuest();
    const victim = t.client();
    await victim.login(uniquePhone());
    const ownToken = victim.csrfToken;
    victim.cookies.set('liwa_guest', attacker.cookies.get('liwa_guest')!);
    victim.csrfToken = attacker.csrfToken;
    const forged = await victim.patch('/v1/me', { displayName: 'Forged' });
    expect(forged.status).toBe(403);
    expect(forged.body.error.code).toBe('CSRF_INVALID');
    victim.csrfToken = ownToken;
    const ok = await victim.patch('/v1/me', { displayName: 'Own token' });
    expect(ok.status).toBe(200);
  });
});
