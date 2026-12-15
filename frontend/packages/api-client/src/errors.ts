// Every failed call becomes an ApiError: the server's `{ error: { code, message, requestId, details } }` envelope, or a
// transport failure (status 0: NETWORK_ERROR / TIMEOUT). Show `requestId` as "Reference: <first 8>" in error blocks.

export interface ApiErrorDetail {
  /** Dotted request path for validation errors, e.g. `lines.0.quantity`. */
  field?: string;
  code?: string;
  message?: string;
  /** 412 VERSION_CONFLICT. */
  currentVersion?: number;
  /** 429 RATE_LIMITED. */
  retryAfterSeconds?: number;
  [key: string]: unknown;
}

export interface ApiErrorInit {
  requestId?: string;
  details?: ApiErrorDetail[];
  retryAfterSeconds?: number;
}

export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly requestId: string | undefined;
  readonly details: ApiErrorDetail[];
  readonly retryAfterSeconds: number | undefined;

  constructor(
    /** HTTP status; 0 when the request never got an answer (network failure or timeout). */
    readonly status: number,
    /** Stable machine code from the API (`VERSION_CONFLICT`, `RATE_LIMITED`, …) or `NETWORK_ERROR` / `TIMEOUT`. */
    readonly code: string,
    /** The server's English message. Translate by `code` in the UI; use this only as a fallback. */
    message: string,
    init: ApiErrorInit = {},
  ) {
    super(message);
    this.requestId = init.requestId;
    this.details = Array.isArray(init.details) ? init.details : [];
    this.retryAfterSeconds = init.retryAfterSeconds ?? numberFrom(this.details, 'retryAfterSeconds');
  }

  /** True when the server never answered (offline, DNS, timeout). Safe to retry with the same Idempotency-Key. */
  get isNetwork(): boolean {
    return this.status === 0;
  }

  /** 412 VERSION_CONFLICT: the version the server holds now. */
  get currentVersion(): number | undefined {
    return numberFrom(this.details, 'currentVersion');
  }

  /** Validation messages keyed by field path (first message wins), for mapping onto form fields. */
  get fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of this.details) {
      if (typeof d.field === 'string' && d.field && !(d.field in out)) out[d.field] = String(d.message ?? d.code ?? '');
    }
    return out;
  }
}

function numberFrom(details: ApiErrorDetail[], key: string): number | undefined {
  for (const d of details) {
    const v = d?.[key];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return undefined;
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;

/** The caller cancelled the request (component unmounted, newer request started). Never show this to the user. */
export function isAbortError(e: unknown): boolean {
  return (
    (e instanceof DOMException || e instanceof Error) && (e.name === 'AbortError' || (e as { code?: unknown }).code === 20)
  );
}

/** Parse `Retry-After` (seconds or an HTTP date) into whole seconds. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const n = Number(value);
  if (Number.isFinite(n)) return Math.max(0, Math.ceil(n));
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - now) / 1000));
}
