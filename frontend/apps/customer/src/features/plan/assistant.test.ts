import { describe, expect, it } from 'vitest';
import { describeUnderstood, humanize, refreshRequest, requestFromUnderstood, toUnderstood } from './assistant';
import { plannerInterests, understand } from './understand';

// 17:41 in Liwa (UTC+4) on 14 Dec 2026.
const NOW = new Date('2026-12-14T13:41:35Z');

describe('describeUnderstood (Adjust)', () => {
  it('writes the example from the spec', () => {
    const u = { startsAt: NOW.toISOString(), availableMinutes: 120, interests: ['coffee', 'crafts'], budgetMinor: 10000, travelMode: 'DRIVING' as const };
    expect(describeUnderstood(u, NOW)).toBe('2 hours, coffee and crafts, under AED 100');
  });

  it('is read back by the local parser as the same plan', () => {
    const u = {
      startsAt: '2026-12-14T15:00:00Z', // 19:00 Liwa, later today
      availableMinutes: 90,
      interests: ['DATES_AND_HONEY', 'coffee'],
      budgetMinor: 5000,
      travelMode: 'WALKING' as const,
    };
    const sentence = describeUnderstood(u, NOW);
    expect(sentence).toBe('90 minutes, from 7:00 pm, dates and honey and coffee, under AED 50, on foot');
    const back = understand(sentence, NOW);
    expect(back.minutes).toBe(90);
    expect(back.startsAt.toISOString()).toBe('2026-12-14T15:00:00.000Z');
    expect(back.budgetMinor).toBe(5000);
    expect(back.walking).toBe(true);
    expect(back.interests.map((i) => i.label)).toEqual(['Honey', 'Dates', 'Coffee']);
  });

  it('says tomorrow for a start on the next Liwa day, and leaves out later days', () => {
    const tomorrow = { startsAt: '2026-12-15T06:00:00Z', availableMinutes: 60, interests: [], travelMode: 'DRIVING' as const };
    const sentence = describeUnderstood(tomorrow, NOW);
    expect(sentence).toBe('1 hour, tomorrow from 10:00 am');
    expect(understand(sentence, NOW).startsAt.toISOString()).toBe('2026-12-15T06:00:00.000Z');
    expect(describeUnderstood({ ...tomorrow, startsAt: '2026-12-18T06:00:00Z' }, NOW)).toBe('1 hour');
  });

  it('leaves out a start that is now or in the past', () => {
    expect(describeUnderstood({ startsAt: NOW.toISOString(), availableMinutes: 30, interests: ['honey'], travelMode: 'DRIVING' }, NOW)).toBe('30 minutes, honey');
  });
});

describe('toUnderstood', () => {
  it('shows the AI reading in the chips, matching the planner words', () => {
    const und = toUnderstood({ startsAt: NOW.toISOString(), availableMinutes: 120, interests: ['coffee', 'crafts'], budgetMinor: 10000, travelMode: 'DRIVING' }, NOW);
    expect(und.minutesStated).toBe(true);
    expect(und.startStated).toBe(false);
    expect(und.interests).toEqual([
      { label: 'Coffee', terms: ['coffee'], supported: true },
      { label: 'Crafts', terms: ['crafts'], supported: true },
    ]);
    expect(plannerInterests(und)).toEqual(['coffee', 'crafts']);
    expect(humanize('HERITAGE_POTTERY_AND_PRINTS')).toBe('Heritage pottery and prints');
  });
});

describe('requests without the AI', () => {
  const u = { startsAt: '2026-12-14T13:40:00Z', availableMinutes: 120, interests: ['coffee'], budgetMinor: 10000, travelMode: 'DRIVING' as const };
  const start = { lat: 23.1386, lng: 53.7872 };

  it('never starts in the past', () => {
    const body = requestFromUnderstood(u, 'region', start, { interests: [] }, NOW.getTime());
    expect(body).toEqual({
      regionId: 'region',
      start: { latitude: 23.1386, longitude: 53.7872 },
      startsAt: new Date(NOW.getTime() + 60_000).toISOString(),
      availableMinutes: 120,
      interests: [],
      travelMode: 'DRIVING',
      budgetMinor: 10000,
    });
  });

  it('asks for one stop fewer on the same request', () => {
    const body = requestFromUnderstood(u, 'region', start, {}, NOW.getTime());
    const later = NOW.getTime() + 10 * 60_000;
    const shorter = refreshRequest(body, { maxStops: 3 }, later);
    expect(shorter.maxStops).toBe(3);
    expect(Date.parse(shorter.startsAt)).toBe(later + 60_000);
    expect(shorter.interests).toEqual(['coffee']);
  });
});
