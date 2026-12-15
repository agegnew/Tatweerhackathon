// Pure display helpers for challenges and rewards (cust-loyalty §2.6, §2.7). They turn server rules into sentence keys
// for the copy dictionaries. Display only: progress always comes from the server's `challengeProgress`, never from here.
import type { ChallengeRules, RewardDefinition, StampKind } from './data';

const KIND_ORDER: readonly StampKind[] = ['PURCHASE', 'VISIT', 'EXPERIENCE'];

/** The eligible kinds the API listed, known ones only, in a stable order. */
export function eligibleKinds(rules: Pick<ChallengeRules, 'eligibleStampKinds'>): StampKind[] {
  const set = new Set(rules.eligibleStampKinds);
  return KIND_ORDER.filter((k) => set.has(k));
}

export type RuleSentence =
  | { key: 'onlyPurchases' | 'onlyVisits' | 'onlyActivities' }
  | { key: 'severalKinds'; kinds: StampKind[] }
  | { key: 'distinct'; count: number }
  | { key: 'totalFrom'; total: number; count: number }
  | { key: 'total'; total: number }
  | { key: 'anyPaid' }
  | { key: 'minSpend'; amountMinor: number }
  | { key: 'noCash' | 'noDemo' }
  | { key: 'fromStart'; date: string }
  | { key: 'historical' | 'once' | 'repeatable' };

/** "What counts", one sentence per rule field (spec §2.6 table). */
export function ruleSentences(rules: ChallengeRules, startsAt: string): RuleSentence[] {
  const out: RuleSentence[] = [];
  const kinds = eligibleKinds(rules);
  if (kinds.length === 1) out.push({ key: kinds[0] === 'PURCHASE' ? 'onlyPurchases' : kinds[0] === 'VISIT' ? 'onlyVisits' : 'onlyActivities' });
  else if (kinds.length > 1) out.push({ key: 'severalKinds', kinds });

  const target = rules.targetCount;
  const distinct = rules.minimumDistinctBusinesses ?? 0;
  if (distinct > 1 && distinct >= target) out.push({ key: 'distinct', count: distinct });
  else if (distinct > 1) out.push({ key: 'totalFrom', total: target, count: distinct });
  else if (target > 1) out.push({ key: 'total', total: target });

  const purchases = kinds.includes('PURCHASE');
  if (purchases && rules.minimumNetMerchandiseMinor !== undefined) {
    out.push(rules.minimumNetMerchandiseMinor <= 1 ? { key: 'anyPaid' } : { key: 'minSpend', amountMinor: rules.minimumNetMerchandiseMinor });
  }
  if (purchases && rules.allowedAssurance) {
    if (!rules.allowedAssurance.includes('MERCHANT_CONFIRMED')) out.push({ key: 'noCash' });
    if (!rules.allowedAssurance.includes('SIMULATED')) out.push({ key: 'noDemo' });
  }
  if (rules.allowHistoricalStamps === false) out.push({ key: 'fromStart', date: startsAt });
  else if (rules.allowHistoricalStamps === true) out.push({ key: 'historical' });
  if (rules.repeatable === false) out.push({ key: 'once' });
  else if (rules.repeatable === true) out.push({ key: 'repeatable' });
  return out;
}

export type ProgressUnit = 'shops' | 'purchases' | 'visits' | 'activities' | 'stamps';

/** The noun next to "1 of 3": shops when every stamp must come from a different shop, else the kind. */
export function progressUnit(rules: ChallengeRules): ProgressUnit {
  const distinct = rules.minimumDistinctBusinesses ?? 0;
  if (distinct > 1 && distinct >= rules.targetCount) return 'shops';
  const kinds = eligibleKinds(rules);
  if (kinds.length === 1) return kinds[0] === 'VISIT' ? 'visits' : kinds[0] === 'EXPERIENCE' ? 'activities' : 'purchases';
  return 'stamps';
}

/** The card's short reward line: the first clause of the server's summary ("Demo small coffee gift"). */
export function rewardHeadline(summary: string): string {
  const first = summary.split(';')[0].trim();
  const colon = first.indexOf(':');
  return colon > 0 ? first.slice(0, colon).trim() : first;
}

/** The rest of the first clause ("limited to 20 rewards (19 remaining), valid until 2027-02-28"), shown verbatim. */
export function rewardTerms(summary: string): string {
  const first = summary.split(';')[0].trim();
  const colon = first.indexOf(':');
  return colon > 0 ? first.slice(colon + 1).trim() : '';
}

export type Benefit =
  | { key: 'off'; amountMinor: number }
  | { key: 'percentOff'; fraction: number }
  | { key: 'freeItems'; variantIds: string[] }
  | { key: 'freeItem' }
  | { key: 'activity' }
  | { key: 'gift' };

/** What the reward gives (spec §2.7 "Benefit line"). */
export function rewardBenefit(def: Pick<RewardDefinition, 'kind' | 'terms'>): Benefit {
  const t = def.terms ?? { redeemingBusinessIds: [], redemptionInstructions: '' };
  if (def.kind === 'DISCOUNT') {
    if (typeof t.discountMinor === 'number' && t.discountMinor > 0) return { key: 'off', amountMinor: t.discountMinor };
    if (typeof t.discountPercentBps === 'number' && t.discountPercentBps > 0) return { key: 'percentOff', fraction: t.discountPercentBps / 10_000 };
    return { key: 'gift' };
  }
  if (def.kind === 'PRODUCT') return t.eligibleVariantIds?.length ? { key: 'freeItems', variantIds: t.eligibleVariantIds } : { key: 'freeItem' };
  if (def.kind === 'EXPERIENCE') return { key: 'activity' };
  return { key: 'gift' };
}

export function minimumSpend(def: Pick<RewardDefinition, 'terms'>): number | undefined {
  const m = def.terms?.minimumSpendMinor;
  return typeof m === 'number' && m > 0 ? m : undefined;
}

/** Seconds left until an ISO instant, rounded up (0 when past). */
export function secondsUntil(iso: string, now: number): number {
  return Math.max(0, Math.ceil((Date.parse(iso) - now) / 1000));
}
