// Copied from backend/src/features/offers/offer-math.spec.ts: the client port must give the server's numbers.
import { describe, expect, it } from 'vitest';
import { allocateProportionally, computeOfferDiscount, missingUnits, type MathKind, type MathLine, type MathRules } from './offer-math';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';

function line(index: number, variantId: string, quantity: number, unitPriceMinor: number): MathLine {
  return { index, variantId, quantity, unitPriceMinor, lineSubtotalMinor: quantity * unitPriceMinor };
}
function rules(over: Partial<MathRules> = {}): MathRules {
  return { eligibleVariantIds: [], minimumSpendMinor: 0, ...over };
}

function prng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('offer math (client port of the server math)', () => {
  it('allocates proportionally, exactly, ties to the lower index', () => {
    expect(allocateProportionally(10, [10, 10, 10])).toEqual([4, 3, 3]);
    expect(allocateProportionally(0, [5, 7])).toEqual([0, 0]);
    expect(allocateProportionally(12, [5, 7])).toEqual([5, 7]);
    expect(() => allocateProportionally(13, [5, 7])).toThrow();
    const rnd = prng(42);
    for (let n = 0; n < 300; n++) {
      const weights = Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => Math.floor(rnd() * 1_000_000));
      const sum = weights.reduce((s, w) => s + w, 0);
      const total = Math.floor(rnd() * (sum + 1));
      const shares = allocateProportionally(total, weights);
      expect(shares.reduce((s, x) => s + x, 0)).toBe(total);
      shares.forEach((x, i) => {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(weights[i]);
      });
    }
  });

  it('PERCENT: floor of the eligible subtotal, eligible lines only', () => {
    const lines = [line(0, A, 3, 333), line(1, B, 1, 1001), line(2, C, 2, 250)];
    const out = computeOfferDiscount('PERCENT', rules({ percentBps: 1500, eligibleVariantIds: [A, B] }), lines);
    expect(out).toMatchObject({ ok: true, totalMinor: 300 });
    if (!out.ok) throw new Error('expected discount');
    expect(out.lineDiscounts.map((d) => d.index)).toEqual([0, 1]);
  });

  it('spec example: 2 × Dates pack AED 20 at 10 % → AED 4 off', () => {
    const out = computeOfferDiscount('PERCENT', rules({ percentBps: 1000, minimumSpendMinor: 3000 }), [line(0, A, 2, 2000)]);
    expect(out).toMatchObject({ ok: true, totalMinor: 400 });
  });

  it('FIXED: capped at the eligible subtotal', () => {
    const lines = [line(0, A, 1, 700), line(1, B, 2, 150)];
    expect(computeOfferDiscount('FIXED', rules({ fixedMinor: 500 }), lines)).toMatchObject({ ok: true, totalMinor: 500 });
    expect(computeOfferDiscount('FIXED', rules({ fixedMinor: 99_999 }), lines)).toMatchObject({ ok: true, totalMinor: 1000 });
  });

  it('BOGO: cheapest units are free; not enough units is QUANTITY_NOT_MET', () => {
    const r = rules({ buyQuantity: 2, freeQuantity: 1 });
    expect(computeOfferDiscount('BOGO', r, [line(0, A, 2, 500)])).toEqual({ ok: false, reason: 'QUANTITY_NOT_MET' });
    expect(missingUnits('BOGO', r, [line(0, A, 2, 500)])).toBe(1);
    const out = computeOfferDiscount('BOGO', r, [line(0, A, 4, 500), line(1, B, 3, 200)]);
    expect(out).toEqual({ ok: true, lineDiscounts: [{ index: 1, discountMinor: 400 }], totalMinor: 400 });
  });

  it('BUNDLE: most expensive grouped first; worse-than-list bundles give nothing', () => {
    const r = rules({ buyQuantity: 3, bundlePriceMinor: 1000 });
    expect(computeOfferDiscount('BUNDLE', r, [line(0, A, 2, 500), line(1, B, 2, 300)])).toMatchObject({ ok: true, totalMinor: 300 });
    expect(computeOfferDiscount('BUNDLE', r, [line(0, A, 3, 300)])).toEqual({ ok: false, reason: 'NO_DISCOUNT' });
    expect(computeOfferDiscount('BUNDLE', r, [line(0, A, 2, 900)])).toEqual({ ok: false, reason: 'QUANTITY_NOT_MET' });
  });

  it('scope and minimum spend are explicit reasons', () => {
    const lines = [line(0, A, 1, 1000)];
    expect(computeOfferDiscount('PERCENT', rules({ percentBps: 1000, eligibleVariantIds: [B] }), lines)).toEqual({ ok: false, reason: 'NO_ELIGIBLE_ITEMS' });
    expect(computeOfferDiscount('PERCENT', rules({ percentBps: 1000, minimumSpendMinor: 1001 }), lines)).toEqual({ ok: false, reason: 'MINIMUM_SPEND_NOT_MET' });
    expect(computeOfferDiscount('PERCENT', rules({ percentBps: 1 }), [line(0, A, 1, 99)])).toEqual({ ok: false, reason: 'NO_DISCOUNT' });
  });

  it('property: never beyond a line, ineligible lines untouched', () => {
    const rnd = prng(7);
    const kinds: Array<[MathKind, Partial<MathRules>]> = [
      ['PERCENT', { percentBps: 1 + Math.floor(rnd() * 10000) }],
      ['FIXED', { fixedMinor: 1 + Math.floor(rnd() * 50_000) }],
      ['BOGO', { buyQuantity: 1 + Math.floor(rnd() * 3), freeQuantity: 1 + Math.floor(rnd() * 2) }],
      ['BUNDLE', { buyQuantity: 2 + Math.floor(rnd() * 3), bundlePriceMinor: 1 + Math.floor(rnd() * 5000) }],
    ];
    for (let n = 0; n < 300; n++) {
      const [kind, benefit] = kinds[n % kinds.length];
      const variants = [A, B, C];
      const lines = Array.from({ length: 1 + Math.floor(rnd() * 3) }, (_, i) => line(i, variants[i], 1 + Math.floor(rnd() * 6), 1 + Math.floor(rnd() * 5000)));
      const scope = rnd() < 0.5 ? [] : [variants[Math.floor(rnd() * lines.length)]];
      const out = computeOfferDiscount(kind, rules({ ...benefit, eligibleVariantIds: scope }), lines);
      if (!out.ok) continue;
      for (const d of out.lineDiscounts) {
        const l = lines[d.index];
        expect(d.discountMinor).toBeGreaterThan(0);
        expect(d.discountMinor).toBeLessThanOrEqual(l.lineSubtotalMinor);
        if (scope.length) expect(scope).toContain(l.variantId);
      }
    }
  });
});
