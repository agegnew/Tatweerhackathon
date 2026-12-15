// The offer composer's form model (biz-engage §3.2.2): what the merchant types, validated like the server
// (offer-terms.ts) before anything is sent, then turned into the strict OfferInput. Fields of other kinds are never
// sent (the server rejects them), `stackable` is always false. Pure: unit-tested in offer-form.test.ts.
import type { Offer, OfferAudience, OfferInput } from '../shared/api';
import { DAY, defaultOfferWindow, isoToUaeInput, uaeInputToIso, uaeInputToMs } from '../shared/dates';
import { aedToFils, bpsToPercentText, filsToAedText, parseWhole, percentToBps } from '../shared/numbers';
import type { MathKind, MathRules } from './offer-math';

export type EditableKind = 'PERCENT' | 'FIXED' | 'BOGO' | 'BUNDLE';
export const EDITABLE_KINDS: readonly EditableKind[] = ['PERCENT', 'FIXED', 'BOGO', 'BUNDLE'];
export const AUDIENCES: readonly OfferAudience[] = ['ALL', 'FOLLOWER', 'RETURNING_CUSTOMER', 'PASSPORT_HOLDER'];

export interface OfferForm {
  kind: EditableKind;
  percent: string;
  fixed: string;
  buy: string;
  free: string;
  bundleSize: string;
  bundlePrice: string;
  scope: 'ALL' | 'SOME';
  variantIds: string[];
  audience: OfferAudience;
  minSpend: string;
  perCustomer: string;
  maxTotal: string;
  start: string;
  end: string;
  titleEn: string;
  titleAr: string;
  showAr: boolean;
}

export type OfferField =
  | 'kind'
  | 'percent'
  | 'fixed'
  | 'buy'
  | 'free'
  | 'bundleSize'
  | 'bundlePrice'
  | 'variantIds'
  | 'minSpend'
  | 'perCustomer'
  | 'maxTotal'
  | 'start'
  | 'end'
  | 'titleEn'
  | 'titleAr';

/** Keys of `offersCopy.err`. */
export type OfferErrorKey =
  | 'percent'
  | 'fixed'
  | 'buy'
  | 'free'
  | 'bundleSize'
  | 'bundlePrice'
  | 'bundleMath'
  | 'chooseProducts'
  | 'minSpend'
  | 'perCustomer'
  | 'perOverTotal'
  | 'total'
  | 'invalidDate'
  | 'endBeforeStart'
  | 'tooLong'
  | 'expired'
  | 'title'
  | 'titleLong'
  | 'noSellable'
  | 'variantUnavailable';

export type OfferErrors = Partial<Record<OfferField, OfferErrorKey>>;

export const TITLE_MAX = 4000;
export const TITLE_SOFT = 80;
const MAX_DAYS = 366;
const MIN_YEAR_MS = Date.UTC(2000, 0, 1);
const MAX_YEAR_MS = Date.UTC(2100, 11, 31, 23, 59);

export function emptyOfferForm(now: number): OfferForm {
  const w = defaultOfferWindow(now);
  return {
    kind: 'PERCENT',
    percent: '10',
    fixed: '',
    buy: '1',
    free: '1',
    bundleSize: '2',
    bundlePrice: '',
    scope: 'ALL',
    variantIds: [],
    audience: 'ALL',
    minSpend: '0',
    perCustomer: '1',
    maxTotal: '50',
    start: w.start,
    end: w.end,
    titleEn: '',
    titleAr: '',
    showAr: false,
  };
}

/** The form of an existing offer. PASSPORT / RETURNING_CUSTOMER kinds become percent or amount (same terms). */
export function offerToForm(o: Offer): OfferForm {
  const r = o.rules;
  const kind: EditableKind =
    o.kind === 'BOGO' || o.kind === 'BUNDLE' || o.kind === 'PERCENT' || o.kind === 'FIXED' ? o.kind : r.percentBps !== undefined ? 'PERCENT' : 'FIXED';
  return {
    kind,
    percent: r.percentBps !== undefined ? bpsToPercentText(r.percentBps) : '10',
    fixed: r.fixedMinor !== undefined ? filsToAedText(r.fixedMinor) : '',
    buy: String(o.kind === 'BOGO' ? (r.buyQuantity ?? 1) : 1),
    free: String(r.freeQuantity ?? 1),
    bundleSize: String(o.kind === 'BUNDLE' ? (r.buyQuantity ?? 2) : 2),
    bundlePrice: r.bundlePriceMinor !== undefined ? filsToAedText(r.bundlePriceMinor) : '',
    scope: r.eligibleVariantIds.length ? 'SOME' : 'ALL',
    variantIds: [...r.eligibleVariantIds],
    audience: o.kind === 'PASSPORT' ? 'PASSPORT_HOLDER' : o.kind === 'RETURNING_CUSTOMER' ? 'RETURNING_CUSTOMER' : r.audience,
    minSpend: filsToAedText(r.minimumSpendMinor),
    perCustomer: String(r.perCustomerLimit),
    maxTotal: String(r.maxRedemptions),
    start: isoToUaeInput(o.startsAt),
    end: isoToUaeInput(o.endsAt),
    titleEn: o.title.en,
    titleAr: o.title.ar ?? '',
    showAr: !!o.title.ar,
  };
}

/** "Copy as new offer": same terms and title, a fresh default window. */
export function copyOfferForm(o: Offer, now: number): OfferForm {
  const w = defaultOfferWindow(now);
  return { ...offerToForm(o), start: w.start, end: w.end };
}

/** The benefit and scope as the shared math sees them, or null while the benefit is not a valid number yet. */
export function mathOf(form: OfferForm): { kind: MathKind; rules: MathRules } | null {
  const minimumSpendMinor = aedToFils(form.minSpend || '0') ?? 0;
  const eligibleVariantIds = form.scope === 'SOME' ? form.variantIds : [];
  const base = { eligibleVariantIds, minimumSpendMinor };
  switch (form.kind) {
    case 'PERCENT': {
      const percentBps = percentToBps(form.percent);
      return percentBps === null ? null : { kind: 'PERCENT', rules: { ...base, percentBps } };
    }
    case 'FIXED': {
      const fixedMinor = aedToFils(form.fixed);
      return fixedMinor === null || fixedMinor < 1 ? null : { kind: 'FIXED', rules: { ...base, fixedMinor } };
    }
    case 'BOGO': {
      const buyQuantity = parseWhole(form.buy, 1, 100);
      const freeQuantity = parseWhole(form.free, 1, 100);
      return buyQuantity === null || freeQuantity === null ? null : { kind: 'BOGO', rules: { ...base, buyQuantity, freeQuantity } };
    }
    case 'BUNDLE': {
      const buyQuantity = parseWhole(form.bundleSize, 2, 100);
      const bundlePriceMinor = aedToFils(form.bundlePrice);
      return buyQuantity === null || bundlePriceMinor === null || bundlePriceMinor < 1
        ? null
        : { kind: 'BUNDLE', rules: { ...base, buyQuantity, bundlePriceMinor } };
    }
  }
}

/**
 * Client checks that mirror offer-terms.ts. `requireFutureEnd` for publishing (a draft may be saved with a past end,
 * the server then refuses to publish it). Returns the strict OfferInput when everything is valid.
 */
export function validateOffer(form: OfferForm, now: number, opts: { requireFutureEnd: boolean }): { errors: OfferErrors; input: OfferInput | null } {
  const errors: OfferErrors = {};
  const rules: OfferInput['rules'] = {
    eligibleVariantIds: form.scope === 'SOME' ? [...new Set(form.variantIds)] : [],
    minimumSpendMinor: 0,
    audience: form.audience,
    perCustomerLimit: 1,
    maxRedemptions: 1,
    stackable: false,
  };

  if (form.kind === 'PERCENT') {
    const bps = percentToBps(form.percent);
    if (bps === null) errors.percent = 'percent';
    else rules.percentBps = bps;
  } else if (form.kind === 'FIXED') {
    const minor = aedToFils(form.fixed);
    if (minor === null || minor < 1) errors.fixed = 'fixed';
    else rules.fixedMinor = minor;
  } else if (form.kind === 'BOGO') {
    const buy = parseWhole(form.buy, 1, 100);
    const free = parseWhole(form.free, 1, 100);
    if (buy === null) errors.buy = 'buy';
    else rules.buyQuantity = buy;
    if (free === null) errors.free = 'free';
    else rules.freeQuantity = free;
  } else {
    const size = parseWhole(form.bundleSize, 2, 100);
    const price = aedToFils(form.bundlePrice);
    if (size === null) errors.bundleSize = 'bundleSize';
    else rules.buyQuantity = size;
    if (price === null || price < 1) errors.bundlePrice = 'bundlePrice';
    else rules.bundlePriceMinor = price;
  }

  if (form.scope === 'SOME' && form.variantIds.length === 0) errors.variantIds = 'chooseProducts';
  if (rules.eligibleVariantIds.length > 200) errors.variantIds = 'chooseProducts';

  const minSpend = aedToFils(form.minSpend.trim() === '' ? '0' : form.minSpend);
  if (minSpend === null) errors.minSpend = 'minSpend';
  else rules.minimumSpendMinor = minSpend;

  const per = parseWhole(form.perCustomer, 1, 10_000);
  const total = parseWhole(form.maxTotal, 1, 1_000_000);
  if (per === null) errors.perCustomer = 'perCustomer';
  else rules.perCustomerLimit = per;
  if (total === null) errors.maxTotal = 'total';
  else rules.maxRedemptions = total;
  if (per !== null && total !== null && per > total) errors.perCustomer = 'perOverTotal';

  const start = uaeInputToMs(form.start);
  const end = uaeInputToMs(form.end);
  if (start === null || start < MIN_YEAR_MS || start > MAX_YEAR_MS) errors.start = 'invalidDate';
  if (end === null || end < MIN_YEAR_MS || end > MAX_YEAR_MS) errors.end = 'invalidDate';
  if (start !== null && end !== null && !errors.start && !errors.end) {
    if (end <= start) errors.end = 'endBeforeStart';
    else if (end - start > MAX_DAYS * DAY) errors.end = 'tooLong';
    else if (opts.requireFutureEnd && end <= now) errors.end = 'expired';
  }

  const titleEn = form.titleEn.trim();
  const titleAr = form.showAr ? form.titleAr.trim() : '';
  if (!titleEn) errors.titleEn = 'title';
  else if (titleEn.length > TITLE_MAX) errors.titleEn = 'titleLong';
  if (titleAr.length > TITLE_MAX) errors.titleAr = 'titleLong';

  if (Object.keys(errors).length > 0) return { errors, input: null };
  return {
    errors,
    input: {
      title: titleAr ? { en: titleEn, ar: titleAr } : { en: titleEn },
      kind: form.kind,
      rules,
      startsAt: uaeInputToIso(form.start)!,
      endsAt: uaeInputToIso(form.end)!,
    },
  };
}

/** Server field path (`rules.percentBps`, `endsAt`, `title.en`) → form field. */
export function formFieldOf(path: string): OfferField | null {
  const map: Record<string, OfferField> = {
    kind: 'kind',
    'rules.percentBps': 'percent',
    'rules.fixedMinor': 'fixed',
    'rules.freeQuantity': 'free',
    'rules.bundlePriceMinor': 'bundlePrice',
    'rules.eligibleVariantIds': 'variantIds',
    'rules.minimumSpendMinor': 'minSpend',
    'rules.perCustomerLimit': 'perCustomer',
    'rules.maxRedemptions': 'maxTotal',
    startsAt: 'start',
    endsAt: 'end',
    'title.en': 'titleEn',
    'title.ar': 'titleAr',
  };
  if (path in map) return map[path];
  if (path === 'rules.buyQuantity') return null; // resolved by the caller (BOGO "Buy" vs bundle size)
  if (path.startsWith('rules.eligibleVariantIds')) return 'variantIds';
  if (path.startsWith('title')) return 'titleEn';
  return null;
}

/** True when anything but the title differs (a terms change: new published version for new sales). */
export function termsChanged(before: Offer, after: OfferInput): boolean {
  const norm = (o: Pick<OfferInput, 'kind' | 'rules' | 'startsAt' | 'endsAt'>) => {
    const rules: Record<string, unknown> = { ...o.rules, eligibleVariantIds: [...o.rules.eligibleVariantIds].sort() };
    const sorted = Object.keys(rules)
      .filter((k) => rules[k] !== undefined)
      .sort()
      .map((k) => [k, rules[k]]);
    return JSON.stringify([o.kind, sorted, Date.parse(o.startsAt), Date.parse(o.endsAt)]);
  };
  return norm(before) !== norm(after);
}

export interface TitleNames {
  en: string;
  ar?: string;
}

/** A title the merchant can accept or edit: "15% off Dates pack", "خصم 15% على علبة تمر". Content, not chrome. */
export function suggestTitle(form: OfferForm, product: TitleNames | null, lang: 'en' | 'ar'): string {
  const m = mathOf(form);
  if (!m) return '';
  const r = m.rules;
  const name = product ? (lang === 'ar' ? product.ar || product.en : product.en) : null;
  const aed = (minor: number) => filsToAedText(minor);
  if (lang === 'en') {
    const on = name ? ` ${name}` : ' everything';
    if (m.kind === 'PERCENT') return `${bpsToPercentText(r.percentBps!)}% off${on}`;
    if (m.kind === 'FIXED') return `AED ${aed(r.fixedMinor!)} off${on}`;
    if (m.kind === 'BOGO') return `Buy ${r.buyQuantity}, get ${r.freeQuantity} free${name ? ` · ${name}` : ''}`;
    return `${r.buyQuantity} for AED ${aed(r.bundlePriceMinor!)}${name ? ` · ${name}` : ''}`;
  }
  const on = name ? ` على ${name}` : ' على كل المنتجات';
  if (m.kind === 'PERCENT') return `خصم ${bpsToPercentText(r.percentBps!)}%${on}`;
  if (m.kind === 'FIXED') return `خصم ${aed(r.fixedMinor!)} درهم${on}`;
  if (m.kind === 'BOGO') return `اشترِ ${r.buyQuantity} واحصل على ${r.freeQuantity} مجانًا${name ? ` · ${name}` : ''}`;
  return `${r.buyQuantity} مقابل ${aed(r.bundlePriceMinor!)} درهم${name ? ` · ${name}` : ''}`;
}
