import { describe, expect, it } from 'vitest';
import { BUSY_PLAY_MS, freshSales, PLAY_MS, playTime, shownNow, type LiveSale, type LiveSales } from './queue';

const sale = (id: string, amountMinor: number | null = 1000): LiveSale => ({
  id,
  businessId: `shop-${id}`,
  businessName: { en: 'Shop' },
  category: 'OTHER',
  coordinates: { latitude: 23.11, longitude: 53.78 },
  channel: 'ONLINE',
  homeDelivery: false,
  simulated: true,
  amountMinor,
  paidAt: '2026-12-25T10:00:00.000Z',
});
const day = (sales: LiveSale[], totalMinor: number | null): LiveSales => ({
  serverNow: '2026-12-25T10:00:05.000Z',
  today: { totalMinor, orders: sales.length, shops: sales.length, hasSimulated: true },
  sales,
});

describe('freshSales', () => {
  it('plays nothing on the first answer', () => {
    expect(freshSales(null, [sale('a'), sale('b')])).toEqual([]);
  });

  it('plays two new sales oldest first (the server sends newest first)', () => {
    expect(freshSales(new Set(['a']), [sale('c'), sale('b'), sale('a')]).map((s) => s.id)).toEqual(['b', 'c']);
  });

  it('plays a sale once', () => {
    expect(freshSales(new Set(['a', 'b']), [sale('b'), sale('a')])).toEqual([]);
  });
});

describe('playTime', () => {
  it('speeds up when several are waiting', () => {
    expect(playTime(1)).toBe(PLAY_MS);
    expect(playTime(2)).toBe(PLAY_MS);
    expect(playTime(4)).toBe(BUSY_PLAY_MS);
  });
});

describe('shownNow', () => {
  it('holds back the sale that is still on its way', () => {
    const shown = shownNow(day([sale('b', 4500), sale('a', 2000)], 6500), new Set(['b']));
    expect(shown.today).toMatchObject({ totalMinor: 2000, orders: 1 });
    expect(shown.sales.map((s) => s.id)).toEqual(['a']);
  });

  it('keeps a hidden total hidden', () => {
    expect(shownNow(day([sale('b', null)], null), new Set(['b'])).today.totalMinor).toBeNull();
  });

  it('changes nothing when nothing is on its way', () => {
    const live = day([sale('a')], 1000);
    expect(shownNow(live, new Set())).toBe(live);
  });
});
