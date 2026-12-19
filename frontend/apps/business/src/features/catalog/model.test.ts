import { describe, expect, it } from 'vitest';
import type { Product, Variant } from '@liwa/api-client';
import {
  autoSku,
  detailsOf,
  indexStock,
  maxRemovable,
  mergeDetails,
  minorToInput,
  parseAedToMinor,
  parseCount,
  priceRange,
  productPatch,
  productStock,
  productWarnings,
  stockAt,
  stockDelta,
  stockLevel,
  stepPrice,
  variantPatch,
  withVariant,
  type StockRow,
} from './model';

const variant = (over: Partial<Variant> = {}): Variant => ({
  id: 'v1',
  businessId: 'b',
  productId: 'p',
  sku: 'DEMO-001',
  label: 'Dates pack',
  priceMinor: 2000,
  currency: 'AED',
  unit: 'item',
  attributes: {},
  active: true,
  version: 1,
  availableQuantity: 94,
  ...over,
});

const product = (over: Partial<Product> = {}): Product => ({
  id: 'p',
  businessId: 'b',
  name: { en: 'Demo Dates pack', ar: 'علبة تمر تجريبية' },
  category: 'DATES',
  attributes: {},
  mediaIds: [],
  status: 'ACTIVE',
  variants: [variant()],
  version: 2,
  media: [],
  description: { en: 'A boxed pack.', ar: 'علبة.' },
  ...over,
});

describe('money input', () => {
  it('converts typed prices to integer fils without floating point', () => {
    expect(parseAedToMinor('25')).toBe(2500);
    expect(parseAedToMinor('25.5')).toBe(2550);
    expect(parseAedToMinor('25.50')).toBe(2550);
    expect(parseAedToMinor('1,250.00')).toBe(125000);
    expect(parseAedToMinor('0.05')).toBe(5);
    expect(parseAedToMinor('٢٥٫٥٠')).toBe(2550);
    expect(parseAedToMinor(' 30 ')).toBe(3000);
    expect(Number.isInteger(parseAedToMinor('19.99'))).toBe(true);
  });

  it('refuses invalid amounts before any call', () => {
    for (const bad of ['', '0', '0.00', '-5', '30.555', 'abc', '1e3', '12345678', '.5', '5.']) {
      expect(parseAedToMinor(bad)).toBeNull();
    }
  });

  it('formats fils back for an input', () => {
    expect(minorToInput(3000)).toBe('30.00');
    expect(minorToInput(5)).toBe('0.05');
  });

  it('parses whole counts in any digits', () => {
    expect(parseCount('20', 0, 100)).toBe(20);
    expect(parseCount('٢٠', 0, 100)).toBe(20);
    expect(parseCount('0', 1, 100)).toBeNull();
    expect(parseCount('2.5', 0, 100)).toBeNull();
    expect(parseCount('-3', 0, 100)).toBeNull();
    expect(parseCount('101', 0, 100)).toBeNull();
  });
});

describe('autoSku', () => {
  it('builds a readable unique-looking code', () => {
    const fixed = () => 0;
    expect(autoSku('Dates box', fixed)).toBe('DATES-BOX-AAAA');
    expect(autoSku('Demo Date cookies', fixed)).toBe('DATE-COOKIES-AAAA');
    expect(autoSku('علبة تمر', fixed)).toBe('ITEM-AAAA');
    expect(autoSku('A very long product name that goes on', fixed).length).toBeLessThanOrEqual(25);
    expect(autoSku('Dates box')).toMatch(/^DATES-BOX-[A-HJ-NP-Z2-9]{4}$/);
  });
});

describe('stock', () => {
  const rows: StockRow[] = [
    { variantId: 'v1', branchId: 'b1', onHand: 20, reserved: 2, available: 18, version: 3 },
    { variantId: 'v1', branchId: 'b2', onHand: 5, reserved: 0, available: 5, version: 1 },
    { variantId: 'v2', branchId: 'b1', onHand: 0, reserved: 0, available: 0, version: 1 },
  ];

  it('treats a missing row as zero', () => {
    const idx = indexStock(rows);
    expect(stockAt(idx, 'v1', 'b1').available).toBe(18);
    expect(stockAt(idx, 'v9', 'b1')).toMatchObject({ onHand: 0, reserved: 0, available: 0 });
  });

  it('sums active variants over the chosen branches', () => {
    const p = product({ variants: [variant({ id: 'v1' }), variant({ id: 'v2', sku: 'X' }), variant({ id: 'v3', active: false })] });
    expect(productStock(p, rows, null)).toEqual({ onHand: 25, reserved: 2, available: 23 });
    expect(productStock(p, rows, ['b1'])).toEqual({ onHand: 20, reserved: 2, available: 18 });
  });

  it('guards removals and computes count deltas', () => {
    expect(maxRemovable({ onHand: 20, reserved: 2, available: 18 })).toBe(18);
    expect(stockDelta('add', 10, 20)).toBe(10);
    expect(stockDelta('remove', 3, 20)).toBe(-3);
    expect(stockDelta('count', 17, 20)).toBe(-3);
    expect(stockLevel(0)).toBe('out');
    expect(stockLevel(3)).toBe('low');
    expect(stockLevel(10)).toBe('ok');
  });
});

describe('product summary', () => {
  it('shows the active price range', () => {
    const p = product({ variants: [variant({ id: 'a', priceMinor: 3000 }), variant({ id: 'b', priceMinor: 5500 }), variant({ id: 'c', priceMinor: 100, active: false })] });
    expect(priceRange(p)).toEqual({ min: 3000, max: 5500 });
    expect(priceRange(product({ variants: [] }))).toBeNull();
  });

  it('lists at most two warnings, most important first', () => {
    expect(productWarnings(product({ status: 'ACTIVE', variants: [variant({ active: false })] }))).toEqual(['noActiveOption', 'noPhoto']);
    expect(productWarnings(product({ status: 'DRAFT', variants: [], name: { en: 'Cookies' } }))).toEqual(['noPrice', 'noPhoto']);
    expect(productWarnings(product({ media: [{ id: 'm', kind: 'IMAGE', url: 'u', altText: { en: 'x' } }] }))).toEqual([]);
    expect(productWarnings(product({ status: 'ARCHIVED', variants: [] }))).toEqual([]);
  });
});

describe('PATCH bodies', () => {
  it('always sends name (with the Arabic) and category, and omits an empty description', () => {
    const p = product({ description: undefined });
    expect(productPatch(p, null, { status: 'DRAFT' })).toEqual({
      name: { en: 'Demo Dates pack', ar: 'علبة تمر تجريبية' },
      category: 'DATES',
      status: 'DRAFT',
    });
  });

  it('saves the form, not the server copy, when given', () => {
    const p = product();
    const form = { ...detailsOf(p), nameAr: '', descAr: 'وصف جديد ' };
    expect(productPatch(p, form)).toEqual({
      name: { en: 'Demo Dates pack' },
      category: 'DATES',
      description: { en: 'A boxed pack.', ar: 'وصف جديد' },
    });
  });

  it('sends mediaIds only when changing photos', () => {
    expect(productPatch(product(), null, { mediaIds: ['a', 'b'] })).toMatchObject({ mediaIds: ['a', 'b'] });
    expect(productPatch(product(), null)).not.toHaveProperty('mediaIds');
  });

  it('builds a full variant body with every required field', () => {
    expect(variantPatch(variant(), { priceMinor: 4000 })).toEqual({
      sku: 'DEMO-001',
      label: 'Dates pack',
      priceMinor: 4000,
      currency: 'AED',
      unit: 'item',
      active: true,
    });
  });

  it('keeps the known stock total when the API omits it', () => {
    const p = product();
    const { availableQuantity: _omit, ...fresh } = variant({ priceMinor: 4000, version: 2 });
    void _omit;
    expect(withVariant(p, fresh).variants[0]).toMatchObject({ priceMinor: 4000, availableQuantity: 94 });
    expect(withVariant(p, { ...fresh, id: 'new' }).variants[1].availableQuantity).toBe(0);
  });
});

describe('conflict merge', () => {
  const base = { nameEn: 'Dates', nameAr: 'تمر', category: 'DATES', descEn: 'Old', descAr: '' };

  it('merges changes on different fields silently', () => {
    const theirs = { ...base, category: 'FOOD' };
    const mine = { ...base, descAr: 'جديد' };
    expect(mergeDetails(base, theirs, mine)).toEqual({ merged: { ...base, category: 'FOOD', descAr: 'جديد' }, conflicts: [] });
  });

  it('reports a field changed on both sides to different values', () => {
    const theirs = { ...base, descEn: 'Theirs' };
    const mine = { ...base, descEn: 'Mine' };
    expect(mergeDetails(base, theirs, mine).conflicts).toEqual(['descEn']);
    expect(mergeDetails(base, theirs, { ...base, descEn: 'Theirs' }).conflicts).toEqual([]);
  });
});

describe('stepPrice (+/- beside a price)', () => {
  it('steps 1 AED under 20, 5 under 100, 10 above, landing on the grid', () => {
    expect(stepPrice(1240, 1)).toBe(1300);
    expect(stepPrice(1240, -1)).toBe(1200);
    expect(stepPrice(2000, 1)).toBe(2500);
    expect(stepPrice(2000, -1)).toBe(1900);
    expect(stepPrice(4500, 1)).toBe(5000);
    expect(stepPrice(10_000, -1)).toBe(9500);
    expect(stepPrice(10_000, 1)).toBe(11_000);
  });
  it('starts from nothing and never goes below 1 AED', () => {
    expect(stepPrice(null, 1)).toBe(100);
    expect(stepPrice(null, -1)).toBe(100);
    expect(stepPrice(100, -1)).toBe(100);
  });
});
