// Passport reward composer model (biz-engage §3.2.3, §4.5): what the merchant types, checked like the server's
// RewardInput (strict) and turned into the request body. Pure: unit-tested in reward-form.test.ts.
import type { Challenge, Reward, RewardInput } from '../shared/api';
import { isoToUaeInput } from '../shared/dates';
import { aedToFils, bpsToPercentText, filsToAedText, parseWhole, percentToBps } from '../shared/numbers';

export type RewardKindChoice = 'DISCOUNT' | 'PRODUCT' | 'EXPERIENCE';
export const REWARD_KINDS: readonly RewardKindChoice[] = ['DISCOUNT', 'PRODUCT', 'EXPERIENCE'];

export interface RewardForm {
  challengeId: string;
  kind: RewardKindChoice;
  discountType: 'PERCENT' | 'AMOUNT';
  percent: string;
  amount: string;
  minSpend: string;
  variantIds: string[];
  instructions: string;
  quantity: string;
  /** UAE calendar day "YYYY-MM-DD"; the reward ends at 23:59:59 that day. */
  validUntil: string;
  funding: string;
  titleEn: string;
  titleAr: string;
  showAr: boolean;
}

export type RewardField =
  | 'challengeId'
  | 'percent'
  | 'amount'
  | 'minSpend'
  | 'variantIds'
  | 'instructions'
  | 'quantity'
  | 'validUntil'
  | 'funding'
  | 'titleEn'
  | 'titleAr';

/** Keys of `rewardsCopy.err`. */
export type RewardErrorKey =
  | 'challenge'
  | 'percent'
  | 'amount'
  | 'percentOrAmount'
  | 'minSpend'
  | 'products'
  | 'instructions'
  | 'quantity'
  | 'validUntil'
  | 'funding'
  | 'fundingLong'
  | 'title'
  | 'badChallenge';

export type RewardErrors = Partial<Record<RewardField, RewardErrorKey>>;

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "2027-02-28" → "2027-02-28T23:59:59+04:00" (end of that UAE day), or null when it is not a real date. */
export function endOfUaeDay(day: string): string | null {
  const m = DATE.exec(day);
  if (!m) return null;
  const [y, mo, d] = m.slice(1).map(Number);
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
  return `${day}T23:59:59+04:00`;
}

export function emptyRewardForm(now: number, challengeId = ''): RewardForm {
  return {
    challengeId,
    kind: 'EXPERIENCE',
    discountType: 'PERCENT',
    percent: '10',
    amount: '',
    minSpend: '',
    variantIds: [],
    instructions: '',
    quantity: '30',
    validUntil: isoToUaeInput(now + 30 * DAY_MS).slice(0, 10),
    funding: '',
    titleEn: '',
    titleAr: '',
    showAr: false,
  };
}

export function rewardToForm(r: Reward): RewardForm {
  const t = r.terms;
  return {
    challengeId: r.challengeId ?? '',
    kind: r.kind,
    discountType: t.discountMinor !== undefined ? 'AMOUNT' : 'PERCENT',
    percent: t.discountPercentBps !== undefined ? bpsToPercentText(t.discountPercentBps) : '10',
    amount: t.discountMinor !== undefined ? filsToAedText(t.discountMinor) : '',
    minSpend: t.minimumSpendMinor ? filsToAedText(t.minimumSpendMinor) : '',
    variantIds: [...(t.eligibleVariantIds ?? [])],
    instructions: t.redemptionInstructions ?? '',
    quantity: String(r.quantityCap),
    validUntil: isoToUaeInput(r.validUntil).slice(0, 10),
    funding: r.fundingReference ?? '',
    titleEn: r.title.en,
    titleAr: r.title.ar ?? '',
    showAr: !!r.title.ar,
  };
}

/** Challenges this shop can fund: regional ones that list it (or list nobody), published and not over; its own not ended. */
export function fundableChallenges(regional: readonly Challenge[], shop: readonly Challenge[], businessId: string, now: number): Challenge[] {
  const open = (c: Challenge) => c.status === 'PUBLISHED' && Date.parse(c.endsAt) > now;
  const eligible = (c: Challenge) => {
    const ids = c.rules.eligibleBusinessIds;
    return !ids || ids.length === 0 || ids.includes(businessId);
  };
  const out = regional.filter((c) => open(c) && eligible(c));
  for (const c of shop) if (c.status !== 'ENDED' && Date.parse(c.endsAt) > now && !out.some((x) => x.id === c.id)) out.push(c);
  return out;
}

/** Client checks mirroring RewardInput and the kind rules. `activate` adds the funding requirement. */
export function validateReward(
  form: RewardForm,
  businessId: string,
  now: number,
  opts: { activate: boolean },
): { errors: RewardErrors; input: RewardInput | null } {
  const errors: RewardErrors = {};
  const terms: RewardInput['terms'] = { redeemingBusinessIds: [businessId], redemptionInstructions: form.instructions.trim() };

  if (!form.challengeId) errors.challengeId = 'challenge';

  if (form.kind === 'DISCOUNT') {
    if (form.discountType === 'PERCENT') {
      const bps = percentToBps(form.percent);
      if (bps === null) errors.percent = 'percent';
      else terms.discountPercentBps = bps;
    } else {
      const minor = aedToFils(form.amount);
      if (minor === null || minor < 1) errors.amount = 'amount';
      else terms.discountMinor = minor;
    }
    if (form.minSpend.trim()) {
      const min = aedToFils(form.minSpend);
      if (min === null) errors.minSpend = 'minSpend';
      else if (min > 0) terms.minimumSpendMinor = min;
    }
  } else if (form.kind === 'PRODUCT') {
    const ids = [...new Set(form.variantIds)];
    if (ids.length === 0 || ids.length > 100) errors.variantIds = 'products';
    else terms.eligibleVariantIds = ids;
  }

  if (!terms.redemptionInstructions) errors.instructions = 'instructions';
  else if (terms.redemptionInstructions.length > 2000) errors.instructions = 'instructions';

  const quantityCap = parseWhole(form.quantity, 1, 1_000_000);
  if (quantityCap === null) errors.quantity = 'quantity';

  const validUntil = endOfUaeDay(form.validUntil);
  if (!validUntil || Date.parse(validUntil) <= now) errors.validUntil = 'validUntil';

  const funding = form.funding.trim();
  if (funding.length > 200) errors.funding = 'fundingLong';
  else if (opts.activate && !funding) errors.funding = 'funding';

  const titleEn = form.titleEn.trim();
  const titleAr = form.showAr ? form.titleAr.trim() : '';
  if (!titleEn || titleEn.length > 4000) errors.titleEn = 'title';
  if (titleAr.length > 4000) errors.titleAr = 'title';

  if (Object.keys(errors).length) return { errors, input: null };
  return {
    errors,
    input: {
      challengeId: form.challengeId,
      title: titleAr ? { en: titleEn, ar: titleAr } : { en: titleEn },
      kind: form.kind,
      terms,
      quantityCap: quantityCap!,
      fundingReference: funding,
      validUntil: validUntil!,
    },
  };
}
