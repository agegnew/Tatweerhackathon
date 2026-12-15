import { z } from 'zod';
import type { Row } from '../../core/database/db';
import { MAX_MINOR } from '../orders/sale-snapshot';

/**
 * Offer terms (OpenAPI OfferInput / OfferRules / Offer) and their validation (BE-022, BR-014..016).
 *
 * Kinds and the benefit fields each one uses (any other benefit field is rejected, so a draft is always unambiguous):
 *  - PERCENT              percentBps (1..10000) off every eligible line.
 *  - FIXED                fixedMinor (>= 1) off the eligible basket, allocated across eligible lines.
 *  - BOGO                 buyQuantity + freeQuantity: per (buy + free) eligible units the cheapest `free` are free.
 *  - BUNDLE               buyQuantity (bundle size >= 2) eligible units for bundlePriceMinor (>= 1).
 *  - PASSPORT             percentBps XOR fixedMinor, audience PASSPORT_HOLDER.
 *  - RETURNING_CUSTOMER   percentBps XOR fixedMinor, audience RETURNING_CUSTOMER.
 * `eligibleVariantIds` empty = every variant of the business. `minimumSpendMinor` applies to the basket subtotal.
 *
 * `stackable` is a real boolean; BR-015 makes no-stacking the explicit default. A checkout accepts at most one
 * offer and checkout rewards use their own redemption flow, so at most one economic promotion applies per line.
 */

export const OFFER_KINDS = ['PERCENT', 'FIXED', 'BOGO', 'BUNDLE', 'PASSPORT', 'RETURNING_CUSTOMER'] as const;
export type OfferKind = (typeof OFFER_KINDS)[number];
export const OFFER_AUDIENCES = ['ALL', 'RETURNING_CUSTOMER', 'PASSPORT_HOLDER', 'FOLLOWER'] as const;
export type OfferAudience = (typeof OFFER_AUDIENCES)[number];
export type OfferStatus = 'DRAFT' | 'PUBLISHED' | 'PAUSED' | 'ENDED' | 'ARCHIVED';

/** Offer windows: bounded so an offer is never an open-ended promise (BR-026). */
export const MAX_OFFER_WINDOW_DAYS = 366;
export const MAX_ELIGIBLE_VARIANTS = 200;
const DAY_MS = 86_400_000;
const MIN_INSTANT = Date.UTC(2000, 0, 1);
const MAX_INSTANT = Date.UTC(2100, 0, 1);

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !CONTROL_CHARS.test(s), 'Control characters are not allowed');

const zMinor = z.number().int().min(0).max(MAX_MINOR);
const zInstant = z.iso
  .datetime({ offset: true })
  .transform((s) => new Date(s))
  .refine((d) => !Number.isNaN(d.getTime()) && d.getTime() >= MIN_INSTANT && d.getTime() < MAX_INSTANT, 'Instant is out of range');

export const OfferRulesSchema = z.strictObject({
  eligibleVariantIds: z.array(z.uuid()).max(MAX_ELIGIBLE_VARIANTS),
  percentBps: z.number().int().min(1).max(10_000).optional(),
  fixedMinor: zMinor.optional(),
  buyQuantity: z.number().int().min(1).max(100).optional(),
  freeQuantity: z.number().int().min(1).max(100).optional(),
  bundlePriceMinor: zMinor.optional(),
  minimumSpendMinor: zMinor,
  audience: z.enum(OFFER_AUDIENCES),
  perCustomerLimit: z.number().int().min(1).max(10_000),
  maxRedemptions: z.number().int().min(1).max(1_000_000),
  stackable: z.boolean(),
});
export type OfferRules = z.infer<typeof OfferRulesSchema>;

const BENEFIT_FIELDS = ['percentBps', 'fixedMinor', 'buyQuantity', 'freeQuantity', 'bundlePriceMinor'] as const;
type BenefitField = (typeof BENEFIT_FIELDS)[number];

/** Which benefit fields each kind requires / may use. `oneOf` = exactly one of the listed fields. */
const KIND_FIELDS: Record<OfferKind, { required: BenefitField[]; oneOf?: BenefitField[]; audience?: OfferAudience }> = {
  PERCENT: { required: ['percentBps'] },
  FIXED: { required: ['fixedMinor'] },
  BOGO: { required: ['buyQuantity', 'freeQuantity'] },
  BUNDLE: { required: ['buyQuantity', 'bundlePriceMinor'] },
  PASSPORT: { required: [], oneOf: ['percentBps', 'fixedMinor'], audience: 'PASSPORT_HOLDER' },
  RETURNING_CUSTOMER: { required: [], oneOf: ['percentBps', 'fixedMinor'], audience: 'RETURNING_CUSTOMER' },
};

export const OfferInputSchema = z
  .strictObject({
    title: z.strictObject({ en: text(1, 4000), ar: text(0, 4000).optional() }),
    kind: z.enum(OFFER_KINDS),
    rules: OfferRulesSchema,
    startsAt: zInstant,
    endsAt: zInstant,
  })
  .superRefine((v, ctx) => {
    if (v.startsAt instanceof Date && v.endsAt instanceof Date) {
      if (v.endsAt.getTime() <= v.startsAt.getTime()) ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'endsAt must be after startsAt' });
      else if (v.endsAt.getTime() - v.startsAt.getTime() > MAX_OFFER_WINDOW_DAYS * DAY_MS) {
        ctx.addIssue({ code: 'custom', path: ['endsAt'], message: `An offer may run at most ${MAX_OFFER_WINDOW_DAYS} days` });
      }
    }
    if (!v.rules || !v.kind) return;
    for (const issue of termIssues(v.kind, v.rules)) ctx.addIssue({ code: 'custom', path: ['rules', ...issue.path], message: issue.message });
  });
export type OfferInput = z.infer<typeof OfferInputSchema>;

/** Structural consistency of a kind and its rules (always enforced, drafts included). */
export function termIssues(kind: OfferKind, rules: Partial<OfferRules>): Array<{ path: string[]; message: string }> {
  const issues: Array<{ path: string[]; message: string }> = [];
  const spec = KIND_FIELDS[kind];
  const allowed = new Set<BenefitField>([...spec.required, ...(spec.oneOf ?? [])]);
  for (const f of BENEFIT_FIELDS) {
    if (rules[f] !== undefined && !allowed.has(f)) issues.push({ path: [f], message: `${f} does not apply to ${kind} offers` });
  }
  for (const f of spec.required) {
    if (rules[f] === undefined) issues.push({ path: [f], message: `${f} is required for ${kind} offers` });
  }
  if (spec.oneOf && spec.oneOf.filter((f) => rules[f] !== undefined).length !== 1) {
    issues.push({ path: [spec.oneOf[0]], message: `${kind} offers define exactly one of ${spec.oneOf.join(' or ')}` });
  }
  if (spec.audience && rules.audience !== spec.audience) {
    issues.push({ path: ['audience'], message: `${kind} offers are limited to the ${spec.audience} audience` });
  }
  if (rules.fixedMinor !== undefined && rules.fixedMinor < 1) issues.push({ path: ['fixedMinor'], message: 'A fixed discount must be at least 1 fil' });
  if (kind === 'BUNDLE') {
    if (rules.buyQuantity !== undefined && rules.buyQuantity < 2) issues.push({ path: ['buyQuantity'], message: 'A bundle groups at least 2 units' });
    if (rules.bundlePriceMinor !== undefined && rules.bundlePriceMinor < 1) {
      issues.push({ path: ['bundlePriceMinor'], message: 'A bundle price must be positive (free items use reward redemption)' });
    }
  }
  if (rules.perCustomerLimit !== undefined && rules.maxRedemptions !== undefined && rules.perCustomerLimit > rules.maxRedemptions) {
    issues.push({ path: ['perCustomerLimit'], message: 'perCustomerLimit cannot exceed maxRedemptions' });
  }
  if (rules.eligibleVariantIds && new Set(rules.eligibleVariantIds).size !== rules.eligibleVariantIds.length) {
    issues.push({ path: ['eligibleVariantIds'], message: 'eligibleVariantIds must not repeat' });
  }
  return issues;
}

/** Immutable terms of one offer version, normalized from an `offer_versions` row. */
export interface OfferTerms {
  offerId: string;
  offerVersionId: string;
  termsVersion: number;
  kind: OfferKind;
  rules: OfferRules;
  startsAt: Date;
  endsAt: Date;
  publishedAt: Date | null;
}

/**
 * Normalizes a stored rules document. Columns `max_redemptions` / `per_customer_limit` are authoritative for caps.
 * Returns `valid: false` when the stored document does not satisfy the current rules schema (e.g. rows written by
 * older fixtures); such terms are never applied to a price.
 */
export function termsFromRow(v: Row): { terms: OfferTerms; valid: boolean } {
  const raw = (v.rules ?? {}) as Record<string, unknown>;
  const candidate = {
    eligibleVariantIds: Array.isArray(raw.eligibleVariantIds) ? raw.eligibleVariantIds : [],
    minimumSpendMinor: typeof raw.minimumSpendMinor === 'number' ? raw.minimumSpendMinor : 0,
    audience: typeof raw.audience === 'string' ? raw.audience : 'ALL',
    stackable: typeof raw.stackable === 'boolean' ? raw.stackable : false,
    ...Object.fromEntries(BENEFIT_FIELDS.filter((f) => raw[f] !== undefined).map((f) => [f, raw[f]])),
    perCustomerLimit: Number(v.per_customer_limit),
    maxRedemptions: Number(v.max_redemptions),
  };
  const parsed = OfferRulesSchema.safeParse(candidate);
  const kind = (OFFER_KINDS as readonly string[]).includes(v.kind) ? (v.kind as OfferKind) : 'PERCENT';
  const rules: OfferRules = parsed.success
    ? parsed.data
    : {
        eligibleVariantIds: [],
        minimumSpendMinor: 0,
        audience: 'ALL',
        perCustomerLimit: Math.max(1, Number(v.per_customer_limit) || 1),
        maxRedemptions: Math.max(1, Number(v.max_redemptions) || 1),
        stackable: false,
      };
  const valid = parsed.success && termIssues(kind, rules).length === 0;
  return {
    terms: {
      offerId: v.offer_id,
      offerVersionId: v.id,
      termsVersion: v.version,
      kind,
      rules,
      startsAt: new Date(v.starts_at),
      endsAt: new Date(v.ends_at),
      publishedAt: v.published_at ? new Date(v.published_at) : null,
    },
    valid,
  };
}

/** True when two term sets have identical economics (title edits are not economic). */
export function sameEconomics(a: { kind: OfferKind; rules: OfferRules; startsAt: Date; endsAt: Date }, b: typeof a): boolean {
  return (
    a.kind === b.kind &&
    a.startsAt.getTime() === b.startsAt.getTime() &&
    a.endsAt.getTime() === b.endsAt.getTime() &&
    canonicalRules(a.rules) === canonicalRules(b.rules)
  );
}

/** Stable JSON of a rules document (sorted keys, undefined fields dropped). */
export function canonicalRules(rules: OfferRules): string {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(rules).sort()) {
    const v = (rules as Record<string, unknown>)[k];
    if (v !== undefined) out[k] = k === 'eligibleVariantIds' ? [...(v as string[])].sort() : v;
  }
  return JSON.stringify(out);
}

/** OpenAPI Offer. */
export interface OfferDto {
  id: string;
  businessId: string;
  title: { en: string; ar?: string };
  kind: OfferKind;
  rules: OfferRules;
  startsAt: string;
  endsAt: string;
  status: OfferStatus;
  version: number;
  /** Managed views only (B10): checkouts that used the offer (all versions) — paid (applied) and still holding a place (reserved). */
  usage?: OfferUsageDto;
}

export interface OfferUsageDto {
  applied: number;
  reserved: number;
}

/** Status as observed now: a published/paused offer whose current terms ended reads ENDED even before the job runs. */
export function effectiveStatus(stored: OfferStatus, terms: OfferTerms, now = Date.now()): OfferStatus {
  if ((stored === 'PUBLISHED' || stored === 'PAUSED') && terms.endsAt.getTime() <= now) return 'ENDED';
  return stored;
}

export function toOfferDto(o: Row, terms: OfferTerms, now = Date.now()): OfferDto {
  const rules: OfferRules = { ...terms.rules };
  for (const k of Object.keys(rules) as Array<keyof OfferRules>) if (rules[k] === undefined) delete rules[k];
  return {
    id: o.id,
    businessId: o.business_id,
    title: o.title_ar ? { en: o.title_en, ar: o.title_ar } : { en: o.title_en },
    kind: terms.kind,
    rules,
    startsAt: terms.startsAt.toISOString(),
    endsAt: terms.endsAt.toISOString(),
    status: effectiveStatus(o.status, terms, now),
    version: o.version,
  };
}
