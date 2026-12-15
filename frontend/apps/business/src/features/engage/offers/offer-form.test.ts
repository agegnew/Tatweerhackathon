import { describe, expect, it } from 'vitest';
import type { Offer } from '../shared/api';
import { copyOfferForm, emptyOfferForm, formFieldOf, offerToForm, suggestTitle, termsChanged, validateOffer } from './offer-form';

const NOW = Date.parse('2026-12-15T06:02:00Z'); // 10:02 in the UAE
const DATES = '00000000-0000-4000-8000-000000000400';

const offer: Offer = {
  id: 'a6997600-889b-49ff-931e-24546a5ba987',
  businessId: '00000000-0000-4000-8000-000000000100',
  title: { en: '10% off dates', ar: 'خصم على التمر' },
  kind: 'PERCENT',
  rules: { eligibleVariantIds: [DATES], percentBps: 1500, minimumSpendMinor: 3000, audience: 'ALL', perCustomerLimit: 1, maxRedemptions: 50, stackable: false },
  startsAt: '2027-01-10T03:00:00.000Z',
  endsAt: '2027-01-20T18:00:00.000Z',
  status: 'DRAFT',
  version: 2,
};

describe('offer form', () => {
  it('a new form is valid once titled, and sends only the chosen kind with stackable false', () => {
    const form = { ...emptyOfferForm(NOW), titleEn: '10% off everything' };
    expect(form.start).toBe('2026-12-15T10:15');
    expect(form.end).toBe('2026-12-22T22:00');
    const { errors, input } = validateOffer(form, NOW, { requireFutureEnd: true });
    expect(errors).toEqual({});
    expect(input).toEqual({
      title: { en: '10% off everything' },
      kind: 'PERCENT',
      rules: { eligibleVariantIds: [], minimumSpendMinor: 0, audience: 'ALL', perCustomerLimit: 1, maxRedemptions: 50, stackable: false, percentBps: 1000 },
      startsAt: '2026-12-15T10:15:00+04:00',
      endsAt: '2026-12-22T22:00:00+04:00',
    });
    expect(input!.rules).not.toHaveProperty('fixedMinor');
  });

  it('round-trips an API offer', () => {
    const form = offerToForm(offer);
    expect(form).toMatchObject({ kind: 'PERCENT', percent: '15', scope: 'SOME', variantIds: [DATES], minSpend: '30', start: '2027-01-10T07:00', end: '2027-01-20T22:00', showAr: true });
    const { input } = validateOffer(form, NOW, { requireFutureEnd: false });
    expect(termsChanged(offer, input!)).toBe(false);
    expect(termsChanged(offer, { ...input!, rules: { ...input!.rules, percentBps: 2000 } })).toBe(true);
    expect(termsChanged(offer, { ...input!, title: { en: 'Renamed' } })).toBe(false);
  });

  it('mirrors the server rules', () => {
    const bad = {
      ...emptyOfferForm(NOW),
      kind: 'BUNDLE' as const,
      bundleSize: '1',
      bundlePrice: '0',
      perCustomer: '60',
      maxTotal: '50',
      scope: 'SOME' as const,
      variantIds: [],
      end: '2026-12-15T09:00',
    };
    const { errors, input } = validateOffer(bad, NOW, { requireFutureEnd: true });
    expect(input).toBeNull();
    expect(errors).toMatchObject({ bundleSize: 'bundleSize', bundlePrice: 'bundlePrice', perCustomer: 'perOverTotal', variantIds: 'chooseProducts', end: 'endBeforeStart', titleEn: 'title' });
    const long = { ...emptyOfferForm(NOW), titleEn: 'x', end: '2028-01-01T10:00' };
    expect(validateOffer(long, NOW, { requireFutureEnd: true }).errors.end).toBe('tooLong');
    const past = { ...emptyOfferForm(NOW), titleEn: 'x', start: '2026-12-01T10:00', end: '2026-12-10T10:00' };
    expect(validateOffer(past, NOW, { requireFutureEnd: true }).errors.end).toBe('expired');
    expect(validateOffer(past, NOW, { requireFutureEnd: false }).errors.end).toBeUndefined();
  });

  it('copy keeps the terms with a fresh window', () => {
    const form = copyOfferForm({ ...offer, status: 'ENDED' }, NOW);
    expect(form.percent).toBe('15');
    expect(form.start).toBe('2026-12-15T10:15');
  });

  it('maps server field paths and suggests titles', () => {
    expect(formFieldOf('rules.perCustomerLimit')).toBe('perCustomer');
    expect(formFieldOf('endsAt')).toBe('end');
    const form = { ...emptyOfferForm(NOW), percent: '15' };
    expect(suggestTitle(form, { en: 'Dates pack', ar: 'علبة تمر' }, 'en')).toBe('15% off Dates pack');
    expect(suggestTitle(form, { en: 'Dates pack', ar: 'علبة تمر' }, 'ar')).toBe('خصم 15% على علبة تمر');
    expect(suggestTitle({ ...form, kind: 'BUNDLE', bundleSize: '2', bundlePrice: '40' }, null, 'en')).toBe('2 for AED 40');
  });
});
