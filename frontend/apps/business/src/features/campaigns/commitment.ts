// Pure logic of the commitment form (biz-money §2.2.1): parsing, client validation, the exposure summary, mapping
// server errors onto rows, and the "what changed" list for new terms. No React here (unit-tested).
import { toFils } from '@liwa/utils';
import type { BoxRules, ParticipationProduct, PublicCampaign } from '@/features/money';

export const MAX_UNITS = 1_000_000;
export const MAX_PAYOUT_MINOR = 9_000_000_000_000;
export const MAX_PER_BOX_LIMIT = 50;

/** One editable row: a variant offered from one location. */
export interface CommitRow {
  key: string;
  variantId: string;
  included: boolean;
  branchId: string;
  /** What the person typed. */
  units: string;
  /** AED as typed ("15", "15.50"). */
  payout: string;
  maxPerBox: number;
}

export type RowField = 'branch' | 'units' | 'payout' | 'maxPerBox' | 'row';

/** Error codes per field (translated by the form): 'branch', 'units', 'payout', 'maxPerBox', 'duplicate', a server reason, 'below'. */
export interface RowError {
  code: string;
  /** Extra values for the message ({ max }, { n }). */
  vars?: Record<string, number>;
}

export type RowErrors = Partial<Record<RowField, RowError>>;

export interface ValidationResult {
  /** Field errors by row key. */
  errors: Record<string, RowErrors>;
  /** 'none' when nothing is selected. */
  formError: 'none' | null;
  /** The body products, in row order (only when there is no error). */
  products: ParticipationProduct[] | null;
  /** Row key of each submitted product (same order), to map server `products.<i>` errors back. */
  rowKeys: string[];
}

/** Whole number from what a person typed (Latin or Arabic-Indic digits), or null. */
export function parseWhole(input: string): number | null {
  const s = input
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[,٬\s]/g, '');
  if (!/^\d{1,9}$/.test(s)) return null;
  return Number(s);
}

/** Payout in fils from the typed AED amount (0 allowed), or null. */
export function parsePayout(input: string): number | null {
  const fils = toFils(input);
  if (fils === null || fils < 0 || fils > MAX_PAYOUT_MINOR) return null;
  return fils;
}

/** Client validation (biz-money §2.2.1): at least one row, integers in range, no duplicate variant + location. */
export function validateCommitment(rows: readonly CommitRow[], maximumPerSku: number): ValidationResult {
  const maxPerBoxCap = Math.max(1, Math.min(MAX_PER_BOX_LIMIT, maximumPerSku));
  const errors: Record<string, RowErrors> = {};
  const included = rows.filter((r) => r.included);
  if (included.length === 0) return { errors, formError: 'none', products: null, rowKeys: [] };

  const seen = new Map<string, string>();
  const products: ParticipationProduct[] = [];
  const rowKeys: string[] = [];
  for (const r of included) {
    const e: RowErrors = {};
    if (!r.branchId) e.branch = { code: 'branch' };
    const units = parseWhole(r.units);
    if (units === null || units < 1 || units > MAX_UNITS) e.units = { code: 'units' };
    const payout = parsePayout(r.payout);
    if (payout === null) e.payout = { code: 'payout' };
    if (!Number.isInteger(r.maxPerBox) || r.maxPerBox < 1 || r.maxPerBox > maxPerBoxCap) e.maxPerBox = { code: 'maxPerBox', vars: { max: maxPerBoxCap } };
    if (r.branchId) {
      const dupKey = `${r.variantId}:${r.branchId}`;
      const first = seen.get(dupKey);
      if (first) {
        e.branch = { code: 'duplicate' };
        errors[first] = { ...errors[first], branch: { code: 'duplicate' } };
      } else seen.set(dupKey, r.key);
    }
    if (Object.keys(e).length > 0) errors[r.key] = { ...errors[r.key], ...e };
    if (units !== null && payout !== null) {
      products.push({ variantId: r.variantId, branchId: r.branchId, allocatedQuantity: units, payoutPerUnitMinor: payout, maxPerBox: r.maxPerBox });
      rowKeys.push(r.key);
    }
  }
  const ok = Object.keys(errors).length === 0;
  return { errors, formError: null, products: ok ? products : null, rowKeys: ok ? rowKeys : [] };
}

export interface Exposure {
  products: number;
  units: number;
  /** Σ allocation × payout. */
  allMinor: number;
  /** Σ min(allocation, maxBoxes × maxPerBox) × payout: what the box can really sell. */
  realisticMinor: number;
}

/** What the merchant could receive (simulated, before refunds). */
export function exposureOf(products: ReadonlyArray<Pick<ParticipationProduct, 'allocatedQuantity' | 'payoutPerUnitMinor' | 'maxPerBox'>>, rules?: Pick<BoxRules, 'maxBoxes'> | null): Exposure {
  let units = 0;
  let allMinor = 0;
  let realisticMinor = 0;
  for (const p of products) {
    units += p.allocatedQuantity;
    allMinor += p.allocatedQuantity * p.payoutPerUnitMinor;
    const cap = rules ? rules.maxBoxes * p.maxPerBox : p.allocatedQuantity;
    realisticMinor += Math.min(p.allocatedQuantity, cap) * p.payoutPerUnitMinor;
  }
  return { products: products.length, units, allMinor, realisticMinor };
}

/** Exposure of the rows as typed so far (rows that don't parse yet count as 0). */
export function draftExposure(rows: readonly CommitRow[], rules?: Pick<BoxRules, 'maxBoxes'> | null): Exposure {
  const products = rows
    .filter((r) => r.included)
    .map((r) => ({
      allocatedQuantity: Math.min(MAX_UNITS, parseWhole(r.units) ?? 0),
      payoutPerUnitMinor: parsePayout(r.payout) ?? 0,
      maxPerBox: r.maxPerBox,
    }));
  return exposureOf(products, rules);
}

interface ServerDetail {
  field?: string;
  variantId?: unknown;
  branchId?: unknown;
  reason?: unknown;
  maximumPerSku?: unknown;
  minimumQuantity?: unknown;
  [key: string]: unknown;
}

/**
 * Row errors from a 400/409/422 answer to accept:
 *  - VALIDATION_ERROR `products.<i>.<field>` → the row that was the i-th submitted product;
 *  - INVALID_CAMPAIGN_PRODUCT `{ variantId?, branchId?, reason, maximumPerSku? }`;
 *  - ALLOCATION_BELOW_OBLIGATIONS `{ variantId, branchId, minimumQuantity? }`.
 * Rows are matched by variant + location, or by either one alone when the server names only one.
 */
export function rowErrorsFromServer(
  code: string,
  details: readonly ServerDetail[],
  rows: ReadonlyArray<Pick<CommitRow, 'key' | 'variantId' | 'branchId' | 'included'>>,
  submittedKeys: readonly string[],
): Record<string, RowErrors> {
  const out: Record<string, RowErrors> = {};
  const add = (key: string, field: RowField, err: RowError) => {
    if (!out[key]?.[field]) out[key] = { ...out[key], [field]: err };
  };
  const included = rows.filter((r) => r.included);
  const match = (d: ServerDetail) =>
    included.filter(
      (r) => (typeof d.variantId !== 'string' || r.variantId === d.variantId) && (typeof d.branchId !== 'string' || r.branchId === d.branchId),
    );

  if (code === 'VALIDATION_ERROR') {
    const fieldMap: Record<string, RowField> = { allocatedQuantity: 'units', payoutPerUnitMinor: 'payout', maxPerBox: 'maxPerBox', branchId: 'branch', variantId: 'row' };
    for (const d of details) {
      const m = typeof d.field === 'string' ? /^products\.(\d+)\.?(\w+)?/.exec(d.field) : null;
      if (!m) continue;
      const key = submittedKeys[Number(m[1])];
      if (!key) continue;
      const field = fieldMap[m[2] ?? ''] ?? 'row';
      add(key, field, { code: field === 'row' ? 'UNKNOWN_VARIANT' : field });
    }
  } else if (code === 'INVALID_CAMPAIGN_PRODUCT') {
    for (const d of details) {
      const reason = typeof d.reason === 'string' ? d.reason : 'VARIANT_NOT_SELLABLE';
      const field: RowField =
        reason === 'UNKNOWN_BRANCH' || reason === 'BRANCH_NOT_ACTIVE' || reason === 'DUPLICATE' ? 'branch' : reason === 'MAX_PER_BOX_ABOVE_RULE' ? 'maxPerBox' : 'row';
      const err: RowError =
        reason === 'MAX_PER_BOX_ABOVE_RULE'
          ? { code: reason, vars: { max: typeof d.maximumPerSku === 'number' ? d.maximumPerSku : 1 } }
          : { code: reason === 'DUPLICATE' ? 'duplicate' : reason };
      for (const r of match(d)) add(r.key, field, err);
    }
  } else if (code === 'ALLOCATION_BELOW_OBLIGATIONS') {
    for (const d of details) {
      const n = typeof d.minimumQuantity === 'number' ? d.minimumQuantity : null;
      for (const r of match(d)) add(r.key, 'units', n === null ? { code: 'belowUnknown' } : { code: 'below', vars: { n } });
    }
  }
  return out;
}

export type ChangedKey =
  | 'price'
  | 'itemCount'
  | 'shops'
  | 'perSku'
  | 'maxBoxes'
  | 'promotions'
  | 'dates'
  | 'mode'
  | 'operator'
  | 'instructions'
  | 'coverage'
  | 'delivery'
  | 'cutoff';

export interface TermChange {
  key: ChangedKey;
  from: unknown;
  to: unknown;
}

type Terms = Pick<PublicCampaign, 'priceMinor' | 'rules' | 'fulfillmentPlan' | 'startsAt' | 'endsAt'>;

/** The merchant-relevant differences between two versions of the box terms (gap G11: the API doesn't list them). */
export function changedTerms(prev: Terms, next: Terms): TermChange[] {
  const out: TermChange[] = [];
  const push = (key: ChangedKey, from: unknown, to: unknown) => {
    if (JSON.stringify(from ?? null) !== JSON.stringify(to ?? null)) out.push({ key, from, to });
  };
  push('price', prev.priceMinor, next.priceMinor);
  push('itemCount', prev.rules?.itemCount, next.rules?.itemCount);
  push(
    'shops',
    prev.rules ? [prev.rules.minimumDistinctBusinesses, prev.rules.maximumDistinctBusinesses] : null,
    next.rules ? [next.rules.minimumDistinctBusinesses, next.rules.maximumDistinctBusinesses] : null,
  );
  push('perSku', prev.rules?.maximumPerSku, next.rules?.maximumPerSku);
  push('maxBoxes', prev.rules?.maxBoxes, next.rules?.maxBoxes);
  push('promotions', prev.rules?.allowOtherPromotions, next.rules?.allowOtherPromotions);
  push('dates', [prev.startsAt, prev.endsAt], [next.startsAt, next.endsAt]);
  push('mode', prev.fulfillmentPlan?.mode, next.fulfillmentPlan?.mode);
  push('operator', prev.fulfillmentPlan?.operatorName, next.fulfillmentPlan?.operatorName);
  push('instructions', prev.fulfillmentPlan?.customerInstructions, next.fulfillmentPlan?.customerInstructions);
  push('coverage', prev.fulfillmentPlan?.coverage, next.fulfillmentPlan?.coverage);
  push('delivery', prev.fulfillmentPlan?.deliveryMinor, next.fulfillmentPlan?.deliveryMinor);
  push('cutoff', prev.fulfillmentPlan?.cutoffAt, next.fulfillmentPlan?.cutoffAt);
  return out;
}
