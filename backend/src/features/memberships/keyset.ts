import { decodeCursor, encodeCursor } from '../../core/http/pagination';
import { Errors } from '../../core/http/errors';
import { isUuid } from './access.service';

/**
 * Keyset pagination over `(created_at, id)` (or another timestamp column) with full microsecond
 * precision: the cursor carries the timestamp as text produced by PostgreSQL, so JS millisecond Dates
 * never skip or repeat rows. Select the key with {@link cursorAtSql} and filter with
 * `(col, id) > ($n::timestamptz, $m::uuid)` (or `<` for descending lists).
 */
export interface KeysetCursor {
  at: string;
  id: string;
}

/** SQL expression rendering a timestamptz column as an ISO-8601 UTC string with microseconds. */
export function cursorAtSql(column: string): string {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export function readCursor(raw: string | undefined | null): KeysetCursor | null {
  const c = decodeCursor(raw);
  if (!c) return null;
  if (typeof c.k !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(c.k) || !isUuid(c.id)) {
    throw Errors.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
  }
  return { at: c.k, id: c.id };
}

/** Rows must have been fetched with `LIMIT limit + 1` and expose `cursor_at` and `id`. */
export function pageOf<T extends { id: string; cursor_at: string }>(rows: T[], limit: number): { rows: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  if (rows.length <= limit) return { rows: page, nextCursor: null };
  const last = page[page.length - 1];
  return { rows: page, nextCursor: encodeCursor({ k: last.cursor_at, id: last.id }) };
}
