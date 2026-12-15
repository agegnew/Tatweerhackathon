import { describe, expect, it } from 'vitest';
import { planReorder, type ReorderProduct } from './reorder';

const products: ReorderProduct[] = [
  {
    name: { en: 'Demo Dates pack', ar: 'عبوة تمر تجريبية' },
    status: 'ACTIVE',
    variants: [{ id: 'dates', label: 'Dates pack', priceMinor: 2200, unit: 'item', active: true, availableQuantity: 1 }],
  },
  {
    name: { en: 'Demo Honey jar' },
    status: 'ACTIVE',
    variants: [{ id: 'honey', label: 'Honey jar', priceMinor: 3500, unit: 'item', active: true, availableQuantity: null }],
  },
  { name: 'Old soap', status: 'ACTIVE', variants: [{ id: 'soap', label: 'Soap', priceMinor: 900, active: false, availableQuantity: 4 }] },
];

const branch = { id: 'branch-1', name: 'Demo collection point' };

describe('planReorder', () => {
  it('rebuilds the basket at today’s prices and notes what changed', () => {
    const plan = planReorder(
      {
        businessId: 'biz',
        lines: [
          { variantId: 'dates', name: 'Demo Dates pack — Dates pack', quantity: 2, unitPriceMinor: 2000 },
          { variantId: 'honey', name: 'Demo Honey jar — Honey jar', quantity: 1, unitPriceMinor: 3500 },
          { variantId: 'soap', name: 'Demo Old soap — Soap', quantity: 1, unitPriceMinor: 900 },
          { variantId: 'gone', name: 'Demo Coffee pack — Coffee pack', quantity: 1, unitPriceMinor: 2500 },
          { name: 'No variant id', quantity: 1, unitPriceMinor: 100 },
        ],
      },
      products,
      branch,
      'Palm Pantry',
    );
    expect(plan.owner).toEqual({ businessId: 'biz', businessName: 'Palm Pantry', branchId: 'branch-1', branchName: 'Demo collection point' });
    expect(plan.lines).toEqual([
      { line: { variantId: 'dates', productName: 'Dates pack', label: '', unitPriceMinor: 2200 }, quantity: 1 },
      { line: { variantId: 'honey', productName: 'Honey jar', label: '', unitPriceMinor: 3500 }, quantity: 1 },
    ]);
    expect(plan.notes).toEqual([
      { variantId: 'dates', kind: 'STOCK', name: 'Dates pack', requested: 2 },
      { variantId: 'dates', kind: 'PRICE', name: 'Dates pack', oldPriceMinor: 2000 },
      { variantId: 'soap', kind: 'GONE', name: 'Old soap — Soap' },
      { variantId: 'gone', kind: 'GONE', name: 'Coffee pack' },
    ]);
  });

  it('notes a sold-out item without adding it', () => {
    const sold: ReorderProduct[] = [{ name: { en: 'Demo Dates pack' }, variants: [{ id: 'dates', label: 'Dates pack', priceMinor: 2000, active: true, availableQuantity: 0 }] }];
    const plan = planReorder({ businessId: 'biz', lines: [{ variantId: 'dates', name: 'Dates pack', quantity: 2, unitPriceMinor: 2000 }] }, sold, branch, 'Palm Pantry');
    expect(plan.lines).toEqual([]);
    expect(plan.notes).toEqual([{ variantId: 'dates', kind: 'STOCK', name: 'Dates pack', requested: 2, soldOut: true }]);
  });
});
