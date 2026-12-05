/**
 * IANA time-zone arithmetic without server-local time (BR-003): local calendar dates and wall-clock
 * times are converted with Intl, never with the process timezone. Branch timezones come from data, so
 * invalid zones are reported (isValidTimeZone) rather than guessed.
 */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallClock(instantMs: number, timeZone: string): WallClock {
  const parts = formatter(timeZone).formatToParts(new Date(instantMs));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') % 24, minute: get('minute'), second: get('second') };
}

/** UTC offset (ms) of `timeZone` at the given instant. */
function offsetMs(instantMs: number, timeZone: string): number {
  const w = wallClock(instantMs, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(instantMs / 1000) * 1000;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

export function isLocalDate(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** Parses 'HH:MM' or 'HH:MM:SS' to minutes after local midnight; null when malformed. */
export function parseLocalTime(s: string): number | null {
  const m = TIME_RE.exec(s);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** 'HH:MM:SS' or 'HH:MM' → 'HH:MM'. */
export function toHhMm(s: string): string {
  return s.slice(0, 5);
}

/** Local calendar date ('YYYY-MM-DD') of an instant in `timeZone`. */
export function localDateOf(instant: Date, timeZone: string): string {
  const w = wallClock(instant.getTime(), timeZone);
  return `${String(w.year).padStart(4, '0')}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;
}

/** Local wall-clock 'HH:MM' of an instant in `timeZone`. */
export function localTimeOf(instant: Date, timeZone: string): string {
  const w = wallClock(instant.getTime(), timeZone);
  return `${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}`;
}

export function addDays(localDate: string, days: number): string {
  const m = DATE_RE.exec(localDate);
  if (!m) throw new Error(`Invalid local date ${localDate}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return d.toISOString().slice(0, 10);
}

/** Weekday of a local calendar date: 0 = Sunday … 6 = Saturday (same as PostgreSQL EXTRACT(DOW)). */
export function weekdayOf(localDate: string): number {
  const m = DATE_RE.exec(localDate);
  if (!m) throw new Error(`Invalid local date ${localDate}`);
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
}

/**
 * Instant at which the wall clock in `timeZone` shows `localDate` + `minutesAfterMidnight` (may exceed
 * 24h for next-day closing times). In a DST gap the later offset is used; in an overlap the first
 * occurrence. Asia/Dubai has no DST, but other region timezones may.
 */
export function zonedTimeToUtc(localDate: string, minutesAfterMidnight: number, timeZone: string): Date {
  const m = DATE_RE.exec(localDate);
  if (!m) throw new Error(`Invalid local date ${localDate}`);
  const naive = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + minutesAfterMidnight * 60_000;
  const first = offsetMs(naive, timeZone);
  let utc = naive - first;
  const second = offsetMs(utc, timeZone);
  if (second !== first) utc = naive - second;
  return new Date(utc);
}
