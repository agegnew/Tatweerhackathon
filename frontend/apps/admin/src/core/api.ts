// The admin app's API surface: the shared @liwa/api-client transport (same-origin /v1, CSRF, Idempotency-Key, If-Match,
// typed ApiError) plus a few admin helpers. The session provider wires the global hooks once (401 → sign-in,
// 403 PERMISSION_DENIED → re-read the grants). Nothing here stores a token: the session is an HttpOnly cookie.
import { api, ApiError, isApiError, newIdempotencyKey } from '@liwa/api-client';

export { api, ApiError, isApiError, newIdempotencyKey };
export type { Page, One } from '@liwa/api-client';

/** Encode one path segment. */
export const seg = encodeURIComponent;

/** Path under /v1 of a region-scoped admin route: adminPath(r, 'verifications') → '/admin/regions/<r>/verifications'. */
export function adminPath(regionId: string, rest: string): string {
  return `/admin/regions/${seg(regionId)}/${rest.replace(/^\//, '')}`;
}

/** A 404 because the route does not exist on this API build (Nest answers "Cannot GET …"), not a missing record. */
export function isRouteMissing(err: unknown): boolean {
  return isApiError(err) && err.status === 404 && /^Cannot (GET|POST|PATCH|PUT|DELETE) /.test(err.message);
}

export function isStatus(err: unknown, status: number, code?: string): boolean {
  return isApiError(err) && err.status === status && (code === undefined || err.code === code);
}

export function isNotFound(err: unknown): boolean {
  return isApiError(err) && err.status === 404 && !isRouteMissing(err);
}

/** First 8 characters of a request id or decision reference ("Reference 1a2b3c4d"). */
export function shortRef(id: string | null | undefined): string {
  return id ? id.slice(0, 8) : '';
}

/** Fetch every page of a cursor list (bounded): used for small admin lists such as the region's verified businesses. */
export async function fetchAll<T>(
  path: string,
  query: Record<string, string | number | undefined>,
  o: { signal?: AbortSignal; maxPages?: number } = {},
): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < (o.maxPages ?? 5); i++) {
    const res = await api.get<{ data: T[]; page?: { nextCursor: string | null } }>(path, {
      signal: o.signal,
      query: { ...query, cursor },
    });
    out.push(...res.data);
    const next = res.page?.nextCursor;
    if (!next) break;
    cursor = next;
  }
  return out;
}

/** The server replayed an earlier answer for this Idempotency-Key (the action was already saved). */
export function isReplay(meta: { headers: Headers }): boolean {
  return meta.headers.get('Idempotent-Replayed') === 'true';
}
