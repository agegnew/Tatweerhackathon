// Opening hours in the editor and as the API wants them. Pure functions, unit-tested; they mirror the backend rules
// (backend/src/features/businesses/hours.ts) so mistakes show next to the day before anything is sent:
//   - weekday 0 = Sunday … 6 = Saturday; the editor lists Monday first;
//   - closes <= opens means "closes after midnight" (closesNextDay), at most 24 hours;
//   - at most 30 intervals in the week, none overlapping anywhere in the week (overnight included).

export interface ApiInterval {
  weekday: number;
  opensLocal: string;
  closesLocal: string;
  closesNextDay: boolean;
}

export interface TimeRange {
  opens: string;
  closes: string;
}

export interface DayHours {
  weekday: number;
  closed: boolean;
  ranges: TimeRange[];
}

/** Monday first, as people in the region read a week on a shop sign. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
export const MAX_INTERVALS = 30;

const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const DAY = 1440;
const WEEK = 7 * DAY;

export function minutes(hhmm: string): number {
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
}

export function isOvernight(r: TimeRange): boolean {
  return HHMM.test(r.opens) && HHMM.test(r.closes) && minutes(r.closes) <= minutes(r.opens);
}

/** API hours → seven editor rows (Monday first). A day without intervals is closed. */
export function toDays(hours: readonly ApiInterval[] | null | undefined): DayHours[] {
  return WEEK_ORDER.map((weekday) => {
    const ranges = (hours ?? [])
      .filter((h) => h.weekday === weekday)
      .sort((a, b) => minutes(a.opensLocal) - minutes(b.opensLocal))
      .map((h) => ({ opens: h.opensLocal, closes: h.closesLocal }));
    return { weekday, closed: ranges.length === 0, ranges: ranges.length ? ranges : [{ opens: '09:00', closes: '21:00' }] };
  });
}

/** Editor rows → API hours (closed days send nothing). */
export function toApi(days: readonly DayHours[]): ApiInterval[] {
  return days.flatMap((d) =>
    d.closed
      ? []
      : d.ranges.map((r) => ({ weekday: d.weekday, opensLocal: r.opens, closesLocal: r.closes, closesNextDay: minutes(r.closes) <= minutes(r.opens) })),
  );
}

export function defaultDays(): DayHours[] {
  return WEEK_ORDER.map((weekday) => ({ weekday, closed: false, ranges: [{ opens: '09:00', closes: '21:00' }] }));
}

export type HoursProblem = 'missing' | 'overlap' | 'tooMany';

/** Problems per weekday (the first one found), plus a week-level `tooMany`. */
export function checkHours(days: readonly DayHours[]): { byDay: Partial<Record<number, HoursProblem>>; tooMany: boolean } {
  const byDay: Partial<Record<number, HoursProblem>> = {};
  const open = days.filter((d) => !d.closed);
  const total = open.reduce((n, d) => n + d.ranges.length, 0);
  const segs: Array<{ weekday: number; parts: Array<[number, number]> }> = [];
  for (const d of open) {
    for (const r of d.ranges) {
      if (!HHMM.test(r.opens) || !HHMM.test(r.closes)) {
        byDay[d.weekday] ??= 'missing';
        continue;
      }
      const start = d.weekday * DAY + minutes(r.opens);
      const end = d.weekday * DAY + minutes(r.closes) + (minutes(r.closes) <= minutes(r.opens) ? DAY : 0);
      segs.push({ weekday: d.weekday, parts: end <= WEEK ? [[start, end]] : [[start, WEEK], [0, end - WEEK]] });
    }
  }
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const hit = segs[i].parts.some(([s1, e1]) => segs[j].parts.some(([s2, e2]) => s1 < e2 && s2 < e1));
      if (hit) {
        byDay[segs[j].weekday] ??= 'overlap';
        byDay[segs[i].weekday] ??= 'overlap';
      }
    }
  }
  return { byDay, tooMany: total > MAX_INTERVALS };
}

export function copyDayToAll(days: readonly DayHours[], weekday: number): DayHours[] {
  const source = days.find((d) => d.weekday === weekday);
  if (!source) return [...days];
  return days.map((d) => ({ weekday: d.weekday, closed: source.closed, ranges: source.ranges.map((r) => ({ ...r })) }));
}

/** One line per day for summaries ("09:00–21:00", "Closed"); `closedLabel` comes from the dictionary. */
export function dayLine(d: DayHours, closedLabel: string, format: (hhmm: string) => string = (x) => x): string {
  if (d.closed) return closedLabel;
  return d.ranges.map((r) => `${format(r.opens)}–${format(r.closes)}`).join(', ');
}

/** The same days and times (used by the conflict sheet and the dirty check). */
export function sameHours(a: readonly ApiInterval[], b: readonly ApiInterval[]): boolean {
  const key = (h: ApiInterval) => `${h.weekday}|${h.opensLocal}|${h.closesLocal}|${h.closesNextDay}`;
  const x = a.map(key).sort();
  const y = b.map(key).sort();
  return x.length === y.length && x.every((k, i) => k === y[i]);
}
