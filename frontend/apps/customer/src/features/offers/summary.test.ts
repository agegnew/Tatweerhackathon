import { describe, expect, it } from 'vitest';
import { offerBenefit, offerConditions, offerCovers, percentLabel, scopeNames } from './summary';
import type { Offer } from './types';

const coffeeWeek: Pick<Offer, 'kind' | 'rules'> = {
  kind: 'PERCENT',
  rules: {
    eligibleVariantIds: ['v-coffee'],
    percentBps: 1000,
    minimumSpendMinor: 0,
    audience: 'ALL',
    perCustomerLimit: 1,
    maxRedemptions: 200,
    stackable: false,
  },
};

describe('offer wording from the rules only', () => {
  it('turns basis points into a percent', () => {
    expect(percentLabel(1000)).toBe('10');
    expect(percentLabel(1250)).toBe('12.5');
  });

  it('names the benefit and its scope', () => {
    expect(offerBenefit(coffeeWeek)).toEqual({ key: 'benefit.percentOn', percent: '10', scoped: true });
    expect(offerBenefit({ ...coffeeWeek, rules: { ...coffeeWeek.rules, eligibleVariantIds: [] } })?.key).toBe('benefit.percent');
    expect(offerBenefit({ kind: 'BOGO', rules: { ...coffeeWeek.rules, percentBps: undefined, buyQuantity: 2, freeQuantity: 1 } })).toMatchObject({ key: 'benefit.bogoOn', buy: 2, free: 1 });
  });

  it('claims nothing when the rules carry no figure', () => {
    expect(offerBenefit({ kind: 'PASSPORT', rules: { ...coffeeWeek.rules, percentBps: undefined } })).toBeNull();
  });

  it('lists conditions, and stacking only when the shop runs several offers', () => {
    expect(offerConditions(coffeeWeek, false).map((c) => c.key)).toEqual(['cond.once']);
    expect(offerConditions(coffeeWeek, true).map((c) => c.key)).toEqual(['cond.once', 'cond.notStackable']);
    expect(offerConditions({ ...coffeeWeek, rules: { ...coffeeWeek.rules, minimumSpendMinor: 5000, audience: 'PASSPORT_HOLDER' } }, false)).toEqual([
      { key: 'cond.minSpend', amountMinor: 5000 },
      { key: 'cond.passport' },
      { key: 'cond.once' },
    ]);
  });

  it('knows which variants an offer covers', () => {
    expect(offerCovers(coffeeWeek, ['v-honey', 'v-coffee'])).toBe(true);
    expect(offerCovers(coffeeWeek, ['v-honey'])).toBe(false);
    expect(offerCovers({ rules: { ...coffeeWeek.rules, eligibleVariantIds: [] } }, ['anything'])).toBe(true);
    expect(scopeNames(coffeeWeek, new Map([['v-coffee', 'Roasted coffee']]))).toEqual(['Roasted coffee']);
  });
});
