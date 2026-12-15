'use client';

// Dates in the region's time zone with an explicit zone label ("Sat 26 Dec, 4:00 pm (UAE time)"), relative ages, and
// conversion of local date + time inputs to the ISO-with-offset instants the API requires (a naive time is rejected).
import { useMemo } from 'react';
import { useLocale, useT } from '@liwa/i18n';
import { formatRelative, LOCALE_TAGS, localDateOf, zoneOffset, type DateInput, type Locale } from '@liwa/utils';
import { useRegion } from './region';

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

const valid = (v: DateInput | null | undefined): v is DateInput => v !== null && v !== undefined && v !== '' && !Number.isNaN(new Date(v).getTime());

/** "Sat 26 Dec, 4:00 pm" in the zone (no zone label). */
export function formatWhen(value: DateInput | null | undefined, locale: Locale, timeZone: string, withYear = false): string {
  if (!valid(value)) return '';
  return dtf(LOCALE_TAGS[locale].date, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: withYear ? 'numeric' : undefined,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone,
  }).format(new Date(value));
}

/** "Sat 26 Dec" in the zone. */
export function formatDay(value: DateInput | null | undefined, locale: Locale, timeZone: string, withYear = false): string {
  if (!valid(value)) return '';
  return dtf(LOCALE_TAGS[locale].date, { weekday: 'short', day: 'numeric', month: 'short', year: withYear ? 'numeric' : undefined, timeZone }).format(
    new Date(value),
  );
}

/** "4:00 pm" in the zone. */
export function formatClockTime(value: DateInput | null | undefined, locale: Locale, timeZone: string): string {
  if (!valid(value)) return '';
  return dtf(LOCALE_TAGS[locale].date, { hour: 'numeric', minute: '2-digit', hour12: true, timeZone }).format(new Date(value));
}

/** Local calendar date and wall time of an instant in a zone: { date: '2027-01-08', time: '16:00' }. */
export function zonedParts(value: DateInput, timeZone: string): { date: string; time: string } {
  const d = new Date(value);
  const time = dtf('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(d);
  return { date: localDateOf(d, timeZone), time: time.replace(/^24/, '00') };
}

/** Local date + wall time in a zone → "2027-01-08T16:00:00+04:00" (Asia/Dubai is +04:00 all year). */
export function toZonedIso(date: string, time: string, timeZone: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const offset = zoneOffset(timeZone, Date.parse(`${date}T12:00:00Z`));
  const iso = `${date}T${time}:00${offset}`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

/** Zone-aware formatters for the current region and language. */
export function useWhen() {
  const { locale } = useLocale();
  const { zone } = useRegion();
  const t = useT();
  return useMemo(() => {
    const zoneLabel = zone === 'Asia/Dubai' ? t('time.uae') : zone;
    return {
      locale,
      zone,
      zoneLabel,
      /** "Sat 26 Dec, 4:00 pm" */
      when: (v: DateInput | null | undefined, withYear = false) => formatWhen(v, locale, zone, withYear),
      /** "Sat 26 Dec, 4:00 pm (UAE time)" */
      whenZoned: (v: DateInput | null | undefined, withYear = false) => (valid(v) ? `${formatWhen(v, locale, zone, withYear)} (${zoneLabel})` : ''),
      day: (v: DateInput | null | undefined, withYear = false) => formatDay(v, locale, zone, withYear),
      clock: (v: DateInput | null | undefined) => formatClockTime(v, locale, zone),
      /** "Fri 15 Jan, 4:00 pm – Sun 17 Jan, 10:00 pm (UAE time)"; the second day is dropped when it is the same day. */
      range: (from: DateInput, to: DateInput) => {
        if (!valid(from) || !valid(to)) return '';
        const sameDay = localDateOf(new Date(from), zone) === localDateOf(new Date(to), zone);
        const end = sameDay ? formatClockTime(to, locale, zone) : formatWhen(to, locale, zone);
        return `${formatWhen(from, locale, zone)} – ${end} (${zoneLabel})`;
      },
      relative: (v: DateInput | null | undefined) => (valid(v) ? formatRelative(v, locale) : ''),
    };
  }, [locale, zone, t]);
}

/** <time> with the relative age as text and the absolute zoned time as the tooltip. */
export function isoOf(v: DateInput): string {
  return new Date(v).toISOString();
}
