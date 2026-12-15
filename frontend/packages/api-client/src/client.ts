// Browser transport for the Liwa API, shared by the business and admin apps.
// - Same-origin `/v1` in every app (Caddy routes /v1 to the API; `next dev` rewrites it with `basePath: false`).
// - Cookies carry the session (`credentials: 'same-origin'`); nothing is stored by this module except the CSRF token in memory.
// - Non-GET requests send `X-CSRF-Token` (lazy `GET /v1/auth/csrf`); a CSRF rejection is retried once with a fresh token,
//   which is safe because the guard rejects before any effect (e.g. the session changed in another app).
// - Idempotency-Key and If-Match are typed options. Nothing else is ever retried automatically.
// The backend decides prices, payments, stamps and permissions; this file only moves requests.
import { ApiError, isAbortError, parseRetryAfter, type ApiErrorDetail } from './errors';
import { operations, type OperationId } from './generated/operations';
import type { CallArgs, CallArgsParam, CallOptions, OpResponse, RequestOptions } from './types';

export interface ApiClientOptions {
  /** Same-origin API prefix. Always '/v1' in the browser, whatever the app's basePath. */
  baseUrl?: string;
  /** 401 from any call (check `err.code`: SESSION_REQUIRED, SESSION_EXPIRED, RECENT_AUTH_REQUIRED). */
  onUnauthenticated?: (err: ApiError) => void;
  /** 403 PERMISSION_DENIED from any call (refetch /me/memberships, then show the forbidden state). */
  onForbidden?: (err: ApiError) => void;
  /** Called with `false` when a request could not reach the server and `true` on the next answer (drives the offline banner). */
  onNetwork?: (online: boolean) => void;
  /** Default client timeout (ms). 30 s unless set; pass `timeoutMs` per call for slow operations (AI guide ≈ 90 s). */
  defaultTimeoutMs?: number;
  /** Injected for tests. */
  fetch?: typeof fetch;
}

export interface RequestInitExtra extends CallOptions {
  body?: unknown;
}

export interface ResponseMeta<T> {
  body: T;
  status: number;
  /** Strong ETag value without quotes (`"2"` → `2`); weak/absent → undefined. */
  etag: number | undefined;
  requestId: string | undefined;
  headers: Headers;
}

const NETWORK_MESSAGE = 'Liwa could not be reached. Check your connection and try again.';
const TIMEOUT_MESSAGE = 'This is taking longer than usual. Try again in a moment.';

/** One key per user intent (8–128 visible characters). Works on plain-http LAN addresses too (no `randomUUID` there). */
export function newIdempotencyKey(): string {
  return `web-${uuid()}`;
}

function uuid(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') {
    try {
      return c.randomUUID();
    } catch {
      // Insecure context: fall through to getRandomValues.
    }
  }
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function buildQuery(query: CallOptions['query'] | Record<string, unknown> | undefined): string {
  if (!query) return '';
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) v.forEach((x) => qs.append(k, String(x)));
    else qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

function parseEtag(value: string | null): number | undefined {
  if (!value || value.startsWith('W/')) return undefined;
  const n = Number(value.replace(/"/g, ''));
  return Number.isInteger(n) ? n : undefined;
}

type ErrorBody = { error?: { code?: string; message?: string; requestId?: string; details?: unknown } };

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
}

/** Settles like `p`, or rejects with the signal's AbortError as soon as `signal` aborts (`p` itself keeps running). */
function untilAborted<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

export function createApiClient(initial: ApiClientOptions = {}) {
  let opts: ApiClientOptions = { ...initial };
  let csrf: Promise<string> | undefined;
  const base = () => (opts.baseUrl ?? '/v1').replace(/\/$/, '');
  const doFetch: typeof fetch = (input, init) => (opts.fetch ?? globalThis.fetch)(input, init);

  /** Merge the caller's signal with a timeout, without AbortSignal.any (missing on older iOS Safari). */
  function withTimeout(signal: AbortSignal | undefined, timeoutMs: number) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted) controller.abort(signal.reason);
    else signal?.addEventListener('abort', onAbort, { once: true });
    return {
      signal: controller.signal,
      timedOut: () => timedOut,
      done: () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      },
    };
  }

  async function toError(res: Response): Promise<ApiError> {
    const text = await res.text().catch(() => '');
    let json: ErrorBody | undefined;
    try {
      json = text ? (JSON.parse(text) as ErrorBody) : undefined;
    } catch {
      json = undefined;
    }
    const e = json?.error;
    return new ApiError(res.status, e?.code ?? `HTTP_${res.status}`, e?.message ?? `Request failed (${res.status})`, {
      requestId: e?.requestId ?? res.headers.get('x-request-id') ?? undefined,
      details: Array.isArray(e?.details) ? (e.details as ApiErrorDetail[]) : [],
      retryAfterSeconds: parseRetryAfter(res.headers.get('retry-after')),
    });
  }

  /** Fetch with timeout + caller abort; maps transport failures to ApiError(0, …). */
  async function send(url: string, init: RequestInit, o: RequestOptions): Promise<Response> {
    const t = withTimeout(o.signal, o.timeoutMs ?? opts.defaultTimeoutMs ?? 30_000);
    try {
      const res = await doFetch(url, { ...init, credentials: 'same-origin', signal: t.signal });
      opts.onNetwork?.(true);
      return res;
    } catch (err) {
      if (o.signal?.aborted) throw err; // the caller cancelled: rethrow the AbortError, never shown
      if (t.timedOut()) throw new ApiError(0, 'TIMEOUT', TIMEOUT_MESSAGE);
      if (isAbortError(err)) throw err;
      opts.onNetwork?.(false);
      throw new ApiError(0, 'NETWORK_ERROR', NETWORK_MESSAGE);
    } finally {
      t.done();
    }
  }

  /**
   * The CSRF token, fetched once and shared by every concurrent caller. The shared fetch never takes a caller's
   * signal (only the default timeout): one caller cancelling must not fail the others' mutations. Each caller races
   * its own signal instead, so only the caller that aborted sees the AbortError.
   */
  function csrfToken(signal?: AbortSignal): Promise<string> {
    if (!csrf) {
      const shared: Promise<string> = send(`${base()}/auth/csrf`, { method: 'GET', headers: { accept: 'application/json' } }, {})
        .then(async (res) => {
          if (!res.ok) throw await toError(res);
          return ((await res.json()) as { data: { csrfToken: string } }).data.csrfToken;
        })
        .catch((e: unknown) => {
          if (csrf === shared) csrf = undefined;
          throw e;
        });
      csrf = shared;
    }
    return signal ? untilAborted(csrf, signal) : csrf;
  }

  async function requestMeta<T = unknown>(method: string, path: string, o: RequestInitExtra = {}): Promise<ResponseMeta<T>> {
    const p = path.startsWith('/v1/') ? path.slice(3) : path.startsWith('/') ? path : `/${path}`;
    const url = `${base()}${p}${buildQuery(o.query)}`;
    const upper = method.toUpperCase();
    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = { accept: 'application/json', ...o.headers };
      if (o.body !== undefined) headers['content-type'] = 'application/json';
      if (upper !== 'GET' && upper !== 'HEAD') headers['x-csrf-token'] = await csrfToken(o.signal);
      if (o.idempotencyKey) headers['idempotency-key'] = o.idempotencyKey;
      if (o.ifMatch !== undefined && o.ifMatch !== null) headers['if-match'] = `"${o.ifMatch}"`;

      const res = await send(url, { method: upper, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) }, o);
      if (res.ok) {
        const text = res.status === 204 ? '' : await res.text();
        let body: unknown = undefined;
        if (text) {
          try {
            body = JSON.parse(text);
          } catch {
            body = text;
          }
        }
        return {
          body: body as T,
          status: res.status,
          etag: parseEtag(res.headers.get('etag')),
          requestId: res.headers.get('x-request-id') ?? undefined,
          headers: res.headers,
        };
      }
      const err = await toError(res);
      if (attempt === 0 && res.status === 403 && err.code.startsWith('CSRF')) {
        csrf = undefined;
        continue;
      }
      if (!o.quiet) {
        if (res.status === 401) opts.onUnauthenticated?.(err);
        if (res.status === 403 && err.code === 'PERMISSION_DENIED') opts.onForbidden?.(err);
      }
      throw err;
    }
  }

  async function request<T = unknown>(method: string, path: string, o: RequestInitExtra = {}): Promise<T> {
    return (await requestMeta<T>(method, path, o)).body;
  }

  /** Typed call by operationId: `api.call('getBusiness', { path: { businessId } })`. */
  function call<K extends OperationId>(id: K, ...rest: CallArgsParam<K>): Promise<OpResponse<K>> {
    const op = operations[id];
    const a = (rest[0] ?? {}) as CallArgs<K> & {
      path?: Record<string, unknown>;
      query?: Record<string, unknown>;
      body?: unknown;
    };
    const filled = op.path.replace(/\{(\w+)\}/g, (_, k: string) => {
      const v = a.path?.[k];
      if (v === undefined || v === null || v === '') throw new Error(`api.call('${id}'): missing path parameter ${k}`);
      return encodeURIComponent(String(v));
    });
    return request<OpResponse<K>>(op.method, filled, {
      query: a.query as CallOptions['query'],
      body: a.body,
      idempotencyKey: a.idempotencyKey,
      ifMatch: a.ifMatch,
      signal: a.signal,
      timeoutMs: a.timeoutMs,
      quiet: a.quiet,
    });
  }

  return {
    /** GET a path under /v1, e.g. `api.get<{ data: User }>('/me')`. */
    get: <T = unknown>(path: string, o?: Omit<RequestInitExtra, 'body'>) => request<T>('GET', path, o),
    post: <T = unknown>(path: string, body?: unknown, o?: RequestInitExtra) => request<T>('POST', path, { ...o, body }),
    put: <T = unknown>(path: string, body?: unknown, o?: RequestInitExtra) => request<T>('PUT', path, { ...o, body }),
    patch: <T = unknown>(path: string, body?: unknown, o?: RequestInitExtra) => request<T>('PATCH', path, { ...o, body }),
    del: <T = unknown>(path: string, o?: RequestInitExtra) => request<T>('DELETE', path, o),
    request,
    /** Same as request() but also returns status, ETag (as a number), requestId and headers. */
    requestMeta,
    call,
    /** CSRF token for the current session (fetched once). Rarely needed directly. */
    csrfToken,
    /** The session changed (sign-in, sign-out, account switch): the CSRF token is bound to it. */
    resetCsrf() {
      csrf = undefined;
    },
    /** Set or replace hooks/options later (apps call this once from their providers). */
    configure(next: ApiClientOptions) {
      opts = { ...opts, ...next };
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

/**
 * The shared client instance. Apps wire their hooks once:
 *   api.configure({ onUnauthenticated, onForbidden, onNetwork: reportNetwork })
 */
export const api: ApiClient = createApiClient();
