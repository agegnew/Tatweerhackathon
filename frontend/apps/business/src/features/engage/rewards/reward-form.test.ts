import { describe, expect, it } from 'vitest';
import type { Challenge, Reward } from '../shared/api';
import { emptyRewardForm, endOfUaeDay, fundableChallenges, rewardToForm, validateReward } from './reward-form';

const NOW = Date.parse('2026-12-15T06:02:00Z');
const BIZ = '00000000-0000-4000-8000-000000000100';
const CHALLENGE = 'fa5c7c0c-56a1-4c6c-9ed3-2a00a5e6b270';

const challenge = (over: Partial<Challenge>): Challenge => ({
  id: CHALLENGE,
  programId: '00000000-0000-4000-8000-000000000002',
  title: { en: 'Meet three local makers — demo' },
  rules: { eligibleStampKinds: ['PURCHASE'], targetCount: 3, allowedAssurance: ['SIMULATED'], allowHistoricalStamps: false, repeatable: false, ruleVersion: 1 },
  startsAt: '2026-12-01T00:00:00.000Z',
  endsAt: '2027-01-31T23:59:59.000Z',
  status: 'PUBLISHED',
  ...over,
});

describe('reward form', () => {
  it('builds the strict body: redeeming here only, end of the UAE day, funding optional for a draft', () => {
    const form = { ...emptyRewardForm(NOW, CHALLENGE), titleEn: 'Free date tasting', instructions: 'Show your reward at the stall.' };
    expect(form.validUntil).toBe('2027-01-14');
    const { errors, input } = validateReward(form, BIZ, NOW, { activate: false });
    expect(errors).toEqual({});
    expect(input).toEqual({
      challengeId: CHALLENGE,
      title: { en: 'Free date tasting' },
      kind: 'EXPERIENCE',
      terms: { redeemingBusinessIds: [BIZ], redemptionInstructions: 'Show your reward at the stall.' },
      quantityCap: 30,
      fundingReference: '',
      validUntil: '2027-01-14T23:59:59+04:00',
    });
    expect(validateReward(form, BIZ, NOW, { activate: true }).errors).toEqual({ funding: 'funding' });
  });

  it('checks each kind like the server', () => {
    const base = { ...emptyRewardForm(NOW, CHALLENGE), titleEn: 'Gift', instructions: 'At the stall', funding: 'We cover 30' };
    const discount = validateReward({ ...base, kind: 'DISCOUNT', discountType: 'AMOUNT', amount: '5', minSpend: '20' }, BIZ, NOW, { activate: true });
    expect(discount.input?.terms).toMatchObject({ discountMinor: 500, minimumSpendMinor: 2000 });
    expect(discount.input?.terms).not.toHaveProperty('discountPercentBps');
    expect(validateReward({ ...base, kind: 'PRODUCT' }, BIZ, NOW, { activate: false }).errors).toEqual({ variantIds: 'products' });
    expect(validateReward({ ...base, challengeId: '', validUntil: '2026-12-01', quantity: '0' }, BIZ, NOW, { activate: false }).errors).toEqual({
      challengeId: 'challenge',
      validUntil: 'validUntil',
      quantity: 'quantity',
    });
    expect(endOfUaeDay('2027-02-30')).toBeNull();
  });

  it('round-trips a stored reward and lists only fundable challenges', () => {
    const reward: Reward = {
      id: '2984b52f-ddec-4214-a08e-dec1cbb29b68',
      challengeId: CHALLENGE,
      title: { en: 'Date-farm tasting for two — demo', ar: 'تذوق' },
      kind: 'EXPERIENCE',
      terms: { redeemingBusinessIds: [BIZ], redemptionInstructions: 'Show this reward.' },
      quantityCap: 30,
      fundingReference: 'PP covers 30',
      validUntil: '2027-02-28T19:59:59.000Z',
      status: 'ACTIVE',
      issuedCount: 1,
    };
    expect(rewardToForm(reward)).toMatchObject({ validUntil: '2027-02-28', showAr: true, quantity: '30' });
    const list = fundableChallenges(
      [
        challenge({}),
        challenge({ id: 'other-shops', rules: { ...challenge({}).rules, eligibleBusinessIds: ['00000000-0000-4000-8000-000000000101'] } }),
        challenge({ id: 'over', endsAt: '2026-12-10T00:00:00.000Z' }),
        challenge({ id: 'draft', status: 'DRAFT' }),
      ],
      [],
      BIZ,
      NOW,
    );
    expect(list.map((c) => c.id)).toEqual([CHALLENGE]);
  });
});
