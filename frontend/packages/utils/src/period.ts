// Report periods for the API (`from` inclusive, `to` exclusive, ISO instants with offset), computed in the region's
// calendar (Asia/Dubai by default). The API rejects windows longer than 366 days and bare dates without a time.

import { DEFAULT_TIME_ZONE, type Locale } from './locale';
import { formatDate } from './datetime';

/** A calendar day in the region: "YYYY-MM-DD". */
export type LocalDate = string;

export interface TimeWindow {
  /** Inclusive instant, e.g. "2026-12-08T00:00:00+04:00". */
  from: string;
  /** Exclusive instant. */
  to: string;
}

export const MAX_WINDOW_DAYS = 366;

const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLocalDate(value: string | null | undefined): value is LocalDate {
  if (!value) return false;
  const m = LOCAL_DATE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** The calendar day of an instant in a zone. */
export function localDateOf(value: string | number | Date = Date.now(), timeZone = DEFAULT_TIME_ZONE): LocalDate {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(value));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Shift a calendar day by whole days. */
export function addDays(date: LocalDate, days: number): LocalDate {
  const m = LOCAL_DATE.exec(date);
  if (!m) throw new RangeError(`Not a YYYY-MM-DD date: ${date}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return d.toISOString().slice(0, 10);
}

/** Whole days from `a` to `b` (b − a). */
export function daysBetween(a: LocalDate, b: LocalDate): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** "+04:00" — the zone's UTC offset at a given instant. */
export function zoneOffset(timeZone = DEFAULT_TIME_ZONE, at: number | Date = Date.now()): string {
  if (timeZone === 'Asia/Dubai') return '+04:00';
  const name =
    new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(new Date(at)).find((p) => p.type === 'timeZoneName')
      ?.value ?? 'GMT';
  const m = /GMT([+-])(\d{1,2})(?::?(\d{2}))?/.exec(name);
  return m ? `${m[1]}${m[2].padStart(2, '0')}:${m[3] ?? '00'}` : '+00:00';
}

/** Local midnight of a calendar day as an ISO instant with offset: "2026-12-14T00:00:00+04:00". */
export function startOfLocalDay(date: LocalDate, timeZone = DEFAULT_TIME_ZONE): string {
  if (!isLocalDate(date)) throw new RangeError(`Not a YYYY-MM-DD date: ${date}`);
  // The offset of midnight itself; noon UTC of the same day is a safe probe for zones with DST changes at night.
  return `${date}T00:00:00${zoneOffset(timeZone, Date.parse(`${date}T12:00:00Z`))}`;
}

/** TimeWindow for local days `fromDate`..`toDateInclusive` (both included). */
export function regionWindow(fromDate: LocalDate, toDateInclusive: LocalDate, timeZone = DEFAULT_TIME_ZONE): TimeWindow {
  return { from: startOfLocalDay(fromDate, timeZone), to: startOfLocalDay(addDays(toDateInclusive, 1), timeZone) };
}

/** Why a custom range is not allowed, or null when it is fine. */
export function validateRange(fromDate: string, toDateInclusive: string): 'INVALID_DATE' | 'END_BEFORE_START' | 'TOO_LONG' | null {
  if (!isLocalDate(fromDate) || !isLocalDate(toDateInclusive)) return 'INVALID_DATE';
  const days = daysBetween(fromDate, toDateInclusive) + 1;
  if (days < 1) return 'END_BEFORE_START';
  if (days > MAX_WINDOW_DAYS) return 'TOO_LONG';
  return null;
}

export type PeriodPreset = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'lastMonth' | 'festival';

/** Start of the Liwa festival season used by the admin Impact page ("since 1 Dec 2026"). */
export const FESTIVAL_START: LocalDate = '2026-12-01';

export interface Period extends TimeWindow {
  preset: PeriodPreset | 'custom';
  /** First local day (inclusive). */
  fromDate: LocalDate;
  /** Last local day (inclusive). */
  toDate: LocalDate;
}

/** Preset periods, all in the region's calendar: "7d" = today and the 6 days before it. */
export function localPeriod(preset: PeriodPreset, timeZone = DEFAULT_TIME_ZONE, now: string | number | Date = Date.now()): Period {
  const today = localDateOf(now, timeZone);
  const [y, mo] = today.split('-').map(Number);
  const firstOf = (year: number, month: number) => new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);
  let fromDate: LocalDate;
  let toDate: LocalDate = today;
  switch (preset) {
    case 'today':
      fromDate = today;
      break;
    case 'yesterday':
      fromDate = toDate = addDays(today, -1);
      break;
    case '7d':
      fromDate = addDays(today, -6);
      break;
    case '30d':
      fromDate = addDays(today, -29);
      break;
    case 'month':
      fromDate = firstOf(y, mo);
      toDate = addDays(firstOf(mo === 12 ? y + 1 : y, mo === 12 ? 1 : mo + 1), -1);
      break;
    case 'lastMonth':
      fromDate = firstOf(mo === 1 ? y - 1 : y, mo === 1 ? 12 : mo - 1);
      toDate = addDays(firstOf(y, mo), -1);
      break;
    case 'festival':
      fromDate = FESTIVAL_START <= today ? FESTIVAL_START : today;
      break;
  }
  return { preset, fromDate, toDate, ...regionWindow(fromDate, toDate, timeZone) };
}

/** A custom period from two local dates (validate first with validateRange). */
export function customPeriod(fromDate: LocalDate, toDateInclusive: LocalDate, timeZone = DEFAULT_TIME_ZONE): Period {
  return { preset: 'custom', fromDate, toDate: toDateInclusive, ...regionWindow(fromDate, toDateInclusive, timeZone) };
}

/** Query-string values for a report call: `new URLSearchParams(windowQuery(p))` (encodes the "+" of the offset). */
export function windowQuery(w: TimeWindow): Record<'from' | 'to', string> {
  return { from: w.from, to: w.to };
}

/** "8 – 14 Dec 2026" style label for a period (inclusive days). */
export function formatPeriod(p: Pick<Period, 'fromDate' | 'toDate'>, locale: Locale = 'en'): string {
  const a = `${p.fromDate}T12:00:00Z`;
  const b = `${p.toDate}T12:00:00Z`;
  if (p.fromDate === p.toDate) return formatDate(b, locale, 'medium', 'UTC');
  return `${formatDate(a, locale, 'short', 'UTC')} – ${formatDate(b, locale, 'medium', 'UTC')}`;
}
