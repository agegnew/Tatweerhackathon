import { describe, expect, it } from 'vitest';
import { addBlockReason, autoFill, boxStatus, issueCode, placeUnits, reconcileSelection, selectionItems } from './rules';
import type { Campaign, EligibleProduct, Selection } from './types';

function product(id: string, businessId: string, extra: Partial<EligibleProduct> = {}): EligibleProduct {
  return {
    campaignProductId: id,
    businessId,
    variant: { id: `v-${id}`, label: id, priceMinor: 2500 },
    maximumPerBox: 1,
    availableQuantity: 50,
    ...extra,
  };
}

// The demo box: 10 items, 3 to 4 shops, one of each item, 3 items per shop.
const campaign: Pick<Campaign, 'rules' | 'eligibleProducts'> = {
  rules: { itemCount: 10, minimumDistinctBusinesses: 3, maximumDistinctBusinesses: 4, maximumPerSku: 1 },
  eligibleProducts: [
    product('a1', 'A'),
    product('a2', 'A'),
    product('a3', 'A'),
    product('b1', 'B'),
    product('b2', 'B'),
    product('b3', 'B'),
    product('c1', 'C'),
    product('c2', 'C'),
    product('c3', 'C'),
    product('d1', 'D'),
    product('d2', 'D'),
    product('d3', 'D', { availableQuantity: 0 }),
    product('e1', 'E'),
  ],
};

const pick = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, 1]));

describe('boxStatus', () => {
  it('counts units and shops and tells what is missing', () => {
    const s = boxStatus(campaign, pick('a1', 'a2', 'b1', 'b2', 'b3', 'c1', 'c2'));
    expect(s.count).toBe(7);
    expect(s.remaining).toBe(3);
    expect(s.shops.size).toBe(3);
    expect(s.shopsNeeded).toBe(0);
    expect(s.ready).toBe(false);
  });

  it('is ready with exactly 10 items from 3 to 4 shops', () => {
    const s = boxStatus(campaign, pick('a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3', 'd1'));
    expect(s.ready).toBe(true);
    expect(s.shops.size).toBe(4);
  });

  it('needs more shops when too few are chosen', () => {
    const s = boxStatus(campaign, pick('a1', 'a2'));
    expect(s.shopsNeeded).toBe(2);
  });

  it('flags chosen items that sold out and blocks readiness', () => {
    const s = boxStatus(campaign, pick('a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3', 'd3'));
    expect(s.problems).toEqual({ d3: { kind: 'SOLD_OUT' } });
    expect(s.ready).toBe(false);
  });

  it('counts units, not names', () => {
    const multi = { ...campaign, eligibleProducts: [product('x', 'A', { maximumPerBox: 3 }), product('y', 'B'), product('z', 'C')] };
    expect(boxStatus(multi, { x: 3, y: 1, z: 1 }).count).toBe(5);
  });
});

describe('addBlockReason', () => {
  it('explains sold out, one per box and a full box', () => {
    expect(addBlockReason(campaign, {}, campaign.eligibleProducts[11])).toEqual({ kind: 'SOLD_OUT' });
    expect(addBlockReason(campaign, pick('a1'), campaign.eligibleProducts[0])).toEqual({ kind: 'ONE_PER_BOX' });
    const full = pick('a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3', 'd1');
    expect(addBlockReason(campaign, full, campaign.eligibleProducts[10])).toEqual({ kind: 'BOX_FULL' });
  });

  it('stops a fifth shop', () => {
    const four = pick('a1', 'b1', 'c1', 'd1');
    expect(addBlockReason(campaign, four, campaign.eligibleProducts[12])).toEqual({ kind: 'MAX_SHOPS', max: 4 });
    expect(addBlockReason(campaign, four, campaign.eligibleProducts[1])).toBeNull();
  });

  it('caps per box and by stock', () => {
    const multi = {
      rules: { ...campaign.rules, maximumPerSku: 3 },
      eligibleProducts: [product('x', 'A', { maximumPerBox: 2 }), product('y', 'B', { maximumPerBox: 3, availableQuantity: 1 })],
    };
    expect(addBlockReason(multi, { x: 1 }, multi.eligibleProducts[0])).toBeNull();
    expect(addBlockReason(multi, { x: 2 }, multi.eligibleProducts[0])).toEqual({ kind: 'MAX_PER_BOX', max: 2 });
    expect(addBlockReason(multi, { y: 1 }, multi.eligibleProducts[1])).toEqual({ kind: 'STOCK_LIMIT', available: 1 });
  });

  it('caps the same variant offered twice', () => {
    const twice = {
      rules: { ...campaign.rules, maximumPerSku: 1 },
      eligibleProducts: [product('x', 'A', { maximumPerBox: 2 }), { ...product('x2', 'A', { maximumPerBox: 2 }), variant: { id: 'v-x', label: 'x', priceMinor: 1 } }],
    };
    expect(addBlockReason(twice, { x: 1 }, twice.eligibleProducts[1])).toEqual({ kind: 'MAX_PER_SKU', max: 1 });
  });
});

describe('reconcileSelection', () => {
  it('keeps items still in the box and counts the dropped ones', () => {
    expect(reconcileSelection(campaign, { a1: 1, gone: 2, b1: 0 })).toEqual({ items: { a1: 1 }, dropped: 1 });
  });
});

describe('helpers', () => {
  it('orders quote items stably', () => {
    expect(selectionItems({ b: 1, a: 2, c: 0 })).toEqual([
      { campaignProductId: 'a', quantity: 2 },
      { campaignProductId: 'b', quantity: 1 },
    ]);
  });

  it('reads the code of a re-quote issue', () => {
    expect(issueCode('PRICE_CHANGED: the box total changed from 20000 to 21000 fils')).toBe('PRICE_CHANGED');
    expect(issueCode('SELECTION_CHANGED')).toBe('SELECTION_CHANGED');
  });
});

describe('placeUnits', () => {
  it('keeps placed units and puts newcomers in the lowest free compartment', () => {
    expect(placeUnits({}, ['a#0', 'b#0', 'c#0'], 10)).toEqual({ 'a#0': 0, 'b#0': 1, 'c#0': 2 });
    expect(placeUnits({ 'a#0': 0, 'c#0': 2 }, ['a#0', 'c#0', 'd#0'], 10)).toEqual({ 'a#0': 0, 'c#0': 2, 'd#0': 1 });
  });
  it('leaves units beyond the compartments out', () => {
    expect(Object.keys(placeUnits({}, ['a#0', 'b#0', 'c#0'], 2))).toEqual(['a#0', 'b#0']);
  });
});

describe('autoFill', () => {
  it('fills the box within every rule, keeping the chosen items', () => {
    for (let seed = 1; seed < 40; seed++) {
      let x = seed;
      const random = () => {
        x = (x * 16807) % 2147483647;
        return x / 2147483647;
      };
      const start: Selection = { [campaign.eligibleProducts[0].campaignProductId]: 1 };
      const filled = autoFill(campaign, start, random);
      const st = boxStatus(campaign, filled);
      expect(st.count).toBe(campaign.rules.itemCount);
      expect(st.ready).toBe(true);
      expect(filled[campaign.eligibleProducts[0].campaignProductId]).toBe(1);
    }
  });
});
