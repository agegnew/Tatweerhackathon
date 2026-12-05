import type { ErrorDetail } from '../../core/http/errors';

/**
 * Branch opening hours are recurring LOCAL intervals in the branch's IANA timezone (BR-003, 11 §3
 * branch_hours). Weekday 0 = Sunday … 6 = Saturday (JavaScript getDay / PostgreSQL DOW). An overnight
 * interval is explicit: `closesNextDay: true` with `closesLocal <= opensLocal` (e.g. 18:00→02:00);
 * it belongs to the day it opens. Local-date exceptions replace that day's own intervals.
 */
export interface WeeklyInterval {
  weekday: number;
  opensLocal: string;
  closesLocal: string;
  closesNextDay: boolean;
}

export interface DayInterval {
  opensLocal: string;
  closesLocal: string;
  closesNextDay: boolean;
}

export interface DateException {
  localDate: string;
  closed: boolean;
  intervals: DayInterval[];
}

export const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const DAY = 1440;
const WEEK = 7 * DAY;

export function minutes(hhmm: string): number {
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
}

export function isValidTimezone(tz: string): boolean {
  if (!tz || tz.length > 100) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function intervalShapeError(i: DayInterval, field: string): ErrorDetail | null {
  const o = minutes(i.opensLocal);
  const c = minutes(i.closesLocal);
  if (!i.closesNextDay && c <= o) {
    return { field, code: 'invalid_interval', message: 'closesLocal must be after opensLocal (set closesNextDay for overnight hours)' };
  }
  if (i.closesNextDay && c > o) {
    return { field, code: 'invalid_interval', message: 'An overnight interval cannot exceed 24 hours' };
  }
  return null;
}

/** Splits [start, end) on a circular timeline of `period` minutes into non-wrapping segments. */
function segments(start: number, end: number, period: number): Array<[number, number]> {
  if (end <= period) return [[start, end]];
  return [
    [start, period],
    [0, end - period],
  ];
}

function overlaps(a: Array<[number, number]>, b: Array<[number, number]>): boolean {
  return a.some(([s1, e1]) => b.some(([s2, e2]) => s1 < e2 && s2 < e1));
}

/** Validates weekly hours: well-formed intervals and no overlap anywhere in the week (overnight included). */
export function validateWeeklyHours(hours: WeeklyInterval[]): ErrorDetail[] {
  const errors: ErrorDetail[] = [];
  const segs: Array<Array<[number, number]>> = [];
  hours.forEach((h, idx) => {
    const err = intervalShapeError(h, `hours.${idx}`);
    if (err) {
      errors.push(err);
      segs.push([]);
      return;
    }
    const start = h.weekday * DAY + minutes(h.opensLocal);
    const end = h.weekday * DAY + minutes(h.closesLocal) + (h.closesNextDay ? DAY : 0);
    segs.push(segments(start, end, WEEK));
  });
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      if (overlaps(segs[i], segs[j])) {
        errors.push({ field: `hours.${j}`, code: 'overlapping_interval', message: `Overlaps hours.${i}` });
      }
    }
  }
  return errors;
}

/** Validates the open intervals of one local date (an exception override). */
export function validateDayIntervals(intervals: DayInterval[]): ErrorDetail[] {
  const errors: ErrorDetail[] = [];
  const segs: Array<Array<[number, number]>> = [];
  intervals.forEach((i, idx) => {
    const err = intervalShapeError(i, `intervals.${idx}`);
    if (err) {
      errors.push(err);
      segs.push([]);
      return;
    }
    segs.push([[minutes(i.opensLocal), minutes(i.closesLocal) + (i.closesNextDay ? DAY : 0)]]);
  });
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      if (overlaps(segs[i], segs[j])) errors.push({ field: `intervals.${j}`, code: 'overlapping_interval', message: `Overlaps intervals.${i}` });
    }
  }
  return errors;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Local calendar date, weekday and minute-of-day of an instant in a timezone. */
export function localParts(instant: Date, timezone: string): { date: string; weekday: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    weekday: WEEKDAYS[get('weekday')],
    minute: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

/** Adds days to a 'YYYY-MM-DD' calendar date (pure calendar arithmetic, no timezone). */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export interface OpenStateInput {
  now: Date;
  timezone: string;
  status: string;
  validFrom?: Date | null;
  validUntil?: Date | null;
  hours: WeeklyInterval[];
  exceptions: DateException[];
}

/** Whether a branch is currently operating: ACTIVE, inside its validity window and inside an open interval. */
export function isOpenAt(input: OpenStateInput): boolean {
  if (input.status !== 'ACTIVE') return false;
  const t = input.now.getTime();
  if (input.validFrom && t < input.validFrom.getTime()) return false;
  if (input.validUntil && t >= input.validUntil.getTime()) return false;

  const today = localParts(input.now, input.timezone);
  const yesterdayDate = addDays(today.date, -1);
  const yesterdayWeekday = (today.weekday + 6) % 7;
  const intervalsFor = (date: string, weekday: number): DayInterval[] => {
    const ex = input.exceptions.find((e) => e.localDate === date);
    if (ex) return ex.closed ? [] : ex.intervals;
    return input.hours.filter((h) => h.weekday === weekday);
  };
  const m = today.minute;
  const openToday = intervalsFor(today.date, today.weekday).some((i) => {
    const o = minutes(i.opensLocal);
    return i.closesNextDay ? m >= o : m >= o && m < minutes(i.closesLocal);
  });
  if (openToday) return true;
  return intervalsFor(yesterdayDate, yesterdayWeekday).some((i) => i.closesNextDay && m < minutes(i.closesLocal));
}
