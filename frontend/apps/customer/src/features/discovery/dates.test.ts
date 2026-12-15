import { describe, expect, it } from 'vitest';
import { clockTime, dayDiff, liwaDay, timeRange, untilParts, weekdayDate } from './dates';

// Every space Intl may use (thin, narrow no-break) read as a plain space.
const plain = (s: string) => s.replace(/\s/g, ' ');

describe('UAE dates', () => {
  it('uses the UAE calendar date whatever the device timezone', () => {
    // 20:30 UTC on the 25th is 00:30 on the 26th in the UAE.
    expect(liwaDay('2026-12-25T20:30:00Z')).toBe('2026-12-26');
    expect(liwaDay('2026-12-25T19:59:00Z')).toBe('2026-12-25');
    expect(weekdayDate('2026-12-25T20:30:00Z', 'en')).toBe('Sat 26 Dec');
  });

  it('counts whole UAE days', () => {
    expect(dayDiff('2026-12-25T10:00:00Z', '2026-12-25T19:59:00Z')).toBe(0);
    expect(dayDiff('2026-12-25T10:00:00Z', '2026-12-25T20:30:00Z')).toBe(1);
    expect(dayDiff('2026-12-25T10:00:00Z', '2027-01-01T10:00:00Z')).toBe(7);
  });

  it('words a same-day range as times and a longer one as dates', () => {
    expect(plain(timeRange('2026-12-26T12:00:00Z', '2026-12-26T14:00:00Z', 'en'))).toMatch(/^4:00 ?– ?6:00 PM$/);
    expect(plain(timeRange('2027-01-15T12:00:00Z', '2027-01-17T18:00:00Z', 'en'))).toMatch(/^15 ?– ?17 Jan$/);
  });

  it('says today, tomorrow or a date for an end time', () => {
    const now = '2026-12-26T10:00:00Z';
    expect(untilParts('2026-12-26T19:59:00Z', now, 'en')).toEqual({ kind: 'today', time: expect.stringMatching(/11:59\sPM/) });
    expect(untilParts('2026-12-26T20:30:00Z', now, 'en').kind).toBe('tomorrow');
    expect(untilParts('2026-12-31T19:59:00Z', now, 'en')).toEqual({ kind: 'later', date: 'Thu 31 Dec' });
  });

  it('keeps Latin digits in Arabic', () => {
    expect(clockTime('2026-12-26T12:00:00Z', 'ar')).not.toMatch(/[٠-٩]/);
    expect(weekdayDate('2026-12-26T12:00:00Z', 'ar')).toMatch(/26/);
  });
});
