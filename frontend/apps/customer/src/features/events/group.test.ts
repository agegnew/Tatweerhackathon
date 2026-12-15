import { describe, expect, it, vi } from 'vitest';
import type { LiwaEvent } from './types';

// group.ts reads the date helpers through the discovery index; the test loads only those helpers (no React, no map).
vi.mock('@/features/discovery', () => import('../discovery/dates'));

const { groupEvents, groupOf } = await import('./group');

function event(id: string, startsAt: string, endsAt: string): LiwaEvent {
  return { id, regionId: 'r', title: { en: id }, description: { en: '' }, startsAt, endsAt, status: 'PUBLISHED' };
}

// Friday 25 Dec 2026, 14:00 in the UAE.
const NOW = Date.parse('2026-12-25T10:00:00Z');

describe('groupEvents', () => {
  it('groups by the UAE date, not the UTC date', () => {
    // 00:30 UAE on Saturday 26 Dec is still the 25th in UTC.
    expect(groupOf(event('a', '2026-12-25T20:30:00Z', '2026-12-25T22:00:00Z'), NOW)?.kind).toBe('tomorrow');
    expect(groupOf(event('b', '2026-12-25T19:00:00Z', '2026-12-25T19:30:00Z'), NOW)?.kind).toBe('today');
  });

  it('puts running events first, leaves ended ones out and gives later months their own group', () => {
    const groups = groupEvents(
      [
        event('month', '2027-01-15T12:00:00Z', '2027-01-17T18:00:00Z'),
        event('week', '2026-12-30T08:00:00Z', '2026-12-30T10:00:00Z'),
        event('ended', '2026-12-25T06:00:00Z', '2026-12-25T08:00:00Z'),
        event('now', '2026-12-25T09:00:00Z', '2026-12-25T11:00:00Z'),
        event('today', '2026-12-25T13:00:00Z', '2026-12-25T15:00:00Z'),
        event('tomorrow', '2026-12-25T20:30:00Z', '2026-12-25T22:00:00Z'),
      ],
      NOW,
    );
    expect(groups.map((g) => g.key)).toEqual(['now', 'today', 'tomorrow', 'week', 'month-2027-01']);
    expect(groups.flatMap((g) => g.events.map((e) => e.id))).not.toContain('ended');
    expect(groups.at(-1)?.monthOf).toBe('2027-01-15T12:00:00Z');
  });
});
