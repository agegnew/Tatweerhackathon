import { describe, expect, it, vi } from 'vitest';
import { createApiClient, newIdempotencyKey } from './client';
import { ApiError } from './errors';

type Call = { url: string; init: RequestInit };

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': 'hdr-req', ...headers },
  });
}

function fakeFetch(responder: (call: Call, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), init: init ?? {} };
    calls.push(call);
    return responder(call, calls.length);
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

const header = (c: Call, name: string) => (c.init.headers as Record<string, string> | undefined)?.[name];

describe('api client transport', () => {
  it('GETs same-origin /v1 without CSRF and builds the query string', async () => {
    const f = fakeFetch(() => json(200, { data: [], page: { nextCursor: null } }));
    const api = createApiClient({ fetch: f.fetch });
    const res = await api.get('/businesses', { query: { regionId: 'r1', limit: 20, q: undefined, tag: ['a', 'b'] } });
    expect(res).toEqual({ data: [], page: { nextCursor: null } });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].url).toBe('/v1/businesses?regionId=r1&limit=20&tag=a&tag=b');
    expect(f.calls[0].init.credentials).toBe('same-origin');
    expect(header(f.calls[0], 'x-csrf-token')).toBeUndefined();
  });

  it('bootstraps CSRF once, sends Idempotency-Key and a quoted If-Match', async () => {
    const f = fakeFetch((c) => (c.url.endsWith('/auth/csrf') ? json(200, { data: { csrfToken: 'tok-1' } }) : json(201, { data: { ok: true } })));
    const api = createApiClient({ fetch: f.fetch });
    await api.post('/businesses/b/checkouts', { lines: [] }, { idempotencyKey: 'web-key-123', ifMatch: 7 });
    await api.patch('/me', { locale: 'ar' });
    expect(f.calls.map((c) => c.url)).toEqual(['/v1/auth/csrf', '/v1/businesses/b/checkouts', '/v1/me']);
    const post = f.calls[1];
    expect(post.init.method).toBe('POST');
    expect(header(post, 'x-csrf-token')).toBe('tok-1');
    expect(header(post, 'idempotency-key')).toBe('web-key-123');
    expect(header(post, 'if-match')).toBe('"7"');
    expect(header(post, 'content-type')).toBe('application/json');
    expect(post.init.body).toBe('{"lines":[]}');
    expect(header(f.calls[2], 'x-csrf-token')).toBe('tok-1');
  });

  it('refreshes the CSRF token and retries exactly once on CSRF_INVALID', async () => {
    let tokens = 0;
    let posts = 0;
    const f = fakeFetch((c) => {
      if (c.url.endsWith('/auth/csrf')) return json(200, { data: { csrfToken: `tok-${++tokens}` } });
      posts++;
      return header(c, 'x-csrf-token') === 'tok-2'
        ? json(201, { data: { id: 'x' } })
        : json(403, { error: { code: 'CSRF_INVALID', message: 'Missing or invalid CSRF token', requestId: 'r1' } });
    });
    const api = createApiClient({ fetch: f.fetch });
    await expect(api.post('/orders', {})).resolves.toEqual({ data: { id: 'x' } });
    expect(tokens).toBe(2);
    expect(posts).toBe(2);
  });

  it('does not retry a second CSRF failure', async () => {
    const f = fakeFetch((c) =>
      c.url.endsWith('/auth/csrf')
        ? json(200, { data: { csrfToken: 't' } })
        : json(403, { error: { code: 'CSRF_INVALID', message: 'bad', requestId: 'r' } }),
    );
    const api = createApiClient({ fetch: f.fetch });
    await expect(api.post('/orders', {})).rejects.toMatchObject({ status: 403, code: 'CSRF_INVALID' });
    expect(f.calls.filter((c) => !c.url.endsWith('/auth/csrf'))).toHaveLength(2);
  });

  it('keeps code, message, requestId, details and Retry-After on errors', async () => {
    const f = fakeFetch(() =>
      json(
        429,
        { error: { code: 'RATE_LIMITED', message: 'Too many requests; try again later', requestId: 'body-req', details: [{ retryAfterSeconds: 27 }] } },
        { 'retry-after': '28' },
      ),
    );
    const api = createApiClient({ fetch: f.fetch });
    const err = (await api.get('/me').catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(429);
    expect(err.code).toBe('RATE_LIMITED');
    expect(err.requestId).toBe('body-req');
    expect(err.details).toEqual([{ retryAfterSeconds: 27 }]);
    expect(err.retryAfterSeconds).toBe(28);
    expect(err.isNetwork).toBe(false);
  });

  it('defaults details to [] and takes requestId from the header; exposes currentVersion and field errors', async () => {
    const f = fakeFetch((_c, n) =>
      n === 1
        ? new Response('<html>bad gateway</html>', { status: 502, headers: { 'x-request-id': 'hdr-req' } })
        : json(412, { error: { code: 'VERSION_CONFLICT', message: 'stale', requestId: 'q', details: [{ currentVersion: 3 }] } }),
    );
    const api = createApiClient({ fetch: f.fetch });
    const e1 = (await api.get('/x').catch((e: unknown) => e)) as ApiError;
    expect(e1.code).toBe('HTTP_502');
    expect(e1.details).toEqual([]);
    expect(e1.requestId).toBe('hdr-req');
    const e2 = (await api.get('/y').catch((e: unknown) => e)) as ApiError;
    expect(e2.currentVersion).toBe(3);
    const v = new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed', {
      details: [{ field: 'lines.0.quantity', code: 'too_small', message: 'Too small' }],
    });
    expect(v.fieldErrors).toEqual({ 'lines.0.quantity': 'Too small' });
  });

  it('maps a fetch TypeError to NETWORK_ERROR and reports the network state', async () => {
    const onNetwork = vi.fn();
    let fail = true;
    const f = fakeFetch(() => {
      if (fail) throw new TypeError('Failed to fetch');
      return json(200, { data: 1 });
    });
    const api = createApiClient({ fetch: f.fetch, onNetwork });
    const err = (await api.get('/me').catch((e: unknown) => e)) as ApiError;
    expect(err.code).toBe('NETWORK_ERROR');
    expect(err.isNetwork).toBe(true);
    expect(onNetwork).toHaveBeenLastCalledWith(false);
    fail = false;
    await api.get('/me');
    expect(onNetwork).toHaveBeenLastCalledWith(true);
  });

  it('times out with TIMEOUT but rethrows a caller abort as-is', async () => {
    const hang = fakeFetch(
      (c) =>
        new Promise<Response>((_resolve, reject) => {
          c.init.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
        }),
    );
    const api = createApiClient({ fetch: hang.fetch });
    await expect(api.get('/slow', { timeoutMs: 20 })).rejects.toMatchObject({ code: 'TIMEOUT', status: 0 });

    const controller = new AbortController();
    const p = api.get('/slow', { signal: controller.signal, timeoutMs: 5_000 });
    controller.abort();
    const err = await p.catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(ApiError);
    expect((err as Error).name).toBe('AbortError');
  });

  it('a caller aborting during the shared CSRF fetch fails only that caller', async () => {
    let releaseCsrf: () => void = () => undefined;
    const f = fakeFetch((c) => {
      if (c.url.endsWith('/auth/csrf')) {
        // Behaves like real fetch: rejects with AbortError if its own signal aborts.
        return new Promise<Response>((resolve, reject) => {
          c.init.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
          releaseCsrf = () => resolve(json(200, { data: { csrfToken: 'tok-1' } }));
        });
      }
      return json(201, { data: { ok: true } });
    });
    const api = createApiClient({ fetch: f.fetch });
    const controller = new AbortController();
    const first = api.post('/orders', {}, { signal: controller.signal }).catch((e: unknown) => e);
    const second = api.post('/orders', {});
    await new Promise((r) => setTimeout(r, 5));
    controller.abort();
    expect(((await first) as Error).name).toBe('AbortError');
    releaseCsrf();
    await expect(second).resolves.toEqual({ data: { ok: true } });
    expect(f.calls.filter((c) => c.url.endsWith('/auth/csrf'))).toHaveLength(1);
    const posts = f.calls.filter((c) => c.url.endsWith('/orders'));
    expect(posts).toHaveLength(1);
    expect(header(posts[0], 'x-csrf-token')).toBe('tok-1');
    // An already-aborted caller rejects at once without touching the network.
    const done = new AbortController();
    done.abort();
    const err = await api.post('/orders', {}, { signal: done.signal }).catch((e: unknown) => e);
    expect((err as Error).name).toBe('AbortError');
    expect(f.calls.filter((c) => c.url.endsWith('/orders'))).toHaveLength(1);
  });

  it('calls the 401/403 hooks unless quiet', async () => {
    const onUnauthenticated = vi.fn();
    const onForbidden = vi.fn();
    const f = fakeFetch((c) =>
      c.url.includes('/me')
        ? json(401, { error: { code: 'SESSION_REQUIRED', message: 'Sign in to continue', requestId: 'a' } })
        : json(403, { error: { code: 'PERMISSION_DENIED', message: 'nope', requestId: 'b' } }),
    );
    const api = createApiClient({ fetch: f.fetch, onUnauthenticated, onForbidden });
    await api.get('/me').catch(() => undefined);
    await api.get('/me', { quiet: true }).catch(() => undefined);
    await api.get('/businesses/b/settlements').catch(() => undefined);
    expect(onUnauthenticated).toHaveBeenCalledTimes(1);
    expect(onForbidden).toHaveBeenCalledTimes(1);
  });

  it('call() fills path parameters from the operation table and returns 204 as undefined', async () => {
    const f = fakeFetch((c) => (c.url.endsWith('/auth/csrf') ? json(200, { data: { csrfToken: 't' } }) : new Response(null, { status: 204 })));
    const api = createApiClient({ fetch: f.fetch });
    const res = await api.call('updateBusiness', {
      path: { businessId: '00000000-0000-4000-8000-000000000100' },
      body: { name: { en: 'Palm Pantry' } },
      ifMatch: 2,
    });
    expect(res).toBeUndefined();
    const req = f.calls[1];
    expect(req.url).toBe('/v1/businesses/00000000-0000-4000-8000-000000000100');
    expect(req.init.method).toBe('PATCH');
    expect(header(req, 'if-match')).toBe('"2"');
  });

  it('makes idempotency keys that the API accepts', () => {
    const a = newIdempotencyKey();
    expect(a).toMatch(/^web-[0-9a-f-]{36}$/);
    expect(a).not.toBe(newIdempotencyKey());
  });
});

// Compile-time checks (tsc --noEmit): never executed.
export async function typeChecks(api: ReturnType<typeof createApiClient>) {
  const b = await api.call('getBusiness', { path: { businessId: 'x' } });
  const name: string = b.data.name.en;
  const list = await api.call('listBusinesses', { query: { limit: 20 } });
  const cursor: string | null | undefined = list.page?.nextCursor;
  await api.call('updateBusiness', { path: { businessId: 'x' }, body: { name: { en: 'x' } }, ifMatch: 2 });
  // @ts-expect-error If-Match is required for updateBusiness
  await api.call('updateBusiness', { path: { businessId: 'x' }, body: {} });
  // @ts-expect-error Idempotency-Key is required for createCheckout
  await api.call('createCheckout', { path: { businessId: 'x' }, body: { branchId: 'b', lines: [] } });
  const me = await api.call('getMe');
  const access = await api.call('getMyAccess');
  const perms: string[] = access.data.businessMemberships[0].permissions;
  return { name, cursor, me, perms };
}
