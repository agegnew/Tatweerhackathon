import { describe, expect, it } from 'vitest';
import { groupByShop, type Stamp } from './data';

const stamp = (id: string, businessId: string, awardedAt: string) => ({ id, businessId, awardedAt, status: 'ACTIVE' }) as unknown as Stamp;

describe('groupByShop', () => {
  it('keeps one card per shop, newest shop first, with how many stamps it holds', () => {
    const groups = groupByShop([
      stamp('a1', 'hamra', '2026-12-13T10:00:00Z'),
      stamp('b1', 'honey', '2026-12-14T10:00:00Z'),
      stamp('a2', 'hamra', '2026-12-15T09:00:00Z'),
      stamp('a3', 'hamra', '2026-12-12T09:00:00Z'),
    ]);
    expect(groups.map((g) => [g.stamp.id, g.count])).toEqual([
      ['a2', 3],
      ['b1', 1],
    ]);
    expect(groups[0].ids).toEqual(['a2', 'a1', 'a3']);
  });
});
