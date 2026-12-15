import { describe, expect, it } from 'vitest';
import type { Branch } from '@liwa/api-client';
import { deriveSaleState, isClaimed, pollInterval } from './derive-sale-state';
import { basketAdd, basketSet, estimateMinor, sellableBranches, tilesFrom } from './sell-model';

const NOW = Date.parse('2026-12-15T10:00:00Z');
const later = '2026-12-15T10:05:00Z';
const earlier = '2026-12-15T09:59:00Z';

type C = Parameters<typeof deriveSaleState>[0];
const co = (status: NonNullable<C>['status'], version = 2, paymentAttemptId?: string): NonNullable<C> => ({ status, version, paymentAttemptId });

describe('deriveSaleState', () => {
  it('is neutral until the checkout loads, never paid from local data', () => {
    expect(deriveSaleState(null, null, null, { openedVersion: 2, qrExpiresAt: later }, NOW)).toBe('LOADING');
    expect(deriveSaleState(co('PAID', 6), null, null, {}, NOW)).toBe('LOADING');
  });
  it('OPEN: waiting, expired code, or claimed by version bump / attempt / payer flag', () => {
    expect(deriveSaleState(co('OPEN', 2), null, null, { openedVersion: 2, qrExpiresAt: later }, NOW)).toBe('WAITING_SCAN');
    expect(deriveSaleState(co('OPEN', 2), null, null, { openedVersion: 2, qrExpiresAt: earlier }, NOW)).toBe('QR_EXPIRED');
    expect(deriveSaleState(co('OPEN', 3), null, null, { openedVersion: 2, qrExpiresAt: later }, NOW)).toBe('CUSTOMER_REVIEWING');
    expect(deriveSaleState(co('OPEN', 2, 'att'), null, null, { openedVersion: 2 }, NOW)).toBe('CUSTOMER_REVIEWING');
    expect(isClaimed({ status: 'OPEN', version: 2, payer: { bound: true } }, {})).toBe(true);
    // Another device: no opened version, no code → waiting (offer a new code)
    expect(deriveSaleState(co('OPEN', 5), null, null, {}, NOW)).toBe('WAITING_SCAN');
  });
  it('PAYMENT_PENDING: manual, provider, reconciliation; waits for the matching attempt', () => {
    const c = co('PAYMENT_PENDING', 4, 'a1');
    expect(deriveSaleState(c, null, null, {}, NOW)).toBe('LOADING');
    expect(deriveSaleState(c, { id: 'old', method: 'CASH', actionRequired: 'MERCHANT_CONFIRMATION' }, null, {}, NOW)).toBe('LOADING');
    expect(deriveSaleState(c, { id: 'a1', method: 'CASH', actionRequired: 'MERCHANT_CONFIRMATION' }, null, {}, NOW)).toBe('MANUAL_PENDING');
    expect(deriveSaleState(c, { id: 'a1', method: 'EXTERNAL_CARD', actionRequired: 'MERCHANT_CONFIRMATION' }, null, {}, NOW)).toBe('MANUAL_PENDING');
    expect(deriveSaleState(c, { id: 'a1', method: 'PROVIDER_CARD', actionRequired: 'HOSTED_PAYMENT' }, null, {}, NOW)).toBe('PROVIDER_PENDING');
    expect(deriveSaleState(c, { id: 'a1', method: 'PROVIDER_CARD', actionRequired: 'RECONCILIATION' }, null, {}, NOW)).toBe('RECONCILIATION');
  });
  it('PAID: handover until the order is completed', () => {
    expect(deriveSaleState(co('PAID', 6), null, { status: 'CONFIRMED' }, {}, NOW)).toBe('PAID_HANDOVER');
    expect(deriveSaleState(co('PAID', 6), null, { status: 'COMPLETED' }, {}, NOW)).toBe('DONE');
  });
  it('terminal states', () => {
    expect(deriveSaleState(co('CANCELLED'), null, null, {}, NOW)).toBe('CANCELLED');
    expect(deriveSaleState(co('EXPIRED'), null, null, {}, NOW)).toBe('EXPIRED');
    expect(deriveSaleState(co('DRAFT', 1), null, null, {}, NOW)).toBe('DRAFT');
  });
  it('slows polling after three minutes', () => {
    expect(pollInterval(10_000)).toBe(2000);
    expect(pollInterval(200_000)).toBe(5000);
  });
});

describe('sell model', () => {
  const now = Date.parse('2026-12-15T10:00:00Z');
  it('sellable branches: active and within dates, open ones first', () => {
    const b = (id: string, extra: Record<string, unknown>) => ({ id, name: id, status: 'ACTIVE', ...extra }) as unknown as Branch;
    const list = sellableBranches(
      [
        b('closed', { isOpenNow: false }),
        b('open', { isOpenNow: true }),
        b('hidden', { status: 'HIDDEN' }),
        b('future', { validFrom: '2027-01-01T00:00:00Z' }),
        b('past', { validUntil: '2026-12-01T00:00:00Z' }),
      ],
      now,
    );
    expect(list.map((x) => x.id)).toEqual(['open', 'closed']);
  });
  it('tiles: active products and variants only, variant label when there are several', () => {
    const tiles = tilesFrom(
      [
        { id: 'p1', status: 'ACTIVE', category: 'DATES', name: { en: 'Dates', ar: 'تمر' }, media: [], variants: [{ id: 'v1', sku: 'S1', label: 'Box', priceMinor: 2000, active: true }] },
        { id: 'p2', status: 'DRAFT', category: 'X', name: { en: 'Draft' }, media: [], variants: [{ id: 'v2', sku: 'S2', label: 'A', priceMinor: 1, active: true }] },
        {
          id: 'p3',
          status: 'ACTIVE',
          category: 'COFFEE',
          name: { en: 'Coffee' },
          media: [],
          variants: [
            { id: 'v3', sku: 'S3', label: '250 g', priceMinor: 2500, active: true },
            { id: 'v4', sku: 'S4', label: '500 g', priceMinor: 4500, active: false },
            { id: 'v5', sku: 'S5', label: '1 kg', priceMinor: 8000 },
          ],
        },
      ] as never,
    );
    expect(tiles.map((t) => t.variantId)).toEqual(['v1', 'v3', 'v5']);
    expect(tiles[0].variantLabel).toBeNull();
    expect(tiles[1].variantLabel).toBe('250 g');
  });
  it('basket merges, clamps to stock and 1000, drops zero, caps 50 lines', () => {
    let lines = basketAdd([], 'v1', 5);
    lines = basketAdd(lines, 'v1', 5);
    expect(lines).toEqual([{ variantId: 'v1', quantity: 2 }]);
    lines = basketAdd(lines, 'v1', 2);
    expect(lines).toEqual([{ variantId: 'v1', quantity: 2 }]);
    expect(basketSet(lines, 'v1', 0)).toEqual([]);
    expect(basketSet([], 'v9', 5000)).toEqual([{ variantId: 'v9', quantity: 1000 }]);
    const many = Array.from({ length: 50 }, (_, i) => ({ variantId: `x${i}`, quantity: 1 }));
    expect(basketAdd(many, 'new', 3)).toBe(many);
    expect(estimateMinor([{ variantId: 'v1', quantity: 2 }], new Map([['v1', 2000]]))).toBe(4000);
  });
});
