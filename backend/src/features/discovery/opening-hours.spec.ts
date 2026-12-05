import {
  BranchSchedule,
  HoursInterval,
  isOpenAt,
  isOpenThroughout,
  openWindowsForDate,
  parseExceptionIntervals,
  windowsBetween,
} from './opening-hours';
import { addDays, localDateOf, localTimeOf, parseLocalTime, weekdayOf, zonedTimeToUtc } from './time-zone';

const DUBAI = 'Asia/Dubai';

function everyDay(opensLocal: string, closesLocal: string, closesNextDay = false): HoursInterval[] {
  return [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opensLocal, closesLocal, closesNextDay }));
}

function schedule(over: Partial<BranchSchedule> = {}): BranchSchedule {
  return {
    branchId: 'b1',
    timezone: DUBAI,
    status: 'ACTIVE',
    kind: 'PERMANENT',
    validFrom: null,
    validUntil: null,
    hours: everyDay('09:00', '21:00'),
    exceptions: [],
    ...over,
  };
}

/** UTC instant for a Dubai (UTC+4, no DST) wall-clock time. */
const dubai = (localDate: string, hhmm: string) => new Date(`${localDate}T${hhmm}:00+04:00`);

describe('time-zone helpers', () => {
  it('derives local dates and weekdays in the branch timezone, not server time', () => {
    expect(localDateOf(new Date('2026-12-06T19:59:59Z'), DUBAI)).toBe('2026-12-06');
    expect(localDateOf(new Date('2026-12-06T20:00:00Z'), DUBAI)).toBe('2026-12-07');
    expect(localTimeOf(new Date('2026-12-06T20:05:00Z'), DUBAI)).toBe('00:05');
    expect(weekdayOf('2026-12-06')).toBe(0); // Sunday
    expect(weekdayOf('2026-12-12')).toBe(6); // Saturday
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('converts local wall-clock times to UTC including next-day minutes and DST zones', () => {
    expect(zonedTimeToUtc('2026-12-07', 18 * 60, DUBAI).toISOString()).toBe('2026-12-07T14:00:00.000Z');
    expect(zonedTimeToUtc('2026-12-07', 26 * 60, DUBAI).toISOString()).toBe('2026-12-07T22:00:00.000Z');
    expect(zonedTimeToUtc('2026-07-01', 12 * 60, 'Europe/London').toISOString()).toBe('2026-07-01T11:00:00.000Z');
    expect(zonedTimeToUtc('2026-01-15', 12 * 60, 'Europe/London').toISOString()).toBe('2026-01-15T12:00:00.000Z');
  });

  it('parses only well-formed local times', () => {
    expect(parseLocalTime('09:30')).toBe(570);
    expect(parseLocalTime('23:59:00')).toBe(1439);
    expect(parseLocalTime('24:00')).toBeNull();
    expect(parseLocalTime('9:30')).toBeNull();
  });
});

describe('opening hours', () => {
  it('evaluates ordinary hours with inclusive opening and exclusive closing instants', () => {
    const s = schedule();
    expect(isOpenAt(s, dubai('2026-12-07', '08:59'))).toBe(false);
    expect(isOpenAt(s, dubai('2026-12-07', '09:00'))).toBe(true);
    expect(isOpenAt(s, dubai('2026-12-07', '20:59'))).toBe(true);
    expect(isOpenAt(s, dubai('2026-12-07', '21:00'))).toBe(false);
    expect(openWindowsForDate(s, '2026-12-07')).toEqual([
      { opensAt: new Date('2026-12-07T05:00:00Z'), closesAt: new Date('2026-12-07T17:00:00Z') },
    ]);
  });

  it('handles overnight intervals across Dubai midnight (closes_next_day)', () => {
    const s = schedule({ hours: everyDay('18:00', '02:00', true) });
    expect(isOpenAt(s, dubai('2026-12-07', '17:59'))).toBe(false);
    expect(isOpenAt(s, dubai('2026-12-07', '18:00'))).toBe(true);
    expect(isOpenAt(s, dubai('2026-12-07', '23:59'))).toBe(true);
    expect(isOpenAt(s, dubai('2026-12-08', '00:00'))).toBe(true);
    expect(isOpenAt(s, dubai('2026-12-08', '01:59'))).toBe(true);
    expect(isOpenAt(s, dubai('2026-12-08', '02:00'))).toBe(false);
    expect(isOpenThroughout(s, dubai('2026-12-07', '23:30'), dubai('2026-12-08', '00:30'))).toBe(true);
    expect(isOpenThroughout(s, dubai('2026-12-08', '01:30'), dubai('2026-12-08', '02:30'))).toBe(false);
  });

  it('only opens overnight on the weekday the interval starts', () => {
    // Friday (5) only: 20:00 → 01:00 Saturday.
    const s = schedule({ hours: [{ weekday: 5, opensLocal: '20:00', closesLocal: '01:00', closesNextDay: true }] });
    expect(weekdayOf('2026-12-11')).toBe(5);
    expect(isOpenAt(s, dubai('2026-12-11', '21:00'))).toBe(true);
    expect(isOpenAt(s, dubai('2026-12-12', '00:30'))).toBe(true); // Saturday early morning, Friday's interval
    expect(isOpenAt(s, dubai('2026-12-12', '21:00'))).toBe(false); // Saturday evening: no interval
    expect(isOpenAt(s, dubai('2026-12-11', '00:30'))).toBe(false); // Thursday had no interval
  });

  it('applies local-date closures without cutting the previous evening short', () => {
    const s = schedule({
      hours: everyDay('18:00', '02:00', true),
      exceptions: [{ localDate: '2026-12-08', closed: true, intervals: [] }],
    });
    expect(isOpenAt(s, dubai('2026-12-08', '00:30'))).toBe(true); // opened on 12-07
    expect(isOpenAt(s, dubai('2026-12-08', '19:00'))).toBe(false);
    expect(isOpenAt(s, dubai('2026-12-09', '01:00'))).toBe(false); // nothing opened on the closed date
    expect(isOpenAt(s, dubai('2026-12-09', '19:00'))).toBe(true);
  });

  it('applies override intervals and treats an empty override as closed', () => {
    const s = schedule({
      exceptions: [
        { localDate: '2026-12-09', closed: false, intervals: [{ opensLocal: '10:00', closesLocal: '12:00', closesNextDay: false }] },
        { localDate: '2026-12-10', closed: false, intervals: [] },
        { localDate: '2026-12-11', closed: false, intervals: [{ opensLocal: '22:00', closesLocal: '03:00', closesNextDay: true }] },
      ],
    });
    expect(isOpenAt(s, dubai('2026-12-09', '09:30'))).toBe(false);
    expect(isOpenAt(s, dubai('2026-12-09', '11:00'))).toBe(true);
    expect(isOpenAt(s, dubai('2026-12-09', '19:00'))).toBe(false);
    expect(isOpenAt(s, dubai('2026-12-10', '12:00'))).toBe(false);
    expect(isOpenAt(s, dubai('2026-12-12', '02:30'))).toBe(true);
    expect(isOpenAt(s, dubai('2026-12-12', '03:00'))).toBe(false);
  });

  it('closes expired or not-yet-started temporary stalls and clips windows to validity', () => {
    const stall = schedule({
      kind: 'TEMPORARY',
      hours: everyDay('18:00', '02:00', true),
      validFrom: new Date('2026-12-07T15:00:00Z'), // 19:00 Dubai
      validUntil: new Date('2026-12-07T20:00:00Z'), // midnight Dubai
    });
    expect(isOpenAt(stall, dubai('2026-12-07', '18:30'))).toBe(false); // before validFrom
    expect(isOpenAt(stall, dubai('2026-12-07', '19:00'))).toBe(true);
    expect(isOpenAt(stall, dubai('2026-12-07', '23:59'))).toBe(true);
    expect(isOpenAt(stall, dubai('2026-12-08', '00:00'))).toBe(false); // expired mid-interval
    expect(openWindowsForDate(stall, '2026-12-07')).toEqual([
      { opensAt: new Date('2026-12-07T15:00:00Z'), closesAt: new Date('2026-12-07T20:00:00Z') },
    ]);
    expect(openWindowsForDate(stall, '2026-12-08')).toEqual([]);
    // BR-010: a temporary stall without an end date is never described as operating.
    expect(isOpenAt(schedule({ kind: 'TEMPORARY', validUntil: null }), dubai('2026-12-07', '12:00'))).toBe(false);
  });

  it('is closed for non-active branches, invalid timezones and malformed intervals', () => {
    expect(isOpenAt(schedule({ status: 'HIDDEN' }), dubai('2026-12-07', '12:00'))).toBe(false);
    expect(isOpenAt(schedule({ status: 'CLOSED' }), dubai('2026-12-07', '12:00'))).toBe(false);
    expect(isOpenAt(schedule({ timezone: 'Mars/Olympus' }), dubai('2026-12-07', '12:00'))).toBe(false);
    const malformed = schedule({ hours: everyDay('21:00', '09:00', false) });
    expect(isOpenAt(malformed, dubai('2026-12-07', '23:00'))).toBe(false);
    expect(isOpenAt(malformed, dubai('2026-12-07', '05:00'))).toBe(false);
  });

  it('merges adjacent windows and spans several days in windowsBetween', () => {
    const s = schedule({
      hours: [
        ...everyDay('09:00', '12:00'),
        ...everyDay('12:00', '15:00'),
      ],
    });
    const windows = windowsBetween(s, dubai('2026-12-07', '00:00'), dubai('2026-12-09', '00:00'));
    expect(windows).toEqual([
      { opensAt: dubai('2026-12-07', '09:00'), closesAt: dubai('2026-12-07', '15:00') },
      { opensAt: dubai('2026-12-08', '09:00'), closesAt: dubai('2026-12-08', '15:00') },
    ]);
    expect(isOpenThroughout(s, dubai('2026-12-07', '11:30'), dubai('2026-12-07', '12:30'))).toBe(true);
    expect(isOpenThroughout(s, dubai('2026-12-07', '14:30'), dubai('2026-12-07', '15:30'))).toBe(false);
  });

  it('parses stored exception intervals leniently but safely', () => {
    expect(
      parseExceptionIntervals([
        { opensLocal: '10:00', closesLocal: '12:00', closesNextDay: false },
        { opens_local: '20:00', closes_local: '01:00', closes_next_day: true },
        { opensLocal: 10 },
        'junk',
      ]),
    ).toEqual([
      { opensLocal: '10:00', closesLocal: '12:00', closesNextDay: false },
      { opensLocal: '20:00', closesLocal: '01:00', closesNextDay: true },
    ]);
    expect(parseExceptionIntervals(null)).toEqual([]);
  });
});
