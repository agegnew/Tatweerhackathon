// UAE wall-clock helpers for the engage composers (biz-engage §11.1). Asia/Dubai is UTC+4 all year (no DST), so a
// `<input type="datetime-local">` value "YYYY-MM-DDTHH:mm" is read as UAE time and sent as "…:00+04:00", whatever the
// device's own time zone. Quick chips ("Today only", "Until sunset") are computed from the Dubai clock, never the
// device clock. Pure functions: unit-tested in dates.test.ts.

const OFFSET_MS = 4 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** An ISO instant (or epoch ms) → the UAE `datetime-local` value ("2027-01-10T07:00"). Empty for an invalid value. */
export function isoToUaeInput(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const ms = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + OFFSET_MS).toISOString().slice(0, 16);
}

/** A UAE `datetime-local` value → epoch ms, or null when it is not a complete, real date-time. */
export function uaeInputToMs(value: string | null | undefined): number | null {
  const m = value ? INPUT.exec(value) : null;
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const ms = Date.UTC(y, mo - 1, d, h, mi) - OFFSET_MS;
  // Reject 31 Feb and friends (Date.UTC rolls them over).
  return isoToUaeInput(ms) === value ? ms : null;
}

/** A UAE `datetime-local` value → the ISO string the API wants ("2027-01-10T07:00:00+04:00"), or null. */
export function uaeInputToIso(value: string | null | undefined): string | null {
  return uaeInputToMs(value) === null ? null : `${value}:00+04:00`;
}

/** Wall-clock parts of an instant in the UAE (weekday 0 = Sunday). */
export function uaeParts(ms: number): { y: number; mo: number; d: number; h: number; mi: number; weekday: number } {
  const t = new Date(ms + OFFSET_MS);
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours(), mi: t.getUTCMinutes(), weekday: t.getUTCDay() };
}

/** The instant at `hh:mm` UAE time, `dayOffset` days after the UAE date of `ms`. */
export function uaeAt(ms: number, dayOffset: number, hh: number, mm: number): number {
  const p = uaeParts(ms);
  return Date.UTC(p.y, p.mo - 1, p.d + dayOffset, hh, mm) - OFFSET_MS;
}

/** Next quarter hour at or after `ms` (seconds dropped): 10:02 → 10:15, 10:15 → 10:15. */
export function roundUpQuarter(ms: number): number {
  const step = 15 * 60 * 1000;
  const minute = Math.floor(ms / 60_000) * 60_000;
  return Math.ceil(minute / step) * step;
}

export interface Window {
  start: string;
  end: string;
}

export type OfferPreset = 'today' | 'weekend' | 'days7' | 'days30';
export type PostPreset = 'sunset' | 'midnight' | 'days3' | 'days7';

/** Default offer window: start now (next quarter hour), end in 7 days at 22:00. */
export function defaultOfferWindow(now: number): Window {
  return offerPreset('days7', now);
}

/** Offer quick chips. "This weekend" is Saturday and Sunday (the UAE weekend). */
export function offerPreset(preset: OfferPreset, now: number): Window {
  const start = roundUpQuarter(now);
  const startInput = isoToUaeInput(start);
  if (preset === 'today') {
    let end = uaeAt(now, 0, 23, 59);
    if (end <= start) end = uaeAt(now, 1, 23, 59);
    return { start: startInput, end: isoToUaeInput(end) };
  }
  if (preset === 'weekend') {
    const { weekday } = uaeParts(now);
    // Saturday (6) or Sunday (0): from now until Sunday night. Otherwise the coming Saturday 00:00 → Sunday 23:59.
    if (weekday === 6 || weekday === 0) {
      const toSunday = weekday === 6 ? 1 : 0;
      return { start: startInput, end: isoToUaeInput(uaeAt(now, toSunday, 23, 59)) };
    }
    const toSaturday = 6 - weekday;
    return { start: isoToUaeInput(uaeAt(now, toSaturday, 0, 0)), end: isoToUaeInput(uaeAt(now, toSaturday + 1, 23, 59)) };
  }
  const days = preset === 'days7' ? 7 : 30;
  return { start: startInput, end: isoToUaeInput(uaeAt(now, days, 22, 0)) };
}

/** Post end-time chips: "Until sunset" (18:00 today), "Until midnight", "3 days", "7 days". Null when it has passed. */
export function postPresetEnd(preset: PostPreset, now: number): string | null {
  if (preset === 'sunset') {
    const end = uaeAt(now, 0, 18, 0);
    return end - now >= 15 * 60 * 1000 ? isoToUaeInput(end) : null;
  }
  if (preset === 'midnight') return isoToUaeInput(uaeAt(now, 0, 23, 59));
  return isoToUaeInput(uaeAt(now, preset === 'days3' ? 3 : 7, 22, 0));
}

/** Days between two instants (fractional), for "at most N days" checks. */
export function spanDays(startMs: number, endMs: number): number {
  return (endMs - startMs) / DAY_MS;
}

export const DAY = DAY_MS;
