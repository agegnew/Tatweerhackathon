import { describe, expect, it } from 'vitest';
import { changedTerms, draftExposure, exposureOf, parsePayout, parseWhole, rowErrorsFromServer, validateCommitment, type CommitRow } from './commitment';

const V1 = '00000000-0000-4000-8000-000000000400';
const V2 = '00000000-0000-4000-8000-000000000401';
const B1 = '00000000-0000-4000-8000-000000000200';
const B2 = '00000000-0000-4000-8000-000000000201';

const row = (over: Partial<CommitRow>): CommitRow => ({
  key: over.key ?? `${over.variantId ?? V1}:${over.branchId ?? B1}`,
  variantId: V1,
  included: true,
  branchId: B1,
  units: '20',
  payout: '15',
  maxPerBox: 1,
  ...over,
});

describe('parsing', () => {
  it('parses payouts into fils without floats', () => {
    expect(parsePayout('15.5')).toBe(1550);
    expect(parsePayout('15')).toBe(1500);
    expect(parsePayout('0')).toBe(0);
    expect(parsePayout('١٥٫٥٠')).toBe(1550);
    expect(parsePayout('15.555')).toBeNull();
    expect(parsePayout('-1')).toBeNull();
    expect(parsePayout('abc')).toBeNull();
  });

  it('parses whole numbers', () => {
    expect(parseWhole('50')).toBe(50);
    expect(parseWhole('١٢')).toBe(12);
    expect(parseWhole('1,000')).toBe(1000);
    expect(parseWhole('2.5')).toBeNull();
    expect(parseWhole('')).toBeNull();
  });
});

describe('validateCommitment', () => {
  it('needs at least one included row', () => {
    const r = validateCommitment([row({ included: false })], 1);
    expect(r.formError).toBe('none');
    expect(r.products).toBeNull();
  });

  it('builds the body products in fils', () => {
    const r = validateCommitment([row({ payout: '14.25', units: '30' }), row({ variantId: V2, included: false })], 2);
    expect(r.formError).toBeNull();
    expect(r.errors).toEqual({});
    expect(r.products).toEqual([{ variantId: V1, branchId: B1, allocatedQuantity: 30, payoutPerUnitMinor: 1425, maxPerBox: 1 }]);
    expect(r.rowKeys).toEqual([`${V1}:${B1}`]);
  });

  it('flags the same item twice at the same location on both rows', () => {
    const r = validateCommitment([row({ key: 'a' }), row({ key: 'b' })], 1);
    expect(r.products).toBeNull();
    expect(r.errors.a.branch?.code).toBe('duplicate');
    expect(r.errors.b.branch?.code).toBe('duplicate');
  });

  it('allows the same item from two locations', () => {
    const r = validateCommitment([row({ key: 'a' }), row({ key: 'b', branchId: B2 })], 1);
    expect(r.errors).toEqual({});
    expect(r.products).toHaveLength(2);
  });

  it('applies the max-per-box rule of the campaign', () => {
    const r = validateCommitment([row({ maxPerBox: 3 })], 2);
    expect(r.errors[`${V1}:${B1}`].maxPerBox).toEqual({ code: 'maxPerBox', vars: { max: 2 } });
  });

  it('checks units, payout and location', () => {
    const r = validateCommitment([row({ key: 'k', units: '0', payout: '1.234', branchId: '' })], 1);
    const e = r.errors.k;
    expect(e.units?.code).toBe('units');
    expect(e.payout?.code).toBe('payout');
    expect(e.branch?.code).toBe('branch');
    expect(validateCommitment([row({ units: '1000001' })], 1).errors[`${V1}:${B1}`].units?.code).toBe('units');
  });
});

describe('exposure', () => {
  it('matches the demo numbers: 3 items × 50 at AED 15, max 10 boxes', () => {
    const products = [V1, V2, 'x'].map((variantId) => ({ variantId, allocatedQuantity: 50, payoutPerUnitMinor: 1500, maxPerBox: 1 }));
    const e = exposureOf(products, { maxBoxes: 10 });
    expect(e).toEqual({ products: 3, units: 150, allMinor: 225000, realisticMinor: 45000 });
  });

  it('counts draft rows that do not parse yet as zero', () => {
    const e = draftExposure([row({ units: '20', payout: '' }), row({ key: 'k', variantId: V2, units: '5', payout: '10', maxPerBox: 2 })], { maxBoxes: 2 });
    expect(e.units).toBe(25);
    expect(e.allMinor).toBe(5000);
    expect(e.realisticMinor).toBe(4000);
  });
});

describe('rowErrorsFromServer', () => {
  const rows = [row({ key: 'a' }), row({ key: 'b', variantId: V2 })];

  it('maps validation field paths through the submitted order', () => {
    const out = rowErrorsFromServer('VALIDATION_ERROR', [{ field: 'products.1.allocatedQuantity', code: 'too_big' }], rows, ['a', 'b']);
    expect(out).toEqual({ b: { units: { code: 'units' } } });
  });

  it('maps product reasons by variant and location', () => {
    const out = rowErrorsFromServer(
      'INVALID_CAMPAIGN_PRODUCT',
      [
        { variantId: V2, reason: 'MAX_PER_BOX_ABOVE_RULE', maximumPerSku: 1 },
        { branchId: B1, reason: 'BRANCH_NOT_ACTIVE' },
      ],
      rows,
      ['a', 'b'],
    );
    expect(out.b.maxPerBox).toEqual({ code: 'MAX_PER_BOX_ABOVE_RULE', vars: { max: 1 } });
    expect(out.a.branch?.code).toBe('BRANCH_NOT_ACTIVE');
    expect(out.b.branch?.code).toBe('BRANCH_NOT_ACTIVE');
  });

  it('puts the minimum under the row that went below obligations', () => {
    const out = rowErrorsFromServer('ALLOCATION_BELOW_OBLIGATIONS', [{ variantId: V1, branchId: B1, minimumQuantity: 4 }], rows, ['a', 'b']);
    expect(out).toEqual({ a: { units: { code: 'below', vars: { n: 4 } } } });
  });
});

describe('changedTerms', () => {
  const base = {
    priceMinor: 20000,
    startsAt: '2026-12-01T00:00:00.000Z',
    endsAt: '2027-01-31T23:59:59.000Z',
    rules: { itemCount: 10, minimumDistinctBusinesses: 3, maximumDistinctBusinesses: 4, maximumPerSku: 1, maxBoxes: 10, allowOtherPromotions: false },
    fulfillmentPlan: { mode: 'HUB_PICKUP' as const, operatorName: 'Hub', customerInstructions: 'x', coverage: ['A'], deliveryMinor: 0, isSimulated: true },
  };

  it('lists only what changed', () => {
    expect(changedTerms(base, base)).toEqual([]);
    const next = { ...base, priceMinor: 18000, rules: { ...base.rules, maxBoxes: 20 } };
    expect(changedTerms(base, next)).toEqual([
      { key: 'price', from: 20000, to: 18000 },
      { key: 'maxBoxes', from: 10, to: 20 },
    ]);
  });
});
