import { describe, expect, it } from 'vitest';
import { offerSavingMinor } from './offer-estimate';
import type { PublicOffer } from './types';

const offer = (kind: string, rules: PublicOffer['rules']): PublicOffer => ({ id: 'o', title: 'x', kind, rules });
const lines = [
  { variantId: 'dates', unitPriceMinor: 2000, quantity: 2 },
  { variantId: 'honey', unitPriceMinor: 4000, quantity: 1 },
];

describe('offerSavingMinor', () => {
  it('takes a percentage off every eligible line (10% of AED 80 is AED 8)', () => {
    expect(offerSavingMinor(offer('PERCENT', { percentBps: 1000, eligibleVariantIds: [] }), lines)).toBe(800);
  });

  it('only counts eligible items', () => {
    expect(offerSavingMinor(offer('PERCENT', { percentBps: 1000, eligibleVariantIds: ['honey'] }), lines)).toBe(400);
    expect(offerSavingMinor(offer('PERCENT', { percentBps: 1000, eligibleVariantIds: ['karak'] }), lines)).toBe(0);
  });

  it('needs the minimum spend', () => {
    expect(offerSavingMinor(offer('FIXED', { fixedMinor: 500, minimumSpendMinor: 10_000 }), lines)).toBe(0);
    expect(offerSavingMinor(offer('FIXED', { fixedMinor: 500, minimumSpendMinor: 8_000 }), lines)).toBe(500);
  });

  it('never takes more than the eligible items cost', () => {
    expect(offerSavingMinor(offer('FIXED', { fixedMinor: 99_999, eligibleVariantIds: ['dates'] }), lines)).toBe(4000);
  });

  it('gives the cheapest units free on buy-X-get-Y', () => {
    expect(offerSavingMinor(offer('BOGO', { buyQuantity: 2, freeQuantity: 1 }), lines)).toBe(2000);
    expect(offerSavingMinor(offer('BOGO', { buyQuantity: 3, freeQuantity: 1 }), lines)).toBe(0);
  });

  it('prices bundles from the most expensive units', () => {
    expect(offerSavingMinor(offer('BUNDLE', { buyQuantity: 2, bundlePriceMinor: 5000 }), lines)).toBe(1000);
  });

  it('is 0 without an offer', () => {
    expect(offerSavingMinor(null, lines)).toBe(0);
  });
});
