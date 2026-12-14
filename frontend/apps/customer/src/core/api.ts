// Browser transport for the Liwa API: same-origin /v1 (the edge proxy routes it to the API; `next dev` rewrites it).
// Cookies carry the session; unsafe methods send the CSRF token; money-moving commands send an Idempotency-Key.
// The backend decides prices, payments and stamps; this file only moves requests.
import { reportNetwork } from './online';

/** One entry of the API's `error.details` (validation issues carry `field`; rate limits carry `retryAfterSeconds`). */
export interface ApiErrorDetail {
  field?: string;
  code?: string;
  message?: string;
  retryAfterSeconds?: number;
  currentVersion?: number;
  [key: string]: unknown;
}

export interface ApiErrorInit {
  /** `error.requestId` from the body, or the `x-request-id` header. Shown as "Reference: …" (first 8 characters). */
  requestId?: string;
  details?: ApiErrorDetail[];
  /** From the `Retry-After` header, or `details[].retryAfterSeconds`. */
  retryAfterSeconds?: number;
}

export class ApiError extends Error {
  readonly details: ApiErrorDetail[];
  readonly requestId?: string;
  readonly retryAfterSeconds?: number;

  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    init: ApiErrorInit = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.details = init.details ?? [];
    this.requestId = init.requestId;
    this.retryAfterSeconds =
      init.retryAfterSeconds ?? this.details.find((d) => typeof d.retryAfterSeconds === 'number')?.retryAfterSeconds;
  }

  /** No answer from the server (status 0). The transport itself rethrows fetch()'s TypeError for that case. */
  get isNetwork(): boolean {
    return this.status === 0;
  }

  /** On 412 VERSION_CONFLICT: the server's current version, when it sent one. */
  get currentVersion(): number | undefined {
    return this.details.find((d) => typeof d.currentVersion === 'number')?.currentVersion;
  }

  /** Validation messages keyed by field path. */
  get fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of this.details) if (d.field && !(d.field in out)) out[d.field] = d.message ?? d.code ?? '';
    return out;
  }
}

export interface Page<T> {
  data: T[];
  page?: { nextCursor: string | null };
}

interface CallOptions {
  body?: unknown;
  /** Reuse the same key when retrying the same intent, so the server replays instead of repeating it. */
  idempotencyKey?: string;
  ifMatch?: number;
  signal?: AbortSignal;
}

let csrfToken: string | undefined;

async function ensureCsrf(force = false): Promise<string> {
  if (!csrfToken || force) {
    let res: Response;
    try {
      res = await fetch('/v1/auth/csrf', { credentials: 'same-origin', headers: { accept: 'application/json' } });
    } catch (err) {
      reportNetwork(false);
      throw err;
    }
    reportNetwork(true);
    if (!res.ok) throw await toApiError(res, await res.text());
    const json = (await res.json()) as { data: { csrfToken: string } };
    csrfToken = json.data.csrfToken;
  }
  return csrfToken;
}

/** The session changed (sign-in, sign-out): the CSRF token is bound to it. */
export function resetCsrf(): void {
  csrfToken = undefined;
}

export function newIdempotencyKey(): string {
  // randomUUID exists only in secure contexts (https, localhost); a phone on the LAN demo uses plain http.
  if (typeof crypto.randomUUID === 'function') return `web-${crypto.randomUUID()}`;
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `web-${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds));
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

interface ErrorBody {
  error?: { code?: string; message?: string; requestId?: string; details?: ApiErrorDetail[] };
}

function parseBody(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function toApiError(res: Response, text: string): Promise<ApiError> {
  const json = parseBody(text) as ErrorBody | undefined;
  return new ApiError(res.status, json?.error?.code ?? 'HTTP_ERROR', json?.error?.message ?? `Request failed (${res.status})`, {
    requestId: json?.error?.requestId ?? res.headers.get('x-request-id') ?? undefined,
    details: Array.isArray(json?.error?.details) ? json.error.details : [],
    retryAfterSeconds: parseRetryAfter(res.headers.get('retry-after')),
  });
}

async function send(method: string, path: string, opts: CallOptions, retried: boolean): Promise<unknown> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['x-csrf-token'] = await ensureCsrf();
  if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
  if (opts.ifMatch !== undefined) headers['if-match'] = `"${opts.ifMatch}"`;

  let res: Response;
  try {
    res = await fetch(`/v1${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: opts.signal,
    });
  } catch (err) {
    // No answer at all (offline, DNS, proxy down). A cancelled request is not a network problem.
    if (!(err instanceof Error && err.name === 'AbortError')) reportNetwork(false);
    throw err;
  }
  reportNetwork(true);
  const text = await res.text();
  if (res.ok) return parseBody(text);

  const error = await toApiError(res, text);
  if (!retried && method !== 'GET' && res.status === 403 && error.code.startsWith('CSRF')) {
    await ensureCsrf(true);
    return send(method, path, opts, true);
  }
  throw error;
}

export const api = {
  get: <T>(path: string, opts: CallOptions = {}) => send('GET', path, opts, false) as Promise<T>,
  post: <T>(path: string, body?: unknown, opts: CallOptions = {}) => send('POST', path, { ...opts, body }, false) as Promise<T>,
  put: <T>(path: string, body?: unknown, opts: CallOptions = {}) => send('PUT', path, { ...opts, body }, false) as Promise<T>,
  patch: <T>(path: string, body?: unknown, opts: CallOptions = {}) => send('PATCH', path, { ...opts, body }, false) as Promise<T>,
  /** DELETE (named `del` because `delete` is a keyword). */
  del: <T = void>(path: string, opts: CallOptions = {}) => send('DELETE', path, opts, false) as Promise<T>,
};

/** Message for a failed call, in the interface's voice. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.name === 'AbortError') return '';
  // fetch() rejects with a TypeError when the network fails; other errors carry a message written for the visitor.
  if (err instanceof Error && !(err instanceof TypeError) && !(err instanceof SyntaxError)) return err.message;
  return 'Liwa could not be reached. Check your connection and try again.';
}
