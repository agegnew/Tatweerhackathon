import { describe, expect, it } from 'vitest';
import { checkHours, copyDayToAll, defaultDays, sameHours, toApi, toDays } from './hours';

describe('hours', () => {
  it('round-trips API hours, Monday first, with closed days', () => {
    const api = [
      { weekday: 0, opensLocal: '10:00', closesLocal: '14:00', closesNextDay: false },
      { weekday: 1, opensLocal: '09:00', closesLocal: '21:00', closesNextDay: false },
      { weekday: 5, opensLocal: '18:00', closesLocal: '02:00', closesNextDay: true },
    ];
    const days = toDays(api);
    expect(days.map((d) => d.weekday)).toEqual([1, 2, 3, 4, 5, 6, 0]);
    expect(days.find((d) => d.weekday === 2)?.closed).toBe(true);
    expect(sameHours(toApi(days), api)).toBe(true);
  });

  it('marks overnight hours and accepts them', () => {
    const days = defaultDays().map((d) => (d.weekday === 5 ? { ...d, ranges: [{ opens: '18:00', closes: '02:00' }] } : d));
    const api = toApi(days);
    expect(api.find((h) => h.weekday === 5)?.closesNextDay).toBe(true);
    expect(checkHours(days).byDay).toEqual({});
  });

  it('finds an overnight interval running into the next day', () => {
    const days = defaultDays().map((d) => (d.weekday === 5 ? { ...d, ranges: [{ opens: '18:00', closes: '10:00' }] } : d));
    // Friday 18:00 → Saturday 10:00 overlaps Saturday 09:00–21:00.
    expect(checkHours(days).byDay[6]).toBe('overlap');
  });

  it('finds Saturday night running into Sunday (week wrap)', () => {
    const days = defaultDays().map((d) => (d.weekday === 6 ? { ...d, ranges: [{ opens: '20:00', closes: '10:00' }] } : d));
    expect(checkHours(days).byDay[0]).toBe('overlap');
  });

  it('flags missing times and more than 30 intervals', () => {
    const many = defaultDays().map((d) => ({ ...d, ranges: Array.from({ length: 5 }, (_, i) => ({ opens: `0${i}:00`, closes: `0${i}:30` })) }));
    expect(checkHours(many).tooMany).toBe(true);
    const missing = defaultDays().map((d) => (d.weekday === 3 ? { ...d, ranges: [{ opens: '', closes: '12:00' }] } : d));
    expect(checkHours(missing).byDay[3]).toBe('missing');
  });

  it('copies one day to the whole week', () => {
    const days = copyDayToAll(
      defaultDays().map((d) => (d.weekday === 1 ? { ...d, ranges: [{ opens: '08:00', closes: '12:00' }] } : d)),
      1,
    );
    expect(days.every((d) => d.ranges[0].opens === '08:00')).toBe(true);
  });
});
