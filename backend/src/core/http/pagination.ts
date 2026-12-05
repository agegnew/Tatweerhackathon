import { z } from 'zod';
import { Errors } from './errors';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export interface Cursor {
  /** Primary sort key value (ISO timestamp, number or string). */
  k: string | number;
  /** Tiebreaker id. */
  id: string;
}

export function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify(c), 'utf8').toString('base64url');
}

export function decodeCursor(raw: string | undefined | null): Cursor | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Cursor;
    if (parsed && (typeof parsed.k === 'string' || typeof parsed.k === 'number') && typeof parsed.id === 'string') return parsed;
  } catch {
    // fall through
  }
  throw Errors.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
}

export const PageQuery = z.object({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});

/**
 * Given rows fetched with `LIMIT limit + 1`, returns the page and the next cursor.
 * `key` extracts the primary sort key; ordering must be stable with the id tiebreaker.
 */
export function paginate<T extends { id: string }>(
  rows: T[],
  limit: number,
  key: (row: T) => string | number | Date,
): { items: T[]; nextCursor: string | null } {
  const items = rows.slice(0, limit);
  if (rows.length <= limit) return { items, nextCursor: null };
  const last = items[items.length - 1];
  const k = key(last);
  return { items, nextCursor: encodeCursor({ k: k instanceof Date ? k.toISOString() : k, id: last.id }) };
}

/** Envelope helpers (12-API-SPECIFICATION §1). */
export const ok = <T>(data: T) => ({ data });
export const list = <T>(data: T[], nextCursor: string | null = null) => ({ data, page: { nextCursor } });
