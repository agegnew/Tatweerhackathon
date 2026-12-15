import { describe, expect, it } from 'vitest';
import { checkLine, estimateMinor, indexProducts, issuesFromError, missingNotes, type FreshProduct } from './freshness';

const products: FreshProduct[] = [
  {
    status: 'ACTIVE',
    variants: [
      { id: 'dates', priceMinor: 2000, active: true, availableQuantity: 91 },
      { id: 'honey', priceMinor: 3800, active: true, availableQuantity: 1 },
      { id: 'old', priceMinor: 1000, active: false, availableQuantity: 5 },
      { id: 'none', priceMinor: 1500, active: true, availableQuantity: 0 },
      { id: 'free', priceMinor: 1200, active: true, availableQuantity: null },
    ],
  },
  { status: 'ARCHIVED', variants: [{ id: 'archived', priceMinor: 900, active: true, availableQuantity: 10 }] },
];
const index = indexProducts(products);

describe('checkLine', () => {
  it('passes an unchanged line', () => {
    expect(checkLine({ variantId: 'dates', unitPriceMinor: 2000, quantity: 2 }, index)).toEqual({ priceMinor: 2000 });
  });

  it('flags a price change with the old price and uses the new one', () => {
    expect(checkLine({ variantId: 'honey', unitPriceMinor: 3500, quantity: 1 }, index)).toEqual({ priceMinor: 3800, oldPriceMinor: 3500 });
  });

  it('flags lowered stock and sold out', () => {
    expect(checkLine({ variantId: 'honey', unitPriceMinor: 3800, quantity: 3 }, index).issue).toEqual({ kind: 'STOCK', available: 1 });
    expect(checkLine({ variantId: 'none', unitPriceMinor: 1500, quantity: 1 }, index).issue).toEqual({ kind: 'STOCK', available: 0 });
  });

  it('treats untracked stock (null) as enough', () => {
    expect(checkLine({ variantId: 'free', unitPriceMinor: 1200, quantity: 40 }, index).issue).toBeUndefined();
  });

  it('flags inactive, archived and missing variants as no longer sold', () => {
    for (const id of ['old', 'archived', 'missing']) {
      expect(checkLine({ variantId: id, unitPriceMinor: 1000, quantity: 1 }, index).issue).toEqual({ kind: 'GONE' });
    }
  });

  it('flags nothing before the products arrive, except what the server said', () => {
    expect(checkLine({ variantId: 'x', unitPriceMinor: 1000, quantity: 3 }, undefined)).toEqual({ priceMinor: 1000 });
    expect(checkLine({ variantId: 'x', unitPriceMinor: 1000, quantity: 3 }, undefined, { kind: 'STOCK', available: 2 }).issue).toEqual({
      kind: 'STOCK',
      available: 2,
    });
  });

  it('takes the lower of the product list and the server answer', () => {
    expect(checkLine({ variantId: 'dates', unitPriceMinor: 2000, quantity: 10 }, index, { kind: 'STOCK', available: 4 }).issue).toEqual({
      kind: 'STOCK',
      available: 4,
    });
  });

  it('shows reorder notes for price and fewer items', () => {
    const c = checkLine({ variantId: 'dates', unitPriceMinor: 2000, quantity: 1 }, index, undefined, [
      { variantId: 'dates', kind: 'PRICE', name: 'Dates pack', oldPriceMinor: 1800 },
      { variantId: 'honey', kind: 'PRICE', name: 'Honey jar', oldPriceMinor: 100 },
    ]);
    expect(c).toEqual({ priceMinor: 2000, oldPriceMinor: 1800 });
    const s = checkLine({ variantId: 'honey', unitPriceMinor: 3800, quantity: 1 }, index, undefined, [
      { variantId: 'honey', kind: 'STOCK', name: 'Honey jar', requested: 3 },
    ]);
    expect(s.requested).toBe(3);
    expect(s.issue).toBeUndefined();
  });
});

describe('estimateMinor', () => {
  it('uses today’s prices', () => {
    const lines = [
      { variantId: 'dates', unitPriceMinor: 2000, quantity: 2 },
      { variantId: 'honey', unitPriceMinor: 3500, quantity: 1 },
    ];
    const checks = new Map(lines.map((l) => [l.variantId, checkLine(l, index)]));
    expect(estimateMinor(lines, checks)).toBe(2000 * 2 + 3800);
  });
});

describe('issuesFromError', () => {
  it('reads STOCK_CHANGED and VARIANT_UNAVAILABLE details', () => {
    expect(issuesFromError('STOCK_CHANGED', [{ variantId: 'a', branchId: 'b', available: 3 }])).toEqual({ a: { kind: 'STOCK', available: 3 } });
    expect(issuesFromError('VARIANT_UNAVAILABLE', [{ variantId: 'a', reason: 'NOT_FOUND' }])).toEqual({ a: { kind: 'GONE' } });
    expect(issuesFromError('QUOTE_CHANGED', [{ variantId: 'a' }])).toEqual({});
  });
});

describe('missingNotes', () => {
  it('lists gone and sold-out items that are not in the basket', () => {
    const notes = [
      { variantId: 'a', kind: 'GONE' as const, name: 'A' },
      { variantId: 'b', kind: 'STOCK' as const, name: 'B', requested: 2, soldOut: true },
      { variantId: 'c', kind: 'STOCK' as const, name: 'C', requested: 3 },
      { variantId: 'd', kind: 'PRICE' as const, name: 'D', oldPriceMinor: 100 },
    ];
    expect(missingNotes(notes, new Set(['d'])).map((n) => n.variantId)).toEqual(['a', 'b']);
  });
});
