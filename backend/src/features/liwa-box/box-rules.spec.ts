import { boxRuleIssues, BoxRuleLine } from './box-rules';

const rules = { itemCount: 4, minimumDistinctBusinesses: 2, maximumDistinctBusinesses: 3, maximumPerSku: 2 };
const line = (campaignProductId: string, variantId: string, businessId: string, quantity: number): BoxRuleLine => ({
  campaignProductId,
  variantId,
  businessId,
  quantity,
});

describe('BE-031 box rule re-check on a quote snapshot', () => {
  it('accepts a selection within every rule', () => {
    expect(boxRuleIssues([line('cp1', 'v1', 'b1', 2), line('cp2', 'v2', 'b2', 1), line('cp3', 'v3', 'b3', 1)], rules)).toEqual([]);
  });

  it('caps one variant across several campaign products (the SKU, not the product line)', () => {
    // v1 is offered from two branches as two campaign products: 2 + 1 = 3 units of one SKU over a cap of 2.
    const issues = boxRuleIssues([line('cp1', 'v1', 'b1', 2), line('cp1b', 'v1', 'b1', 1), line('cp2', 'v2', 'b2', 1)], rules);
    expect(issues).toEqual([{ field: 'items', code: 'MAXIMUM_PER_SKU', variantId: 'v1', selected: 3, maximum: 2 }]);
  });

  it('still flags one product line over the cap, with the variant id', () => {
    const issues = boxRuleIssues([line('cp1', 'v1', 'b1', 3), line('cp2', 'v2', 'b2', 1)], rules);
    expect(issues).toEqual([{ field: 'items', code: 'MAXIMUM_PER_SKU', variantId: 'v1', selected: 3, maximum: 2 }]);
  });

  it('reports item count and distinct-shop bounds together', () => {
    const issues = boxRuleIssues([line('cp1', 'v1', 'b1', 1), line('cp2', 'v2', 'b1', 1)], rules);
    expect(issues).toEqual([
      { field: 'items', code: 'ITEM_COUNT', selected: 2, required: 4 },
      { field: 'items', code: 'DISTINCT_BUSINESSES', selected: 1, minimum: 2, maximum: 3 },
    ]);
  });
});
