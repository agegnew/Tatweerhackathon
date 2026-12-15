// Liwa Box builder checks: what the form sends, what it blocks before a round trip, and when an edit is material.
import { describe, expect, it } from 'vitest';
import type { Campaign } from '@liwa/api-client';
import { buildInput, emptyForm, materialChange, missingTerms, parseCount, parseMoney, type CheckT, type TermsForm } from './terms';

const ZONE = 'Asia/Dubai';
const t: CheckT = (key) => key;

function form(over: Partial<TermsForm> = {}): TermsForm {
  return {
    ...emptyForm(ZONE),
    nameEn: 'Winter Liwa Box',
    startDate: '2026-12-25',
    startTime: '10:00',
    endDate: '2026-12-27',
    endTime: '22:00',
    ...over,
  };
}

describe('parsing', () => {
  it('reads Arabic-Indic digits and refuses junk', () => {
    expect(parseCount('١٢')).toBe(12);
    expect(parseCount('1.5')).toBeNull();
    expect(parseMoney('200')).toBe(20000);
    expect(parseMoney('abc')).toBeNull();
  });
});

describe('buildInput', () => {
  it('sends a draft with the default rules and UAE-offset times', () => {
    const { input, errors } = buildInput(form({ price: '200' }), ZONE, t);
    expect(errors).toEqual({});
    expect(input?.startsAt).toBe('2026-12-25T10:00:00+04:00');
    expect(input?.priceMinor).toBe(20000);
    expect(input?.rules).toEqual({
      itemCount: 10,
      minimumDistinctBusinesses: 3,
      maximumDistinctBusinesses: 4,
      maximumPerSku: 1,
      maxBoxes: 10,
      allowOtherPromotions: false,
    });
    // No operator yet: the fulfillment plan and cost limits are left for later.
    expect(input?.fulfillmentPlan).toBeUndefined();
    expect(input?.costPolicy).toBeUndefined();
  });

  it('marks the plan simulated once an operator is named', () => {
    const { input } = buildInput(form({ operatorName: 'Liwa hub', coverage: ['Liwa'] }), ZONE, t);
    expect(input?.fulfillmentPlan).toMatchObject({ mode: 'HUB_PICKUP', operatorName: 'Liwa hub', deliveryMinor: 0, isSimulated: true });
  });

  it('blocks impossible rules and windows before the server sees them', () => {
    expect(buildInput(form({ minShops: '5', maxShops: '4' }), ZONE, t).errors.minShops).toBe('builder.check.minMax');
    expect(buildInput(form({ maxPerSku: '11' }), ZONE, t).errors.maxPerSku).toBe('builder.check.perSku');
    expect(buildInput(form({ endDate: '2026-12-24' }), ZONE, t).errors.end).toBe('builder.check.endAfter');
    expect(buildInput(form({ endDate: '2028-01-01' }), ZONE, t).errors.end).toBe('builder.check.tooLong');
    expect(buildInput(form({ nameEn: '  ' }), ZONE, t).errors.nameEn).toBe('builder.check.nameEn');
  });

  it('wants all five cost limits or none', () => {
    const { input, errors } = buildInput(form({ packaging: '5' }), ZONE, t);
    expect(input).toBeNull();
    expect(errors.reserve).toBe('builder.partial');
  });
});

describe('materialChange', () => {
  const base = buildInput(form({ price: '200' }), ZONE, t).input!;
  const campaign = { ...base, id: 'c1', regionId: 'r1', status: 'DRAFT', version: 1, eligibleProducts: [] } as unknown as Campaign;

  it('ignores a rename and omitted groups', () => {
    expect(materialChange(campaign, { ...base, name: { en: 'Renamed' } })).toBe(false);
    expect(materialChange(campaign, { ...base, priceMinor: undefined })).toBe(false);
  });

  it('sees a price or rule change', () => {
    expect(materialChange(campaign, { ...base, priceMinor: 25000 })).toBe(true);
    expect(materialChange(campaign, { ...base, rules: { ...base.rules!, maxBoxes: 20 } })).toBe(true);
  });

  it('lists the groups a publish still needs', () => {
    expect(missingTerms(campaign)).toEqual(['fulfillmentPlan', 'costPolicy']);
  });
});

describe('editing a loaded campaign', () => {
  it('keeps :59:59 instants when the date and time fields are untouched', () => {
    const loaded = buildInput(form({ price: '200' }), ZONE, t).input!;
    const campaign = { ...loaded, startsAt: '2026-12-25T06:00:00.000Z', endsAt: '2026-12-27T19:59:59.000Z' } as unknown as Campaign;
    const edited = buildInput({ ...form({ price: '200', endTime: '23:59' }), loadedIso: { start: campaign.startsAt, end: campaign.endsAt } }, ZONE, t);
    expect(edited.input?.endsAt).toBe('2026-12-27T19:59:59.000Z');
    expect(edited.input?.startsAt).toBe('2026-12-25T06:00:00.000Z');
  });

  it('uses the new wall time once the merchant changes it', () => {
    const edited = buildInput({ ...form({ price: '200', endTime: '21:00' }), loadedIso: { end: '2026-12-27T19:59:59.000Z' } }, ZONE, t);
    expect(edited.input?.endsAt).toBe('2026-12-27T21:00:00+04:00');
  });
});
