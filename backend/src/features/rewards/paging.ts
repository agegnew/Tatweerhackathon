import { z } from 'zod';
import { Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { decodeCursor, DEFAULT_PAGE_SIZE, encodeCursor, MAX_PAGE_SIZE } from '../../core/http/pagination';
import { zQueryInt } from '../../core/http/zod.pipe';

/** `?cursor&limit` for loyalty list endpoints (contract: cursor ≤ 200 chars, 1 ≤ limit ≤ 100). */
export const LoyaltyPageQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: zQueryInt(1, 100).default(DEFAULT_PAGE_SIZE),
});
export type LoyaltyPage = { cursor?: string; limit?: number };

const TIME_KEY = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)?$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}

/**
 * Keyset cursor over (timestamptz rendered as text with microseconds, uuid). Validated before it reaches a SQL
 * cast so a forged cursor is a 400 INVALID_CURSOR, never a database error.
 */
export function decodeTimeCursor(raw: string | undefined): { k: string; id: string } | null {
  const c = decodeCursor(raw);
  if (!c) return null;
  if (typeof c.k !== 'string' || !TIME_KEY.test(c.k) || !UUID_RE.test(c.id)) {
    throw Errors.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
  }
  return { k: c.k, id: c.id };
}

export function clampLimit(limit: number | undefined): number {
  return Math.min(MAX_PAGE_SIZE, Math.max(1, limit ?? DEFAULT_PAGE_SIZE));
}

/** Rows fetched with `LIMIT limit + 1` and a `sort_key` text column → page + next cursor. */
export function pageOf<T>(rows: Row[], limit: number, map: (r: Row) => T): { items: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor = rows.length > limit && last ? encodeCursor({ k: last.sort_key, id: last.id }) : null;
  return { items: page.map(map), nextCursor };
}

/** LocalizedText projection `{ en, ar? }`. */
export function localized(en: string, ar: string | null | undefined): { en: string; ar?: string } {
  return ar ? { en, ar } : { en };
}

export function iso(v: unknown): string {
  return new Date(v as string | Date).toISOString();
}

/** PostgreSQL error code of a driver/TypeORM error, if any. */
export function pgCode(err: unknown): string | undefined {
  const e = err as { code?: string; driverError?: { code?: string } } | null;
  return e?.driverError?.code ?? e?.code;
}
