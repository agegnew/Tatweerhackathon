import { z } from 'zod';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '../../core/http/pagination';
import { zQueryInt } from '../../core/http/zod.pipe';

/**
 * Shared input rules for merchant/regional content (Live Liwa posts, Return to Liwa events).
 *
 * Text is PLAIN TEXT (14-SECURITY §7): it is stored and returned verbatim as JSON strings and never parsed,
 * rendered or "sanitized" as HTML by the backend; clients render it through safe text components. Control
 * characters other than tab/newline/carriage return are rejected so stored text cannot smuggle terminal or
 * protocol control sequences into exports and logs.
 */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

export const plainText = (max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => !CONTROL_CHARS.test(s), 'Control characters are not allowed');

export const requiredPlainText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !CONTROL_CHARS.test(s), 'Control characters are not allowed');

/** OpenAPI LocalizedText: `en` 1-4000 (non-blank), optional `ar` ≤4000. */
export const LocalizedText = z.strictObject({
  en: requiredPlainText(4000),
  ar: plainText(4000).optional(),
});
export type LocalizedTextDto = { en: string; ar?: string };

const MIN_INSTANT = Date.UTC(2020, 0, 1);
const MAX_INSTANT = Date.UTC(2100, 0, 1);

/**
 * Timezone-aware instant: ISO-8601 with an explicit offset (`Z` or `+04:00`). A naive local time is
 * rejected because it is ambiguous (visitor-facing times are UAE local, storage is UTC).
 */
export const zInstant = z.iso
  .datetime({ offset: true })
  .transform((s) => new Date(s))
  .refine((d) => !Number.isNaN(d.getTime()) && d.getTime() >= MIN_INSTANT && d.getTime() < MAX_INSTANT, 'Instant is out of range');

const DAY_MS = 86_400_000;

/**
 * Schedule rules shared by posts and events: ends after starts, bounded duration and horizon. Called from
 * an object `superRefine`, which zod also runs when a field already failed — so values are type-guarded.
 */
export function checkWindow(
  ctx: z.RefinementCtx,
  startsAt: unknown,
  endsAt: unknown,
  limits: { maxDays: number; aheadDays: number; noun: string },
): void {
  if (!(startsAt instanceof Date)) return;
  if (startsAt.getTime() > Date.now() + limits.aheadDays * DAY_MS) {
    ctx.addIssue({ code: 'custom', path: ['startsAt'], message: `A ${limits.noun} may be scheduled at most ${limits.aheadDays} days ahead` });
  }
  if (!(endsAt instanceof Date)) return;
  if (endsAt.getTime() <= startsAt.getTime()) {
    ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'endsAt must be after startsAt' });
  } else if (endsAt.getTime() - startsAt.getTime() > limits.maxDays * DAY_MS) {
    ctx.addIssue({ code: 'custom', path: ['endsAt'], message: `A ${limits.noun} may last at most ${limits.maxDays} days` });
  }
}

/** Public `http(s)` link (booking/contact). Other schemes (javascript:, data:, file:) are rejected. */
export const zPublicUrl = z
  .string()
  .max(2000)
  .refine((raw) => {
    try {
      const u = new URL(raw);
      return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname && !u.username && !u.password;
    } catch {
      return false;
    }
  }, 'Must be an http(s) URL without credentials');

export const zLimit = zQueryInt(1, MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE);
export const zCursor = z.string().min(1).max(200).optional();

export const PageQuery = z.strictObject({ cursor: zCursor, limit: zLimit });
export type PageQueryDto = z.infer<typeof PageQuery>;

export function localized(en: string, ar: string | null | undefined): LocalizedTextDto {
  return ar ? { en, ar } : { en };
}

/** Microsecond-exact UTC timestamp text for keyset cursors (`2026-12-06T10:00:00.123456Z`). */
export const CURSOR_INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
export const cursorInstantSql = (column: string) => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
