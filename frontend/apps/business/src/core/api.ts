'use client';

// The business app talks to the API only through @liwa/api-client (same-origin /v1, CSRF, Idempotency-Key, If-Match,
// typed ApiError). The session provider wires the global hooks once (401 → sign-in, 403 → access recheck).
// This module adds the small helpers every screen uses.
import { useCallback, useRef } from 'react';
import { api, ApiError, isAbortError, isApiError, newIdempotencyKey } from '@liwa/api-client';

export { api, ApiError, isAbortError, isApiError, newIdempotencyKey };
export type { One, Page } from '@liwa/api-client';

/** HTTP status of an API failure (0 = no answer), or undefined for anything else. */
export function errorStatus(err: unknown): number | undefined {
  return isApiError(err) ? err.status : undefined;
}

export function errorCode(err: unknown): string | undefined {
  return isApiError(err) ? err.code : undefined;
}

/** A business-scoped 404: not a member (anymore), or the resource is gone. */
export const isNotFound = (err: unknown) => errorStatus(err) === 404;
export const isForbidden = (err: unknown) => errorStatus(err) === 403 && errorCode(err) === 'PERMISSION_DENIED';
export const isConflict = (err: unknown) => errorStatus(err) === 412 || errorCode(err) === 'VERSION_CONFLICT';

/**
 * One Idempotency-Key per user intent: the same body gets the same key (a retry after a network failure replays
 * instead of repeating), a changed body gets a new key (otherwise the API answers 409 IDEMPOTENCY_CONFLICT).
 * Call `reset()` after a success so the next, separate intent starts fresh.
 */
export function useIntentKey(): { keyFor: (body: unknown) => string; reset: () => void } {
  const ref = useRef<{ key: string; sig: string } | null>(null);
  const keyFor = useCallback((body: unknown) => {
    const sig = JSON.stringify(body ?? null);
    if (!ref.current || ref.current.sig !== sig) ref.current = { key: newIdempotencyKey(), sig };
    return ref.current.key;
  }, []);
  const reset = useCallback(() => {
    ref.current = null;
  }, []);
  return { keyFor, reset };
}

/** Field errors of a VALIDATION_ERROR keyed by the API's field path (`name.en`, `hours.3`, `publicContact.email`). */
export function fieldErrorsOf(err: unknown): Record<string, { code?: string; message: string }> {
  const out: Record<string, { code?: string; message: string }> = {};
  if (!isApiError(err)) return out;
  for (const d of err.details) {
    if (typeof d.field === 'string' && !(d.field in out)) out[d.field] = { code: d.code, message: String(d.message ?? d.code ?? '') };
  }
  return out;
}
