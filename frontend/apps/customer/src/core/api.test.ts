import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, errorMessage, newIdempotencyKey, resetCsrf } from './api';

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetCsrf();
});

describe('ApiError', () => {
  it('stays compatible with the three-argument form', () => {
    const e = new ApiError(404, 'NOT_FOUND', 'Not found');
    expect([e.status, e.code, e.message, e.details, e.isNetwork, e.requestId]).toEqual([404, 'NOT_FOUND', 'Not found', [], false, undefined]);
    expect(e).toBeInstanceOf(Error);
    expect(errorMessage(e)).toBe('Not found');
  });
});

describe('api transport', () => {
  it('keeps requestId, details and Retry-After from an error answer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json(429, { error: { code: 'RATE_LIMITED', message: 'Slow down', requestId: 'req-1234abcd', details: [{ retryAfterSeconds: 40 }] } }, { 'retry-after': '12' }),
      ),
    );
    const err = await api.get('/me').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const e = err as ApiError;
    expect([e.status, e.code, e.requestId, e.retryAfterSeconds]).toEqual([429, 'RATE_LIMITED', 'req-1234abcd', 12]);
    expect(e.details).toEqual([{ retryAfterSeconds: 40 }]);
  });

  it('sends CSRF on PATCH and retries once on a CSRF failure', async () => {
    const calls: Array<{ url: string; method: string; csrf?: string }> = [];
    let csrfCount = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        const headers = (init.headers ?? {}) as Record<string, string>;
        calls.push({ url, method: init.method ?? 'GET', csrf: headers['x-csrf-token'] });
        if (url === '/v1/auth/csrf') return json(200, { data: { csrfToken: `t${++csrfCount}` } });
        if (headers['x-csrf-token'] === 't1') return json(403, { error: { code: 'CSRF_INVALID', message: 'bad' } });
        return json(200, { data: { locale: 'ar' } });
      }),
    );
    const res = await api.patch<{ data: { locale: string } }>('/me', { locale: 'ar' });
    expect(res.data.locale).toBe('ar');
    expect(calls.map((c) => `${c.method} ${c.url} ${c.csrf ?? ''}`.trim())).toEqual([
      'GET /v1/auth/csrf',
      'PATCH /v1/me t1',
      'GET /v1/auth/csrf',
      'PATCH /v1/me t2',
    ]);
  });

  it('rethrows the network TypeError and supports DELETE with an empty answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    const err = await api.get('/regions').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TypeError);
    expect(errorMessage(err)).toMatch(/could not be reached/);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => (url === '/v1/auth/csrf' ? json(200, { data: { csrfToken: 't' } }) : new Response(null, { status: 204 }))),
    );
    await expect(api.del('/me/follows/x')).resolves.toBeUndefined();
  });

  it('makes idempotency keys', () => {
    expect(newIdempotencyKey()).toMatch(/^web-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
