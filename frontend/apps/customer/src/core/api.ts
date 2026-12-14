// Browser transport for the Liwa API: same-origin /v1 (the edge proxy routes it to the API; `next dev` rewrites it).
// Cookies carry the session; unsafe methods send the CSRF token; money-moving commands send an Idempotency-Key.
// The backend decides prices, payments and stamps; this file only moves requests.

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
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
    const res = await fetch('/v1/auth/csrf', { credentials: 'same-origin', headers: { accept: 'application/json' } });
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
  return `web-${crypto.randomUUID()}`;
}

async function send(method: string, path: string, opts: CallOptions, retried: boolean): Promise<unknown> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['x-csrf-token'] = await ensureCsrf();
  if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
  if (opts.ifMatch !== undefined) headers['if-match'] = `"${opts.ifMatch}"`;

  const res = await fetch(`/v1${path}`, {
    method,
    headers,
    credentials: 'same-origin',
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    signal: opts.signal,
  });
  const text = await res.text();
  const json = text ? (JSON.parse(text) as { error?: { code?: string; message?: string } }) : undefined;
  if (res.ok) return json;

  const code = json?.error?.code ?? 'HTTP_ERROR';
  if (!retried && method !== 'GET' && res.status === 403 && code.startsWith('CSRF')) {
    await ensureCsrf(true);
    return send(method, path, opts, true);
  }
  throw new ApiError(res.status, code, json?.error?.message ?? `Request failed (${res.status})`);
}

export const api = {
  get: <T>(path: string, opts: CallOptions = {}) => send('GET', path, opts, false) as Promise<T>,
  post: <T>(path: string, body?: unknown, opts: CallOptions = {}) => send('POST', path, { ...opts, body }, false) as Promise<T>,
};

/** Message for a failed call, in the interface's voice. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.name === 'AbortError') return '';
  // fetch() rejects with a TypeError when the network fails; other errors carry a message written for the visitor.
  if (err instanceof Error && !(err instanceof TypeError) && !(err instanceof SyntaxError)) return err.message;
  return 'Liwa could not be reached. Check your connection and try again.';
}
