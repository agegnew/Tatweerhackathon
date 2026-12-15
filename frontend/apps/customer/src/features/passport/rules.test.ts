import { describe, expect, it } from 'vitest';
import { translate } from '@liwa/i18n';
import { challengesCopy } from './challenges-copy';
import { passportCopy } from './copy';
import {
  activeStamps,
  grantForChallenge,
  hasStarted,
  isChallengeEnded,
  isMissingRoute,
  isNotOpened,
  isPendingStamp,
  isSoldOut,
  isUsableGrant,
  rewardHref,
  stampFilterKind,
  stampKindKey,
  type ChallengeRules,
  type RewardGrant,
  type Stamp,
} from './data';
import { ApiError } from '@/core/api';
import { rewardsCopy } from './rewards-copy';
import { eligibleKinds, minimumSpend, progressUnit, rewardBenefit, rewardHeadline, rewardTerms, ruleSentences, secondsUntil } from './rules';
import { visitsCopy } from './visits-copy';

// The seeded demo challenge, as GET /v1/challenges returns it (2026-12-15).
const DEMO: ChallengeRules = {
  eligibleStampKinds: ['PURCHASE'],
  targetCount: 3,
  allowedAssurance: ['PROVIDER_VERIFIED', 'MERCHANT_CONFIRMED', 'SIMULATED'],
  allowHistoricalStamps: false,
  repeatable: false,
  ruleVersion: 1,
  eligibleBusinessIds: ['b100', 'b101', 'b102', 'b103'],
  minimumNetMerchandiseMinor: 1,
  minimumDistinctBusinesses: 3,
};

describe('ruleSentences', () => {
  it('describes the demo challenge in the spec order', () => {
    expect(ruleSentences(DEMO, '2026-12-01T00:00:00Z').map((s) => s.key)).toEqual(['onlyPurchases', 'distinct', 'anyPaid', 'fromStart', 'once']);
  });

  it('uses "in total, from at least" when fewer distinct shops than stamps are needed', () => {
    const s = ruleSentences({ ...DEMO, targetCount: 5, minimumDistinctBusinesses: 2 }, '2026-12-01T00:00:00Z');
    expect(s).toContainEqual({ key: 'totalFrom', total: 5, count: 2 });
  });

  it('lists several kinds, a minimum spend and payment limits', () => {
    const s = ruleSentences(
      {
        eligibleStampKinds: ['VISIT', 'PURCHASE', 'EXPERIENCE', 'UNKNOWN'],
        targetCount: 4,
        allowedAssurance: ['PROVIDER_VERIFIED'],
        minimumNetMerchandiseMinor: 2000,
        allowHistoricalStamps: true,
        repeatable: true,
      },
      '2026-12-01T00:00:00Z',
    );
    expect(s).toEqual([
      { key: 'severalKinds', kinds: ['PURCHASE', 'VISIT', 'EXPERIENCE'] },
      { key: 'total', total: 4 },
      { key: 'minSpend', amountMinor: 2000 },
      { key: 'noCash' },
      { key: 'noDemo' },
      { key: 'historical' },
      { key: 'repeatable' },
    ]);
  });

  it('never adds purchase rules to a visits-only challenge', () => {
    const s = ruleSentences({ eligibleStampKinds: ['VISIT'], targetCount: 1, allowedAssurance: ['PROVIDER_VERIFIED'], minimumNetMerchandiseMinor: 500 }, '2026-12-01T00:00:00Z');
    expect(s.map((x) => x.key)).toEqual(['onlyVisits']);
  });
});

describe('progressUnit and eligibleKinds', () => {
  it('counts shops when every stamp must come from a different shop', () => {
    expect(progressUnit(DEMO)).toBe('shops');
  });
  it('falls back to the single kind, then to stamps', () => {
    expect(progressUnit({ ...DEMO, minimumDistinctBusinesses: 1 })).toBe('purchases');
    expect(progressUnit({ eligibleStampKinds: ['EXPERIENCE'], targetCount: 2 })).toBe('activities');
    expect(progressUnit({ eligibleStampKinds: ['VISIT', 'PURCHASE'], targetCount: 2 })).toBe('stamps');
  });
  it('keeps known kinds only, in a stable order', () => {
    expect(eligibleKinds({ eligibleStampKinds: ['EXPERIENCE', 'FOO', 'PURCHASE'] })).toEqual(['PURCHASE', 'EXPERIENCE']);
  });
});

describe('reward helpers', () => {
  const summary = 'Demo small coffee gift: limited to 20 rewards (20 remaining), valid until 2027-02-28';
  it('splits the server summary for the card and keeps it verbatim', () => {
    expect(rewardHeadline(summary)).toBe('Demo small coffee gift');
    expect(rewardTerms(summary)).toBe('limited to 20 rewards (20 remaining), valid until 2027-02-28');
    expect(rewardHeadline('Just a gift')).toBe('Just a gift');
  });

  it('names each reward of a challenge that funds several', () => {
    const two = `${summary}; Date-farm tasting for two — demo: limited to 30 rewards (29 remaining), valid until 2027-02-28`;
    expect(two.split(';').map((c) => rewardHeadline(c))).toEqual(['Demo small coffee gift', 'Date-farm tasting for two — demo']);
  });

  it('spots a capped-out reward from the backend wording', () => {
    expect(isSoldOut('Coffee: all 20 rewards have been issued')).toBe(true);
    expect(isSoldOut(summary)).toBe(false);
    expect(isSoldOut(undefined)).toBe(false);
  });

  it('describes the benefit by kind', () => {
    const terms = { redeemingBusinessIds: ['b102'], redemptionInstructions: '' };
    expect(rewardBenefit({ kind: 'PRODUCT', terms: { ...terms, eligibleVariantIds: ['v406'] } })).toEqual({ key: 'freeItems', variantIds: ['v406'] });
    expect(rewardBenefit({ kind: 'PRODUCT', terms })).toEqual({ key: 'freeItem' });
    expect(rewardBenefit({ kind: 'DISCOUNT', terms: { ...terms, discountMinor: 500 } })).toEqual({ key: 'off', amountMinor: 500 });
    expect(rewardBenefit({ kind: 'DISCOUNT', terms: { ...terms, discountPercentBps: 1000 } })).toEqual({ key: 'percentOff', fraction: 0.1 });
    expect(rewardBenefit({ kind: 'EXPERIENCE', terms })).toEqual({ key: 'activity' });
    expect(minimumSpend({ terms: { ...terms, minimumSpendMinor: 2000 } })).toBe(2000);
    expect(minimumSpend({ terms })).toBeUndefined();
  });

  it('finds the grant a challenge produced and which grants are usable', () => {
    const grant = { id: 'g1', status: 'AVAILABLE', expiresAt: '', version: 1, definition: { challengeId: 'c1' } } as unknown as RewardGrant;
    expect(grantForChallenge([grant], 'c1')).toBe(grant);
    expect(grantForChallenge([grant], 'c2')).toBeUndefined();
    const used = { ...grant, id: 'g0', status: 'REDEEMED' } as RewardGrant;
    const second = { ...grant, id: 'g2' } as RewardGrant;
    expect(grantForChallenge([used, grant], 'c1')).toBe(grant);
    expect(rewardHref([used, grant], 'c1')).toBe('/rewards/g1');
    expect(rewardHref([grant, second], 'c1')).toBe('/rewards');
    expect(rewardHref([used], 'c1')).toBeUndefined();
    expect(isUsableGrant({ status: 'RESERVED' })).toBe(true);
    expect(isUsableGrant({ status: 'REDEEMED' })).toBe(false);
  });

  it('counts seconds up and never below zero', () => {
    const now = Date.parse('2026-12-15T10:00:00Z');
    expect(secondsUntil('2026-12-15T10:04:59.200Z', now)).toBe(300);
    expect(secondsUntil('2026-12-15T09:00:00Z', now)).toBe(0);
  });
});

describe('stamp and challenge helpers', () => {
  const stamp = (over: Partial<Stamp>): Stamp => ({
    id: 's',
    businessId: 'b',
    kind: 'PURCHASE',
    channel: 'IN_STORE',
    status: 'ACTIVE',
    awardedAt: '2026-12-14T10:00:00Z',
    assurance: 'MERCHANT_CONFIRMED',
    ...over,
  });

  it('labels visits and activities apart from purchases', () => {
    expect(stampKindKey(stamp({ kind: 'VISIT', channel: 'VISIT' }))).toBe('VISIT');
    expect(stampKindKey(stamp({ kind: 'EXPERIENCE', channel: 'EXPERIENCE' }))).toBe('EXPERIENCE');
    expect(stampKindKey(stamp({ channel: 'ONLINE' }))).toBe('ONLINE');
    expect(stampFilterKind(stamp({ channel: 'BOX' }))).toBe('PURCHASE');
    expect(stampFilterKind(stamp({ kind: 'VISIT', channel: 'VISIT' }))).toBe('VISIT');
  });

  it('keeps ACTIVE stamps, newest first', () => {
    const list = activeStamps([stamp({ id: 'a', awardedAt: '2026-12-01T00:00:00Z' }), stamp({ id: 'r', status: 'REVERSED' }), stamp({ id: 'b', awardedAt: '2026-12-10T00:00:00Z' })]);
    expect(list.map((s) => s.id)).toEqual(['b', 'a']);
  });

  it('knows pending stamp statuses', () => {
    expect(isPendingStamp('PENDING_FULFILLMENT')).toBe(true);
    expect(isPendingStamp('AWARDED')).toBe(false);
    expect(isPendingStamp(undefined)).toBe(false);
  });

  it('decides ended and started with a client clock only', () => {
    const c = { status: 'PUBLISHED', startsAt: '2026-12-01T00:00:00Z', endsAt: '2027-01-31T23:59:59Z' };
    expect(isChallengeEnded(c, null)).toBe(false);
    expect(isChallengeEnded(c, Date.parse('2027-02-01T00:00:00Z'))).toBe(true);
    expect(isChallengeEnded({ ...c, status: 'ENDED' }, null)).toBe(true);
    expect(hasStarted(c, Date.parse('2026-11-30T00:00:00Z'))).toBe(false);
    expect(hasStarted(c, null)).toBe(true);
  });

  it('reads API errors', () => {
    expect(isNotOpened(new ApiError(404, 'PASSPORT_NOT_INITIALIZED', 'x'))).toBe(true);
    expect(isMissingRoute(new ApiError(404, 'NOT_FOUND', 'Cannot GET /v1/me/visit-checkins/1'))).toBe(true);
    expect(isMissingRoute(new ApiError(404, 'NOT_FOUND', 'Challenge not found'))).toBe(false);
  });
});

describe('copy', () => {
  const keysOf = (value: unknown, prefix = ''): string[] =>
    value && typeof value === 'object'
      ? Object.entries(value as Record<string, unknown>).flatMap(([k, v]) =>
          // Plural leaves have locale-specific forms (Arabic has two/few/many): compare the leaf, not its forms.
          v && typeof v === 'object' && ('other' in (v as object)) ? [`${prefix}${k}`] : keysOf(v, `${prefix}${k}.`),
        )
      : [prefix.replace(/\.$/, '')];

  it.each([
    ['passport', passportCopy],
    ['challenges', challengesCopy],
    ['rewards', rewardsCopy],
    ['visits', visitsCopy],
  ] as const)('%s has the same keys in English and Arabic', (_name, dict) => {
    expect(keysOf(dict.ar).sort()).toEqual(keysOf(dict.en).sort());
  });

  it('chooses plural forms and fills variables', () => {
    expect(translate([challengesCopy], 'en', 'unit.shops', { count: 3, done: 1 })).toBe('1 of 3 shops');
    expect(translate([passportCopy], 'en', 'stampsCollected', { count: 1 })).toMatch(/1/);
    expect(translate([rewardsCopy], 'ar', 'atShops', { count: 2 })).toBe('في متجرين');
    expect(translate([challengesCopy], 'en', 'rules.distinct', { count: 3 })).toBe('From 3 different shops.');
  });
});
