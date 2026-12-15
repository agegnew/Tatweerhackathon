// Dates for Live Liwa, events and offers, always in UAE time (Asia/Dubai, UTC+4 all year, no daylight saving), with
// Latin digits in Arabic. Pure functions of their inputs: callers pass `now` from a clock hook, never Date.now() in
// render, so nothing time-dependent reaches the server HTML.
import { LOCALE_TAGS, type Locale } from '@liwa/utils';

export const LIWA_TZ = 'Asia/Dubai';
const DAY_MS = 24 * 60 * 60 * 1000;

type DateInput = string | number | Date;

const cache = new Map<string, Intl.DateTimeFormat>();
function dtf(tag: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${tag}|${JSON.stringify(opts)}`;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(tag, { ...opts, timeZone: LIWA_TZ });
    cache.set(key, f);
  }
  return f;
}

const dateTag = (locale: Locale) => LOCALE_TAGS[locale].date;
/** Clock times read "4:00 PM" in English (en-GB would say "16:00"). */
const timeTag = (locale: Locale) => (locale === 'ar' ? LOCALE_TAGS.ar.date : 'en-US');
const toDate = (d: DateInput) => (d instanceof Date ? d : new Date(d));

/** The UAE calendar date, "2026-12-26", whatever the device timezone. */
export function liwaDay(d: DateInput): string {
  return dtf('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(toDate(d));
}

/** Whole UAE days from `from` to `to` (0 = same UAE date, 1 = the next UAE date). */
export function dayDiff(from: DateInput, to: DateInput): number {
  const a = Date.parse(`${liwaDay(from)}T00:00:00Z`);
  const b = Date.parse(`${liwaDay(to)}T00:00:00Z`);
  return Math.round((b - a) / DAY_MS);
}

/** Parts of the date block on an event row: "Sat", "26", "Dec". */
export function dayParts(iso: DateInput, locale: Locale): { weekday: string; day: string; month: string } {
  const d = toDate(iso);
  return {
    weekday: dtf(dateTag(locale), { weekday: 'short' }).format(d),
    day: dtf(dateTag(locale), { day: 'numeric' }).format(d),
    month: dtf(dateTag(locale), { month: 'short' }).format(d),
  };
}

/** "Sat 26 Dec". */
export function weekdayDate(iso: DateInput, locale: Locale): string {
  return dtf(dateTag(locale), { weekday: 'short', day: 'numeric', month: 'short' }).format(toDate(iso));
}

/** "26 Dec" (or "1 Feb"). */
export function dayMonth(iso: DateInput, locale: Locale): string {
  return dtf(dateTag(locale), { day: 'numeric', month: 'short' }).format(toDate(iso));
}

/** "Saturday 26 December 2026". */
export function fullDate(iso: DateInput, locale: Locale): string {
  return dtf(dateTag(locale), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(toDate(iso));
}

/** "January 2027", the heading of a later month. */
export function monthYear(iso: DateInput, locale: Locale): string {
  return dtf(dateTag(locale), { month: 'long', year: 'numeric' }).format(toDate(iso));
}

/** "4:00 PM". */
export function clockTime(iso: DateInput, locale: Locale): string {
  return dtf(timeTag(locale), { hour: 'numeric', minute: '2-digit' }).format(toDate(iso));
}

function range(f: Intl.DateTimeFormat, a: Date, b: Date, join: (x: string, y: string) => string): string {
  return typeof f.formatRange === 'function' ? f.formatRange(a, b) : join(f.format(a), f.format(b));
}

/** "4:00 – 6:00 PM" on one UAE day, "26 Dec – 3 Jan" across days. */
export function timeRange(start: DateInput, end: DateInput, locale: Locale): string {
  const a = toDate(start);
  const b = toDate(end);
  const join = (x: string, y: string) => `${x} – ${y}`;
  if (liwaDay(a) === liwaDay(b)) return range(dtf(timeTag(locale), { hour: 'numeric', minute: '2-digit' }), a, b, join);
  return range(dtf(dateTag(locale), { day: 'numeric', month: 'short' }), a, b, join);
}

/** When something ends, relative to `now`, for "until 4:45 PM today" / "until tomorrow, 9:00 PM" / "until Thu 31 Dec". */
export type Until = { kind: 'today'; time: string } | { kind: 'tomorrow'; time: string } | { kind: 'later'; date: string };

export function untilParts(endsAt: DateInput, now: DateInput, locale: Locale): Until {
  const diff = dayDiff(now, endsAt);
  if (diff <= 0) return { kind: 'today', time: clockTime(endsAt, locale) };
  if (diff === 1) return { kind: 'tomorrow', time: clockTime(endsAt, locale) };
  return { kind: 'later', date: weekdayDate(endsAt, locale) };
}
