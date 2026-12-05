import type { Response } from 'express';
import { Errors } from './errors';

/** Sets a quoted integer ETag such as `"3"` for versioned mutable resources. */
export function setEtag(res: Response, version: number): void {
  res.setHeader('ETag', `"${version}"`);
}

/** Parses `If-Match: "3"` (or W/"3"). Returns undefined when absent. */
export function parseIfMatch(header: string | undefined): number | undefined {
  if (!header) return undefined;
  const m = header.trim().match(/^(?:W\/)?"?(\d{1,9})"?$/);
  if (!m) throw Errors.badRequest('INVALID_IF_MATCH', 'If-Match must be a quoted integer version');
  return Number(m[1]);
}

/** Requires If-Match and returns the expected version. */
export function requireIfMatch(header: string | undefined): number {
  const v = parseIfMatch(header);
  if (v === undefined) throw Errors.badRequest('IF_MATCH_REQUIRED', 'If-Match header is required for this update');
  return v;
}

/** Throws 412 VERSION_CONFLICT when the expected version does not match. */
export function assertVersion(expected: number | undefined, actual: number): void {
  if (expected !== undefined && expected !== actual) throw Errors.versionConflict(actual);
}
