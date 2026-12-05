import { addDays, isOpenAt, isValidTimezone, localParts, validateDayIntervals, validateWeeklyHours, WeeklyInterval } from './hours';

describe('branch hours (timezone-aware local intervals)', () => {
  // 2026-12-06 is a Sunday. 10:30 UTC = 14:30 in Asia/Dubai (UTC+4).
  const at = (iso: string) => new Date(iso);
  const base = { timezone: 'Asia/Dubai', status: 'ACTIVE', exceptions: [] as never[] };

  it('computes local date, weekday and minute in the branch timezone', () => {
    expect(localParts(at('2026-12-06T10:30:00Z'), 'Asia/Dubai')).toEqual({ date: '2026-12-06', weekday: 0, minute: 14 * 60 + 30 });
    // 22:00 UTC Saturday is already Sunday 02:00 in Dubai.
    expect(localParts(at('2026-12-05T22:00:00Z'), 'Asia/Dubai')).toEqual({ date: '2026-12-06', weekday: 0, minute: 120 });
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(isValidTimezone('Asia/Dubai')).toBe(true);
    expect(isValidTimezone('Mars/Olympus')).toBe(false);
  });

  it('opens within a same-day interval in local time, not server/UTC time', () => {
    const hours: WeeklyInterval[] = [{ weekday: 0, opensLocal: '09:00', closesLocal: '17:00', closesNextDay: false }];
    expect(isOpenAt({ ...base, hours, now: at('2026-12-06T10:30:00Z') })).toBe(true); // 14:30 local
    expect(isOpenAt({ ...base, hours, now: at('2026-12-06T04:30:00Z') })).toBe(false); // 08:30 local
    expect(isOpenAt({ ...base, hours, now: at('2026-12-06T13:00:00Z') })).toBe(false); // 17:00 local (exclusive)
    expect(isOpenAt({ ...base, timezone: 'UTC', hours, now: at('2026-12-06T10:30:00Z') })).toBe(true);
    expect(isOpenAt({ ...base, timezone: 'UTC', hours, now: at('2026-12-06T08:30:00Z') })).toBe(false); // 08:30 UTC
  });

  it('handles overnight intervals across the local midnight', () => {
    // Saturday 18:00 → Sunday 02:00 local.
    const hours: WeeklyInterval[] = [{ weekday: 6, opensLocal: '18:00', closesLocal: '02:00', closesNextDay: true }];
    expect(isOpenAt({ ...base, hours, now: at('2026-12-05T15:00:00Z') })).toBe(true); // Sat 19:00
    expect(isOpenAt({ ...base, hours, now: at('2026-12-05T21:30:00Z') })).toBe(true); // Sun 01:30
    expect(isOpenAt({ ...base, hours, now: at('2026-12-05T22:00:00Z') })).toBe(false); // Sun 02:00
  });

  it('applies local-date exceptions (closure and override intervals)', () => {
    const hours: WeeklyInterval[] = [{ weekday: 0, opensLocal: '09:00', closesLocal: '17:00', closesNextDay: false }];
    const now = at('2026-12-06T10:30:00Z');
    expect(isOpenAt({ ...base, hours, now, exceptions: [{ localDate: '2026-12-06', closed: true, intervals: [] }] })).toBe(false);
    const override = [{ localDate: '2026-12-06', closed: false, intervals: [{ opensLocal: '14:00', closesLocal: '15:00', closesNextDay: false }] }];
    expect(isOpenAt({ ...base, hours, now, exceptions: override })).toBe(true);
    expect(isOpenAt({ ...base, hours, now: at('2026-12-06T06:00:00Z'), exceptions: override })).toBe(false); // 10:00 local
    // A closure on the next day does not cut the previous evening's overnight tail.
    const overnight: WeeklyInterval[] = [{ weekday: 6, opensLocal: '20:00', closesLocal: '03:00', closesNextDay: true }];
    expect(
      isOpenAt({ ...base, hours: overnight, now: at('2026-12-05T22:00:00Z'), exceptions: [{ localDate: '2026-12-06', closed: true, intervals: [] }] }),
    ).toBe(true);
  });

  it('respects status and validity window (expired temporary stalls are never open)', () => {
    const hours: WeeklyInterval[] = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opensLocal: '00:00', closesLocal: '00:00', closesNextDay: true }));
    const now = at('2026-12-06T10:30:00Z');
    expect(isOpenAt({ ...base, hours, now })).toBe(true);
    expect(isOpenAt({ ...base, hours, now, status: 'HIDDEN' })).toBe(false);
    expect(isOpenAt({ ...base, hours, now, validUntil: at('2026-12-06T10:00:00Z') })).toBe(false);
    expect(isOpenAt({ ...base, hours, now, validFrom: at('2026-12-07T00:00:00Z') })).toBe(false);
  });

  it('rejects malformed or overlapping intervals', () => {
    expect(validateWeeklyHours([{ weekday: 1, opensLocal: '10:00', closesLocal: '09:00', closesNextDay: false }])).toHaveLength(1);
    expect(validateWeeklyHours([{ weekday: 1, opensLocal: '10:00', closesLocal: '11:00', closesNextDay: true }])).toHaveLength(1);
    expect(
      validateWeeklyHours([
        { weekday: 1, opensLocal: '09:00', closesLocal: '12:00', closesNextDay: false },
        { weekday: 1, opensLocal: '11:00', closesLocal: '13:00', closesNextDay: false },
      ]),
    ).toEqual([expect.objectContaining({ code: 'overlapping_interval' })]);
    // Saturday overnight wraps into Sunday morning.
    expect(
      validateWeeklyHours([
        { weekday: 6, opensLocal: '22:00', closesLocal: '03:00', closesNextDay: true },
        { weekday: 0, opensLocal: '02:00', closesLocal: '05:00', closesNextDay: false },
      ]),
    ).toHaveLength(1);
    expect(
      validateWeeklyHours([
        { weekday: 1, opensLocal: '09:00', closesLocal: '12:00', closesNextDay: false },
        { weekday: 1, opensLocal: '16:00', closesLocal: '01:00', closesNextDay: true },
        { weekday: 2, opensLocal: '09:00', closesLocal: '12:00', closesNextDay: false },
      ]),
    ).toEqual([]);
    expect(
      validateDayIntervals([
        { opensLocal: '09:00', closesLocal: '12:00', closesNextDay: false },
        { opensLocal: '11:59', closesLocal: '13:00', closesNextDay: false },
      ]),
    ).toHaveLength(1);
  });
});
