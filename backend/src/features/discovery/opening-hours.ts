import { addDays, isValidTimeZone, localDateOf, parseLocalTime, weekdayOf, zonedTimeToUtc } from './time-zone';

/** Recurring weekly interval (branch_hours). weekday: 0 = Sunday … 6 = Saturday. */
export interface HoursInterval {
  weekday: number;
  opensLocal: string;
  closesLocal: string;
  /** The interval ends on the following local date (overnight opening). */
  closesNextDay: boolean;
}

export interface ExceptionInterval {
  opensLocal: string;
  closesLocal: string;
  closesNextDay: boolean;
}

/** Local-date exception (branch_exceptions): a full closure or replacement intervals for that date. */
export interface DateException {
  localDate: string;
  closed: boolean;
  intervals: ExceptionInterval[];
}

export interface BranchSchedule {
  branchId: string;
  timezone: string;
  status: string;
  kind: string;
  validFrom: Date | null;
  validUntil: Date | null;
  hours: HoursInterval[];
  exceptions: DateException[];
}

/** A concrete open interval [opensAt, closesAt) in UTC. */
export interface OpenWindow {
  opensAt: Date;
  closesAt: Date;
}

const MINUTES_PER_DAY = 1440;
/** Upper bound on evaluated local dates per query (protects callers from unbounded ranges). */
const MAX_DAYS = 62;

/**
 * Intervals that START on `localDate`: a date exception replaces the weekly hours for that date
 * (closed → none; otherwise its own intervals, where an empty list also means closed). An overnight
 * interval belongs to the date it opens, so a closure on date D does not cut short the interval that
 * opened on D-1 and runs past midnight.
 */
function intervalsStartingOn(schedule: BranchSchedule, localDate: string): ExceptionInterval[] {
  const exception = schedule.exceptions.find((e) => e.localDate === localDate);
  if (exception) return exception.closed ? [] : exception.intervals;
  const weekday = weekdayOf(localDate);
  return schedule.hours.filter((h) => h.weekday === weekday);
}

/**
 * Whether the schedule can ever be open: branch ACTIVE, valid timezone, and a temporary stall has an end
 * date (BR-010: temporary stalls require dates; an undated stall is never described as operating).
 */
export function isSchedulable(schedule: BranchSchedule): boolean {
  if (schedule.status !== 'ACTIVE') return false;
  if (schedule.kind === 'TEMPORARY' && !schedule.validUntil) return false;
  return isValidTimeZone(schedule.timezone);
}

/**
 * Open windows that start on the branch-local calendar date, converted to UTC with the branch timezone
 * and clipped to the stall validity window [validFrom, validUntil). Sorted by opening time.
 */
export function openWindowsForDate(schedule: BranchSchedule, localDate: string): OpenWindow[] {
  if (!isSchedulable(schedule)) return [];
  const windows: OpenWindow[] = [];
  for (const interval of intervalsStartingOn(schedule, localDate)) {
    const open = parseLocalTime(interval.opensLocal);
    const close = parseLocalTime(interval.closesLocal);
    if (open === null || close === null) continue;
    const closeMinutes = interval.closesNextDay ? close + MINUTES_PER_DAY : close;
    // A same-day interval that does not move forward is malformed data, not an implicit overnight shift.
    if (closeMinutes <= open) continue;
    let opensAt = zonedTimeToUtc(localDate, open, schedule.timezone);
    let closesAt = zonedTimeToUtc(localDate, closeMinutes, schedule.timezone);
    if (schedule.validFrom && opensAt < schedule.validFrom) opensAt = schedule.validFrom;
    if (schedule.validUntil && closesAt > schedule.validUntil) closesAt = schedule.validUntil;
    if (closesAt > opensAt) windows.push({ opensAt, closesAt });
  }
  return windows.sort((a, b) => a.opensAt.getTime() - b.opensAt.getTime());
}

/**
 * Merged open windows overlapping [from, to). Includes intervals opened on the local date before `from`
 * (overnight spill-over). Adjacent or overlapping windows are merged. Ranges are capped at MAX_DAYS.
 */
export function windowsBetween(schedule: BranchSchedule, from: Date, to: Date): OpenWindow[] {
  if (!(to > from) || !isSchedulable(schedule)) return [];
  const first = addDays(localDateOf(from, schedule.timezone), -1);
  const last = localDateOf(to, schedule.timezone);
  const raw: OpenWindow[] = [];
  for (let d = first, i = 0; d <= last && i < MAX_DAYS; d = addDays(d, 1), i++) {
    for (const w of openWindowsForDate(schedule, d)) if (w.closesAt > from && w.opensAt < to) raw.push(w);
  }
  raw.sort((a, b) => a.opensAt.getTime() - b.opensAt.getTime());
  const merged: OpenWindow[] = [];
  for (const w of raw) {
    const prev = merged[merged.length - 1];
    if (prev && w.opensAt <= prev.closesAt) {
      if (w.closesAt > prev.closesAt) prev.closesAt = w.closesAt;
    } else {
      merged.push({ opensAt: new Date(w.opensAt), closesAt: new Date(w.closesAt) });
    }
  }
  return merged;
}

/** Whether the branch is open at `instant` (respects timezone, overnight intervals, exceptions, validity). */
export function isOpenAt(schedule: BranchSchedule, instant: Date): boolean {
  if (!isSchedulable(schedule)) return false;
  const today = localDateOf(instant, schedule.timezone);
  for (const date of [addDays(today, -1), today]) {
    for (const w of openWindowsForDate(schedule, date)) if (w.opensAt <= instant && instant < w.closesAt) return true;
  }
  return false;
}

/** Whether the branch stays open for the whole interval [from, to] (e.g. a planned visit). */
export function isOpenThroughout(schedule: BranchSchedule, from: Date, to: Date): boolean {
  if (!(to > from)) return isOpenAt(schedule, from);
  return windowsBetween(schedule, from, to).some((w) => w.opensAt <= from && w.closesAt >= to);
}

/** Lenient parsing of exception intervals stored as jsonb (camelCase API shape or snake_case). */
export function parseExceptionIntervals(value: unknown): ExceptionInterval[] {
  if (!Array.isArray(value)) return [];
  const out: ExceptionInterval[] = [];
  for (const item of value.slice(0, 30)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const opens = r.opensLocal ?? r.opens_local;
    const closes = r.closesLocal ?? r.closes_local;
    const nextDay = r.closesNextDay ?? r.closes_next_day;
    if (typeof opens !== 'string' || typeof closes !== 'string') continue;
    out.push({ opensLocal: opens, closesLocal: closes, closesNextDay: nextDay === true });
  }
  return out;
}
