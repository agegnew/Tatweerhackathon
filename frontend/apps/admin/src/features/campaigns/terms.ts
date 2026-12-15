// Liwa Box terms: the builder form, its client checks (mirroring CampaignInputSchema and termShapeIssues in the
// backend's campaign-terms.ts) and small derivations shared by the list, the detail page and the builder.
// The server stays the judge: these checks only catch mistakes before a round trip.
import type { BoxRules, Campaign, CampaignInput, FulfillmentPlan } from '@liwa/api-client';
import { filsToInput, toFils } from '@liwa/utils';
import { toZonedIso, zonedParts } from '@/core/format';

export type CampaignStatus = Campaign['status'];
export type FulfillmentMode = FulfillmentPlan['mode'];
export type TermsGroup = 'priceMinor' | 'rules' | 'fulfillmentPlan' | 'costPolicy';
export const MODES: readonly FulfillmentMode[] = ['HUB_PICKUP', 'HUB_DELIVERY', 'SPLIT_SHIPPING'];
const MAX_MONEY = 9_000_000_000_000;
const DAY_MS = 86_400_000;

export function missingTerms(c: Pick<Campaign, 'priceMinor' | 'rules' | 'fulfillmentPlan' | 'costPolicy'>): TermsGroup[] {
  const out: TermsGroup[] = [];
  if (c.priceMinor === undefined || c.priceMinor === null || c.priceMinor < 1) out.push('priceMinor');
  if (!c.rules) out.push('rules');
  if (!c.fulfillmentPlan) out.push('fulfillmentPlan');
  if (!c.costPolicy) out.push('costPolicy');
  return out;
}

export function needsOperator(mode: FulfillmentMode | undefined): boolean {
  return mode === 'HUB_PICKUP' || mode === 'HUB_DELIVERY';
}

/** The "Next:" line key of a campaign card (admin-programs §4.1). */
export function nextStepKey(c: Campaign): `next.${'DRAFT_INCOMPLETE' | CampaignStatus}` {
  if (c.status === 'DRAFT' && missingTerms(c).length > 0) return 'next.DRAFT_INCOMPLETE';
  return `next.${c.status}`;
}

export function isClosed(status: CampaignStatus): boolean {
  return status === 'ENDED' || status === 'CANCELLED';
}

/** Worst-box cost limits other than payouts (packaging + delivery + provider fee + other + reserve). */
export function otherCosts(c: Pick<Campaign, 'costPolicy'>): number | null {
  const p = c.costPolicy;
  if (!p) return null;
  return p.packagingUpperBoundMinor + p.deliveryUpperBoundMinor + p.providerFeeUpperBoundMinor + p.otherCostUpperBoundMinor + p.reserveMinor;
}

// ---------------------------------------------------------------------------------------------------------------
// The builder form
// ---------------------------------------------------------------------------------------------------------------

export interface TermsForm {
  /** The server instants the form was loaded from: kept as-is while their date and HH:MM fields are untouched, so an
   *  edit never moves a :59:59 end by 59 s (which would count as a material change and force a new version). */
  loadedIso?: { start?: string; end?: string; cutoff?: string };
  nameEn: string;
  nameAr: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  price: string;
  itemCount: string;
  minShops: string;
  maxShops: string;
  maxPerSku: string;
  maxBoxes: string;
  combine: boolean;
  mode: FulfillmentMode;
  operatorName: string;
  instructions: string;
  coverage: string[];
  delivery: string;
  cutoffDate: string;
  cutoffTime: string;
  packaging: string;
  costDelivery: string;
  providerFee: string;
  other: string;
  reserve: string;
}

export type FieldKey =
  | 'nameEn'
  | 'start'
  | 'end'
  | 'price'
  | 'itemCount'
  | 'minShops'
  | 'maxShops'
  | 'maxPerSku'
  | 'maxBoxes'
  | 'operatorName'
  | 'instructions'
  | 'coverage'
  | 'delivery'
  | 'cutoff'
  | 'packaging'
  | 'costDelivery'
  | 'providerFee'
  | 'other'
  | 'reserve'
  | 'rulesGroup'
  | 'planGroup'
  | 'costsGroup'
  | 'form';
export type FieldErrors = Partial<Record<FieldKey, string>>;

/** Translation keys of the builder checks (builder.check.*), with their variables. */
export type CheckKey =
  | 'builder.check.nameEn'
  | 'builder.check.control'
  | 'builder.check.dates'
  | 'builder.check.endAfter'
  | 'builder.check.tooLong'
  | 'builder.check.money'
  | 'builder.check.priceMin'
  | 'builder.check.count'
  | 'builder.check.minMax'
  | 'builder.check.minItems'
  | 'builder.check.perSku'
  | 'builder.check.operatorName'
  | 'builder.check.instructions'
  | 'builder.check.coverage'
  | 'builder.check.cutoff'
  | 'builder.partial';
export type CheckT = (key: CheckKey, vars?: Record<string, string | number>) => string;

/** A new box: tomorrow 10:00 → 30 days later 22:00, the demo's usual rules, hub pickup. */
export function emptyForm(zone: string): TermsForm {
  const start = zonedParts(new Date(Date.now() + DAY_MS).toISOString(), zone);
  const end = zonedParts(new Date(Date.now() + 31 * DAY_MS).toISOString(), zone);
  return {
    nameEn: '',
    nameAr: '',
    startDate: start.date,
    startTime: '10:00',
    endDate: end.date,
    endTime: '22:00',
    price: '',
    itemCount: '10',
    minShops: '3',
    maxShops: '4',
    maxPerSku: '1',
    maxBoxes: '10',
    combine: false,
    mode: 'HUB_PICKUP',
    operatorName: '',
    instructions: '',
    coverage: [],
    delivery: '0',
    cutoffDate: '',
    cutoffTime: '',
    packaging: '',
    costDelivery: '',
    providerFee: '',
    other: '',
    reserve: '',
  };
}

const money = (minor: number | undefined) => (minor === undefined ? '' : filsToInput(minor).replace(/\.00$/, ''));

/** The loaded instant when the date and HH:MM still match it; otherwise the instant the fields describe. */
function keepIso(date: string, time: string, loaded: string | undefined, zone: string): string | null {
  if (loaded) {
    const p = zonedParts(loaded, zone);
    if (p.date === date && p.time === time) return loaded;
  }
  return toZonedIso(date, time, zone);
}

export function formFromCampaign(c: Campaign, zone: string): TermsForm {
  const s = zonedParts(c.startsAt, zone);
  const e = zonedParts(c.endsAt, zone);
  const cut = c.fulfillmentPlan?.cutoffAt ? zonedParts(c.fulfillmentPlan.cutoffAt, zone) : null;
  const r = c.rules;
  const p = c.fulfillmentPlan;
  const k = c.costPolicy;
  return {
    loadedIso: { start: c.startsAt, end: c.endsAt, cutoff: c.fulfillmentPlan?.cutoffAt ?? undefined },
    nameEn: c.name.en ?? '',
    nameAr: c.name.ar ?? '',
    startDate: s.date,
    startTime: s.time,
    endDate: e.date,
    endTime: e.time,
    price: money(c.priceMinor),
    itemCount: r ? String(r.itemCount) : '',
    minShops: r ? String(r.minimumDistinctBusinesses) : '',
    maxShops: r ? String(r.maximumDistinctBusinesses) : '',
    maxPerSku: r ? String(r.maximumPerSku) : '',
    maxBoxes: r ? String(r.maxBoxes) : '',
    combine: r?.allowOtherPromotions ?? false,
    mode: p?.mode ?? 'HUB_PICKUP',
    operatorName: p?.operatorName ?? '',
    instructions: p?.customerInstructions ?? '',
    coverage: p?.coverage ?? [],
    delivery: p ? money(p.deliveryMinor) : '0',
    cutoffDate: cut?.date ?? '',
    cutoffTime: cut?.time ?? '',
    packaging: k ? money(k.packagingUpperBoundMinor) : '',
    costDelivery: k ? money(k.deliveryUpperBoundMinor) : '',
    providerFee: k ? money(k.providerFeeUpperBoundMinor) : '',
    other: k ? money(k.otherCostUpperBoundMinor) : '',
    reserve: k ? money(k.reserveMinor) : '',
  };
}

function toDigits(s: string): string {
  return s
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function parseCount(s: string): number | null {
  const v = toDigits(s);
  return /^\d{1,6}$/.test(v) ? Number(v) : null;
}

export function parseMoney(s: string): number | null {
  const v = toFils(s);
  return v !== null && v <= MAX_MONEY ? v : null;
}

const blank = (s: string) => s.trim() === '';
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Parsed numbers for the live rule sentence and the affordability hint (null when not readable yet). */
export function liveNumbers(f: TermsForm) {
  const costs = [f.packaging, f.costDelivery, f.providerFee, f.other, f.reserve].map(parseMoney);
  return {
    price: parseMoney(f.price),
    itemCount: parseCount(f.itemCount),
    minShops: parseCount(f.minShops),
    maxShops: parseCount(f.maxShops),
    maxPerSku: parseCount(f.maxPerSku),
    delivery: blank(f.delivery) ? 0 : parseMoney(f.delivery),
    costs: costs.every((c) => c !== null) ? costs.reduce<number>((a, b) => a + (b ?? 0), 0) : null,
  };
}

/** The CampaignInput for this form, or the field errors that block it. */
export function buildInput(f: TermsForm, zone: string, t: CheckT): { input: CampaignInput | null; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const nameEn = f.nameEn.trim();
  if (!nameEn || nameEn.length > 4000) errors.nameEn = t('builder.check.nameEn');
  else if (CONTROL.test(nameEn) || CONTROL.test(f.nameAr)) errors.nameEn = t('builder.check.control');

  const startsAt = keepIso(f.startDate, f.startTime, f.loadedIso?.start, zone);
  const endsAt = keepIso(f.endDate, f.endTime, f.loadedIso?.end, zone);
  if (!startsAt) errors.start = t('builder.check.dates');
  if (!endsAt) errors.end = t('builder.check.dates');
  if (startsAt && endsAt) {
    const span = Date.parse(endsAt) - Date.parse(startsAt);
    if (span <= 0) errors.end = t('builder.check.endAfter');
    else if (span > 366 * DAY_MS) errors.end = t('builder.check.tooLong');
  }

  // Price: optional on a draft, at least 1 fil when given.
  let priceMinor: number | undefined;
  if (!blank(f.price)) {
    const v = parseMoney(f.price);
    if (v === null) errors.price = t('builder.check.money');
    else if (v < 1) errors.price = t('builder.check.priceMin');
    else priceMinor = v;
  }

  // Box rules: all five numbers, or none yet.
  let rules: BoxRules | undefined;
  const ruleText = [f.itemCount, f.minShops, f.maxShops, f.maxPerSku, f.maxBoxes];
  if (ruleText.some((x) => !blank(x))) {
    const count = (key: FieldKey, s: string, max: number) => {
      const v = parseCount(s);
      if (v === null || v < 1 || v > max) {
        errors[key] = t('builder.check.count', { min: 1, max });
        return null;
      }
      return v;
    };
    const itemCount = count('itemCount', f.itemCount, 50);
    const minShops = count('minShops', f.minShops, 50);
    const maxShops = count('maxShops', f.maxShops, 50);
    const maxPerSku = count('maxPerSku', f.maxPerSku, 50);
    const maxBoxes = count('maxBoxes', f.maxBoxes, 100_000);
    if (minShops !== null && maxShops !== null && minShops > maxShops) errors.minShops = t('builder.check.minMax');
    else if (minShops !== null && itemCount !== null && minShops > itemCount) errors.minShops = t('builder.check.minItems');
    if (maxPerSku !== null && itemCount !== null && maxPerSku > itemCount) errors.maxPerSku = t('builder.check.perSku');
    if (itemCount !== null && minShops !== null && maxShops !== null && maxPerSku !== null && maxBoxes !== null)
      rules = {
        itemCount,
        minimumDistinctBusinesses: minShops,
        maximumDistinctBusinesses: maxShops,
        maximumPerSku: maxPerSku,
        maxBoxes,
        allowOtherPromotions: f.combine,
      };
  }

  // Fulfillment: sent once the operator name is filled (the rest has defaults).
  let fulfillmentPlan: FulfillmentPlan | undefined;
  const planTouched = !blank(f.operatorName) || !blank(f.instructions) || f.coverage.length > 0 || !blank(f.cutoffDate);
  if (planTouched) {
    const operatorName = f.operatorName.trim();
    if (!operatorName || operatorName.length > 300) errors.operatorName = t('builder.check.operatorName');
    if (f.instructions.length > 2000) errors.instructions = t('builder.check.instructions');
    if (f.coverage.length > 50 || f.coverage.some((c) => c.trim().length < 1 || c.length > 200)) errors.coverage = t('builder.check.coverage');
    const deliveryMinor = blank(f.delivery) ? 0 : parseMoney(f.delivery);
    if (deliveryMinor === null) errors.delivery = t('builder.check.money');
    let cutoffAt: string | undefined;
    if (!blank(f.cutoffDate)) {
      const iso = keepIso(f.cutoffDate, f.cutoffTime || '23:59', f.loadedIso?.cutoff, zone);
      if (!iso || !startsAt || !endsAt || Date.parse(iso) < Date.parse(startsAt) || Date.parse(iso) > Date.parse(endsAt)) errors.cutoff = t('builder.check.cutoff');
      else cutoffAt = iso;
    }
    if (!errors.operatorName && !errors.instructions && !errors.coverage && deliveryMinor !== null && !errors.cutoff)
      fulfillmentPlan = {
        mode: f.mode,
        operatorName,
        customerInstructions: f.instructions.trim(),
        coverage: f.coverage.map((c) => c.trim()),
        deliveryMinor,
        ...(cutoffAt ? { cutoffAt } : {}),
        isSimulated: true,
      };
  }

  // Cost limits: all five amounts, or none yet.
  let costPolicy: CampaignInput['costPolicy'];
  const costFields = [
    ['packaging', f.packaging],
    ['costDelivery', f.costDelivery],
    ['providerFee', f.providerFee],
    ['other', f.other],
    ['reserve', f.reserve],
  ] as const;
  if (costFields.some(([, v]) => !blank(v))) {
    const vals = costFields.map(([key, v]) => {
      if (blank(v)) {
        errors[key] = t('builder.partial');
        return null;
      }
      const m = parseMoney(v);
      if (m === null) errors[key] = t('builder.check.money');
      return m;
    });
    if (vals.every((v) => v !== null))
      costPolicy = {
        packagingUpperBoundMinor: vals[0]!,
        deliveryUpperBoundMinor: vals[1]!,
        providerFeeUpperBoundMinor: vals[2]!,
        otherCostUpperBoundMinor: vals[3]!,
        reserveMinor: vals[4]!,
      };
  }

  if (Object.keys(errors).length > 0 || !startsAt || !endsAt) return { input: null, errors };
  const input: CampaignInput = {
    name: { en: nameEn, ...(f.nameAr.trim() ? { ar: f.nameAr.trim() } : {}) },
    kind: 'BOX',
    startsAt,
    endsAt,
    ...(priceMinor !== undefined ? { priceMinor } : {}),
    ...(rules ? { rules } : {}),
    ...(fulfillmentPlan ? { fulfillmentPlan } : {}),
    ...(costPolicy ? { costPolicy } : {}),
  };
  return { input, errors };
}

/** Server field path (details[].field) → builder field. */
export function fieldFor(path: string): FieldKey | null {
  const map: Record<string, FieldKey> = {
    'name.en': 'nameEn',
    'name.ar': 'nameEn',
    name: 'nameEn',
    startsAt: 'start',
    endsAt: 'end',
    priceMinor: 'price',
    'rules.itemCount': 'itemCount',
    'rules.minimumDistinctBusinesses': 'minShops',
    'rules.maximumDistinctBusinesses': 'maxShops',
    'rules.maximumPerSku': 'maxPerSku',
    'rules.maxBoxes': 'maxBoxes',
    'fulfillmentPlan.operatorName': 'operatorName',
    'fulfillmentPlan.customerInstructions': 'instructions',
    'fulfillmentPlan.coverage': 'coverage',
    'fulfillmentPlan.deliveryMinor': 'delivery',
    'fulfillmentPlan.cutoffAt': 'cutoff',
    'costPolicy.packagingUpperBoundMinor': 'packaging',
    'costPolicy.deliveryUpperBoundMinor': 'costDelivery',
    'costPolicy.providerFeeUpperBoundMinor': 'providerFee',
    'costPolicy.otherCostUpperBoundMinor': 'other',
    'costPolicy.reserveMinor': 'reserve',
  };
  if (map[path]) return map[path];
  if (path.startsWith('fulfillmentPlan.coverage')) return 'coverage';
  return null;
}

/** True when the edit changes more than the name (so a sealed version gets a successor). */
export function materialChange(before: Campaign, input: CampaignInput): boolean {
  const pick = (x: Pick<CampaignInput, 'startsAt' | 'endsAt' | 'priceMinor' | 'rules' | 'fulfillmentPlan' | 'costPolicy'>) => {
    const r = x.rules;
    const p = x.fulfillmentPlan;
    const c = x.costPolicy;
    return JSON.stringify([
      Date.parse(x.startsAt),
      Date.parse(x.endsAt),
      x.priceMinor ?? null,
      r ? [r.itemCount, r.minimumDistinctBusinesses, r.maximumDistinctBusinesses, r.maximumPerSku, r.maxBoxes, r.allowOtherPromotions] : null,
      p ? [p.mode, p.operatorName, p.customerInstructions, p.coverage, p.deliveryMinor, p.cutoffAt ? Date.parse(p.cutoffAt) : null, p.isSimulated] : null,
      c ? [c.packagingUpperBoundMinor, c.deliveryUpperBoundMinor, c.providerFeeUpperBoundMinor, c.otherCostUpperBoundMinor, c.reserveMinor] : null,
    ]);
  };
  // Omitted groups keep their current values on PATCH.
  const merged: CampaignInput = {
    ...input,
    priceMinor: input.priceMinor ?? before.priceMinor,
    rules: input.rules ?? before.rules,
    fulfillmentPlan: input.fulfillmentPlan ?? before.fulfillmentPlan,
    costPolicy: input.costPolicy ?? before.costPolicy,
  };
  return pick(before) !== pick(merged);
}
