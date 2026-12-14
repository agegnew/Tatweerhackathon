// Dates and times for people: always in the region's zone (Asia/Dubai by default), never toLocaleString() without
// arguments (server and browser ICU must agree, or React hydration breaks).
import { DEFAULT_TIME_ZONE, LOCALE_TAGS, type Locale } from './locale';

export type DateInput = string | number | Date;
export type DateStyle = 'short' | 'medium' | 'long' | 'weekday';

const cache = new Map<string, Intl.DateTimeFormat>();
function dtf(tag: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${tag}|${JSON.stringify(opts)}`;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(tag, opts);
    cache.set(key, f);
  }
  return f;
}

function toDate(value: DateInput): Date {
  return value instanceof Date ? value : new Date(value);
}

function valid(value: DateInput | null | undefined): value is DateInput {
  return value !== null && value !== undefined && value !== '' && !Number.isNaN(toDate(value).getTime());
}

const DATE_STYLES: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  short: { day: 'numeric', month: 'short' }, // 13 Dec
  medium: { day: 'numeric', month: 'short', year: 'numeric' }, // 13 Dec 2026
  long: { day: 'numeric', month: 'long', year: 'numeric' }, // 13 December 2026
  weekday: { weekday: 'long', day: 'numeric', month: 'long' }, // Saturday 26 December
};

/** "13 Dec" / "13 Dec 2026" / "Saturday 26 December" in the given zone. Empty string for a missing/invalid value. */
export function formatDate(value: DateInput | null | undefined, locale: Locale = 'en', style: DateStyle = 'medium', timeZone = DEFAULT_TIME_ZONE): string {
  if (!valid(value)) return '';
  return dtf(LOCALE_TAGS[locale].date, { ...DATE_STYLES[style], timeZone }).format(toDate(value));
}

/** "2:05 PM" (en) / "2:05 م" (ar). */
export function formatTime(value: DateInput | null | undefined, locale: Locale = 'en', timeZone = DEFAULT_TIME_ZONE): string {
  if (!valid(value)) return '';
  return dtf(locale === 'ar' ? LOCALE_TAGS.ar.date : 'en-US', { hour: 'numeric', minute: '2-digit', timeZone }).format(toDate(value));
}

/** "26 Dec 2026, 12:30 AM" style date + time. */
export function formatDateTime(value: DateInput | null | undefined, locale: Locale = 'en', timeZone = DEFAULT_TIME_ZONE): string {
  if (!valid(value)) return '';
  return `${formatDate(value, locale, 'medium', timeZone)}${locale === 'ar' ? '، ' : ', '}${formatTime(value, locale, timeZone)}`;
}

/** "21:00" local wall-clock (from opening hours) → "9:00 PM" / "9:00 م". */
export function formatWallTime(hhmm: string, locale: Locale = 'en'): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  if (!m) return hhmm;
  const d = new Date(Date.UTC(2000, 0, 1, Number(m[1]), Number(m[2])));
  return dtf(locale === 'ar' ? LOCALE_TAGS.ar.date : 'en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(d);
}

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1],
];

/** "in 4 minutes", "yesterday", "أمس" — relative to `now`. */
export function formatRelative(value: DateInput | null | undefined, locale: Locale = 'en', now: DateInput = Date.now()): string {
  if (!valid(value)) return '';
  const diff = Math.round((toDate(value).getTime() - toDate(now).getTime()) / 1000);
  const abs = Math.abs(diff);
  const [unit, size] = UNITS.find(([, s]) => abs >= s) ?? ['second', 1];
  const rtf = new Intl.RelativeTimeFormat(LOCALE_TAGS[locale].date, { numeric: 'auto' });
  return rtf.format(Math.round(diff / size), unit);
}

/** ["dates", "honey", "coffee"] → "dates, honey and coffee" / "تمر وعسل وقهوة". */
export function formatList(items: readonly string[], locale: Locale = 'en', type: 'conjunction' | 'disjunction' = 'conjunction'): string {
  return new Intl.ListFormat(locale === 'ar' ? 'ar' : 'en-GB', { style: 'long', type }).format(items);
}

/** "3:07" countdown text from seconds (tabular in the UI). */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

/** "8 min", "1 h 20 min" (en) / "8 د", "1 س 20 د" (ar). */
export function formatDuration(seconds: number | null | undefined, locale: Locale = 'en'): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '';
  const total = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  const [hu, mu] = locale === 'ar' ? ['س', 'د'] : ['h', 'min'];
  if (!h) return `${m} ${mu}`;
  return m ? `${h} ${hu} ${m} ${mu}` : `${h} ${hu}`;
}
