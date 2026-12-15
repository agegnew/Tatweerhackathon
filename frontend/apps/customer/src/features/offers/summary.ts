// What an offer gives, worded from its structured rules only (UF-003: a title or image can never claim a discount the
// rules do not define). Pure: returns dictionary keys and values; useOfferText() turns them into sentences.
import type { Offer } from './types';

export type BenefitKey =
  | 'benefit.percent'
  | 'benefit.percentOn'
  | 'benefit.fixed'
  | 'benefit.fixedOn'
  | 'benefit.bogo'
  | 'benefit.bogoOn'
  | 'benefit.bundle'
  | 'benefit.bundleOn';

export type ConditionKey = 'cond.minSpend' | 'cond.passport' | 'cond.returning' | 'cond.follower' | 'cond.once' | 'cond.notStackable';

/** 1000 bps → "10", 1250 → "12.5" (Latin digits in both languages). */
export function percentLabel(bps: number): string {
  const value = bps / 100;
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

export interface BenefitParts {
  key: BenefitKey;
  /** Values still to format: amounts in fils, counts as numbers. */
  percent?: string;
  amountMinor?: number;
  buy?: number;
  free?: number;
  scoped: boolean;
}

/** The benefit, or null when the rules carry no figure (then only the merchant's title is shown, with no claim). */
export function offerBenefit(offer: Pick<Offer, 'kind' | 'rules'>): BenefitParts | null {
  const r = offer.rules;
  const scoped = r.eligibleVariantIds.length > 0;
  if (offer.kind === 'BOGO' && r.buyQuantity && r.freeQuantity) {
    return { key: scoped ? 'benefit.bogoOn' : 'benefit.bogo', buy: r.buyQuantity, free: r.freeQuantity, scoped };
  }
  if (offer.kind === 'BUNDLE' && r.buyQuantity && r.bundlePriceMinor !== undefined) {
    return { key: scoped ? 'benefit.bundleOn' : 'benefit.bundle', buy: r.buyQuantity, amountMinor: r.bundlePriceMinor, scoped };
  }
  if (r.percentBps) return { key: scoped ? 'benefit.percentOn' : 'benefit.percent', percent: percentLabel(r.percentBps), scoped };
  if (r.fixedMinor) return { key: scoped ? 'benefit.fixedOn' : 'benefit.fixed', amountMinor: r.fixedMinor, scoped };
  return null;
}

export interface ConditionParts {
  key: ConditionKey;
  amountMinor?: number;
}

/** Small print, each on its own line. `multiple`: the shop runs more than one offer (then stacking matters). */
export function offerConditions(offer: Pick<Offer, 'kind' | 'rules'>, multiple: boolean): ConditionParts[] {
  const r = offer.rules;
  const out: ConditionParts[] = [];
  if (r.minimumSpendMinor > 0) out.push({ key: 'cond.minSpend', amountMinor: r.minimumSpendMinor });
  if (r.audience === 'PASSPORT_HOLDER' || offer.kind === 'PASSPORT') out.push({ key: 'cond.passport' });
  if (r.audience === 'RETURNING_CUSTOMER' || offer.kind === 'RETURNING_CUSTOMER') out.push({ key: 'cond.returning' });
  if (r.audience === 'FOLLOWER') out.push({ key: 'cond.follower' });
  if (r.perCustomerLimit === 1) out.push({ key: 'cond.once' });
  if (r.stackable === false && multiple) out.push({ key: 'cond.notStackable' });
  return out;
}

/** The offer covers one of these variants (an empty eligible list means everything the shop sells). */
export function offerCovers(offer: Pick<Offer, 'rules'>, variantIds: readonly string[]): boolean {
  const eligible = offer.rules.eligibleVariantIds;
  return eligible.length === 0 || eligible.some((id) => variantIds.includes(id));
}

/** Product names an offer applies to, in rule order, without repeats. */
export function scopeNames(offer: Pick<Offer, 'rules'>, variantNames: ReadonlyMap<string, string>): string[] {
  const names: string[] = [];
  for (const id of offer.rules.eligibleVariantIds) {
    const name = variantNames.get(id);
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}
