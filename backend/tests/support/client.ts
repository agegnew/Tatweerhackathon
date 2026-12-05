import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DevInboxOtpProvider, OtpProvider } from '../../src/core/integrations/otp/otp-provider';
import { SessionService } from '../../src/core/security/session.service';

export interface RequestOptions {
  body?: unknown;
  headers?: Record<string, string>;
  idempotencyKey?: string | true;
  ifMatch?: number | string;
  /** Skip automatic CSRF header (to test CSRF rejection). */
  noCsrf?: boolean;
}

let keyCounter = 0;
export function newIdempotencyKey(): string {
  keyCounter += 1;
  return `test-key-${process.pid}-${Date.now()}-${keyCounter}`;
}

let phoneCounter = 0;
export function uniquePhone(): string {
  phoneCounter += 1;
  const n = (Date.now() % 10_000_000) * 10 + (phoneCounter % 10);
  return `+97150${String(n).padStart(7, '0').slice(-7)}`;
}

/**
 * Browser-like API client for integration tests: keeps cookies, fetches and sends the CSRF token,
 * and can sign in through the real OTP flow (dev inbox) or by minting a session for a known user id.
 */
export class TestClient {
  readonly cookies = new Map<string, string>();
  csrfToken: string | null = null;
  userId: string | null = null;

  constructor(private readonly app: INestApplication) {}

  async csrf(): Promise<string> {
    const res = await this.raw('GET', '/v1/auth/csrf', { noCsrf: true });
    if (res.status !== 200) throw new Error(`csrf failed: ${res.status} ${JSON.stringify(res.body)}`);
    this.csrfToken = res.body.data.csrfToken;
    return this.csrfToken!;
  }

  get(path: string, opts: RequestOptions = {}) {
    return this.raw('GET', path, opts);
  }
  post(path: string, body?: unknown, opts: RequestOptions = {}) {
    return this.raw('POST', path, { ...opts, body });
  }
  patch(path: string, body?: unknown, opts: RequestOptions = {}) {
    return this.raw('PATCH', path, { ...opts, body });
  }
  put(path: string, body?: unknown, opts: RequestOptions = {}) {
    return this.raw('PUT', path, { ...opts, body });
  }
  delete(path: string, opts: RequestOptions = {}) {
    return this.raw('DELETE', path, opts);
  }

  async raw(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, opts: RequestOptions = {}) {
    const mutating = method !== 'GET';
    if (mutating && !opts.noCsrf && !this.csrfToken) await this.csrf();
    const agent = request(this.app.getHttpServer());
    let req = agent[method.toLowerCase() as 'get'](path);
    if (this.cookies.size) req = req.set('Cookie', [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '));
    if (mutating && !opts.noCsrf && this.csrfToken) req = req.set('X-CSRF-Token', this.csrfToken);
    if (opts.idempotencyKey) req = req.set('Idempotency-Key', opts.idempotencyKey === true ? newIdempotencyKey() : opts.idempotencyKey);
    if (opts.ifMatch !== undefined) req = req.set('If-Match', typeof opts.ifMatch === 'number' ? `"${opts.ifMatch}"` : opts.ifMatch);
    for (const [k, v] of Object.entries(opts.headers ?? {})) req = req.set(k, v);
    const res = opts.body !== undefined ? await req.send(opts.body as object) : await req;
    this.captureCookies(res.headers['set-cookie'] as unknown as string[] | string | undefined);
    return res;
  }

  /** Real OTP LOGIN through the dev inbox. Creates the account on first use. */
  async login(phone = uniquePhone(), opts: { termsVersion?: string; locale?: 'en' | 'ar' } = {}) {
    const challenge = await this.post('/v1/auth/otp/request', { identifier: phone, channel: 'PHONE', purpose: 'LOGIN' });
    if (challenge.status !== 202) throw new Error(`otp request failed: ${challenge.status} ${JSON.stringify(challenge.body)}`);
    const code = (this.app.get(OtpProvider) as DevInboxOtpProvider).latest(phone)!.code;
    const verify = await this.post('/v1/auth/otp/verify', {
      challengeId: challenge.body.data.challengeId,
      code,
      termsVersion: opts.termsVersion ?? '2026-12-01',
      locale: opts.locale ?? 'en',
    });
    if (verify.status !== 200) throw new Error(`otp verify failed: ${verify.status} ${JSON.stringify(verify.body)}`);
    this.userId = verify.body.data.id;
    await this.csrf();
    return { user: verify.body.data as { id: string; displayName: string }, phone };
  }

  /** Fast path: mint a user session directly for an existing user id (authenticated now = recent auth). */
  async actAs(userId: string): Promise<this> {
    const { token } = await this.app.get(SessionService).createUserSession(userId);
    this.cookies.set('liwa_session', token);
    this.userId = userId;
    await this.csrf();
    return this;
  }

  /** Become an anonymous guest (guest cookie + CSRF). */
  async asGuest(): Promise<this> {
    this.cookies.delete('liwa_session');
    this.userId = null;
    await this.csrf();
    return this;
  }

  private captureCookies(header: string[] | string | undefined) {
    if (!header) return;
    for (const c of Array.isArray(header) ? header : [header]) {
      const [pair, ...attrs] = c.split(';');
      const idx = pair.indexOf('=');
      const name = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1).trim();
      const expired = attrs.some((a) => /expires=thu, 01 jan 1970/i.test(a.trim())) || value === '';
      if (expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
}
