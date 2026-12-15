import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Row } from '../../core/database/db';

/**
 * Community campaign terms (OpenAPI CampaignInput / BoxRules / FulfillmentPlan / Campaign / PublicCampaign /
 * Participation), their validation, canonical hashing and DTO projections (BE-029, 08 §3–§4, BR-034).
 *
 * Contract notes:
 *  - `rules.allowOtherPromotions`, `fulfillmentPlan.isSimulated` and `FundingInput.isSimulated` are real
 *    booleans, accepted and returned as given. The prototype only
 *    supports simulated fulfillment and funding (D-005/D-008 OPEN-LIVE), so `isSimulated: false` is refused with
 *    422 SIMULATION_ONLY by the services.
 *  - jsonb columns (`rules`, `fulfillment_plan`, `cost_policy`) are written from these schemas and re-validated on
 *    read; an unparseable stored document reads as "not configured" (never applied to a decision).
 */

export const CAMPAIGN_KINDS = ['BOX', 'CHALLENGE', 'RETURN_EVENT', 'PROMOTION'] as const;
export type CampaignKind = (typeof CAMPAIGN_KINDS)[number];
export type CampaignStatus = 'DRAFT' | 'INVITING' | 'READY' | 'PUBLISHED' | 'PAUSED' | 'ENDED' | 'CANCELLED';
export type ParticipationStatus = 'INVITED' | 'PROPOSED' | 'ACCEPTED' | 'DECLINED' | 'WITHDRAWN';
export const FULFILLMENT_MODES = ['HUB_PICKUP', 'HUB_DELIVERY', 'SPLIT_SHIPPING'] as const;
export type FulfillmentMode = (typeof FULFILLMENT_MODES)[number];
/** Modes in which somebody physically consolidates the box and must be a named, authorized operator (08 §8). */
export const CONSOLIDATED_MODES: ReadonlySet<FulfillmentMode> = new Set(['HUB_PICKUP', 'HUB_DELIVERY']);

export const MAX_MINOR = 9_000_000_000_000;
/** A campaign window is bounded so a box is never an open-ended promise. */
export const MAX_CAMPAIGN_WINDOW_DAYS = 366;
const DAY_MS = 86_400_000;
const MIN_INSTANT = Date.UTC(2000, 0, 1);
const MAX_INSTANT = Date.UTC(2100, 0, 1);

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
export const zText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !CONTROL_CHARS.test(s), 'Control characters are not allowed');
export const zMinor = z.number().int().min(0).max(MAX_MINOR);
const zInt = (min: number, max: number) => z.number().int().min(min).max(max);
/** ISO instant with offset, normalized to a canonical UTC ISO string. */
export const zInstant = z.iso
  .datetime({ offset: true })
  .transform((s) => new Date(s))
  .refine((d) => !Number.isNaN(d.getTime()) && d.getTime() >= MIN_INSTANT && d.getTime() < MAX_INSTANT, 'Instant is out of range')
  .transform((d) => d.toISOString());

export const BoxRulesSchema = z.strictObject({
  itemCount: zInt(1, 50),
  minimumDistinctBusinesses: zInt(1, 50),
  maximumDistinctBusinesses: zInt(1, 50),
  maximumPerSku: zInt(1, 50),
  maxBoxes: zInt(1, 100_000),
  allowOtherPromotions: z.boolean(),
});
export type BoxRules = z.infer<typeof BoxRulesSchema>;

export const FulfillmentPlanSchema = z.strictObject({
  mode: z.enum(FULFILLMENT_MODES),
  operatorName: zText(1, 300),
  customerInstructions: zText(0, 2000),
  coverage: z.array(zText(1, 200)).max(50),
  deliveryMinor: zMinor,
  cutoffAt: zInstant.optional(),
  isSimulated: z.boolean(),
});
export type FulfillmentPlan = z.infer<typeof FulfillmentPlanSchema>;

export const CostPolicySchema = z.strictObject({
  packagingUpperBoundMinor: zMinor,
  deliveryUpperBoundMinor: zMinor,
  providerFeeUpperBoundMinor: zMinor,
  otherCostUpperBoundMinor: zMinor,
  reserveMinor: zMinor,
});
export type CostPolicy = z.infer<typeof CostPolicySchema>;

export const LocalizedNameSchema = z.strictObject({ en: zText(1, 4000), ar: zText(0, 4000).optional() });

export const CampaignInputSchema = z
  .strictObject({
    name: LocalizedNameSchema,
    kind: z.enum(CAMPAIGN_KINDS),
    priceMinor: zMinor.optional(),
    rules: BoxRulesSchema.optional(),
    fulfillmentPlan: FulfillmentPlanSchema.optional(),
    startsAt: zInstant,
    endsAt: zInstant,
    costPolicy: CostPolicySchema.optional(),
  })
  .superRefine((v, ctx) => {
    for (const issue of termShapeIssues(v)) ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  });
export type CampaignInput = z.infer<typeof CampaignInputSchema>;

/** The material, versioned part of a campaign (everything except identity: name and kind). */
export interface VersionTerms {
  priceMinor: number | null;
  rules: BoxRules | null;
  fulfillmentPlan: FulfillmentPlan | null;
  costPolicy: CostPolicy | null;
  startsAt: string;
  endsAt: string;
}

/** Cross-field consistency of a (possibly incomplete) set of terms. Always enforced, drafts included. */
export function termShapeIssues(v: {
  rules?: BoxRules | null;
  fulfillmentPlan?: FulfillmentPlan | null;
  startsAt?: string;
  endsAt?: string;
}): Array<{ path: string[]; message: string }> {
  const issues: Array<{ path: string[]; message: string }> = [];
  const starts = v.startsAt ? Date.parse(v.startsAt) : NaN;
  const ends = v.endsAt ? Date.parse(v.endsAt) : NaN;
  if (Number.isFinite(starts) && Number.isFinite(ends)) {
    if (ends <= starts) issues.push({ path: ['endsAt'], message: 'endsAt must be after startsAt' });
    else if (ends - starts > MAX_CAMPAIGN_WINDOW_DAYS * DAY_MS) {
      issues.push({ path: ['endsAt'], message: `A campaign may run at most ${MAX_CAMPAIGN_WINDOW_DAYS} days` });
    }
  }
  const r = v.rules;
  if (r) {
    if (r.minimumDistinctBusinesses > r.maximumDistinctBusinesses) {
      issues.push({ path: ['rules', 'minimumDistinctBusinesses'], message: 'minimumDistinctBusinesses cannot exceed maximumDistinctBusinesses' });
    }
    if (r.minimumDistinctBusinesses > r.itemCount) {
      issues.push({ path: ['rules', 'minimumDistinctBusinesses'], message: 'A box cannot require more distinct businesses than items' });
    }
    if (r.maximumPerSku > r.itemCount) issues.push({ path: ['rules', 'maximumPerSku'], message: 'maximumPerSku cannot exceed itemCount' });
  }
  const cutoff = v.fulfillmentPlan?.cutoffAt ? Date.parse(v.fulfillmentPlan.cutoffAt) : NaN;
  if (Number.isFinite(cutoff) && Number.isFinite(starts) && Number.isFinite(ends) && (cutoff < starts || cutoff > ends)) {
    issues.push({ path: ['fulfillmentPlan', 'cutoffAt'], message: 'The purchase cutoff must fall inside the campaign window' });
  }
  return issues;
}

/** Fields a BOX version must define before it can be offered to merchants or published (12-API §5). */
export function missingBoxTerms(t: VersionTerms): string[] {
  const missing: string[] = [];
  if (t.priceMinor === null || t.priceMinor < 1) missing.push('priceMinor');
  if (!t.rules) missing.push('rules');
  if (!t.fulfillmentPlan) missing.push('fulfillmentPlan');
  if (!t.costPolicy) missing.push('costPolicy');
  return missing;
}

/** Terms carried by an input, with omitted optional fields falling back to `current` (PATCH keeps them). */
export function termsFromInput(input: CampaignInput, current?: VersionTerms): VersionTerms {
  return {
    priceMinor: input.priceMinor ?? current?.priceMinor ?? null,
    rules: input.rules ?? current?.rules ?? null,
    fulfillmentPlan: input.fulfillmentPlan ? normalizePlan(input.fulfillmentPlan) : (current?.fulfillmentPlan ?? null),
    costPolicy: input.costPolicy ?? current?.costPolicy ?? null,
    startsAt: input.startsAt,
    endsAt: input.endsAt,
  };
}

function normalizePlan(p: FulfillmentPlan): FulfillmentPlan {
  const out: FulfillmentPlan = { ...p, coverage: [...p.coverage] };
  if (out.cutoffAt === undefined) delete out.cutoffAt;
  return out;
}

function parseStored<T>(schema: z.ZodType<T>, value: unknown): T | null {
  if (value === null || value === undefined) return null;
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Normalized terms of a `campaign_versions` row (stored jsonb re-validated with the input schemas). */
export function termsFromRow(v: Row): VersionTerms {
  const plan = parseStored(FulfillmentPlanSchema, v.fulfillment_plan);
  return {
    priceMinor: v.price_minor === null || v.price_minor === undefined ? null : Number(v.price_minor),
    rules: parseStored(BoxRulesSchema, v.rules),
    fulfillmentPlan: plan ? normalizePlan(plan) : null,
    costPolicy: parseStored(CostPolicySchema, v.cost_policy),
    startsAt: new Date(v.starts_at).toISOString(),
    endsAt: new Date(v.ends_at).toISOString(),
  };
}

/** Stable JSON: object keys sorted recursively, undefined members dropped. */
export function canonicalJson(value: unknown): string {
  if (value === undefined || value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(',')}}`;
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/** True when two term sets are materially identical (a new version is needed otherwise). */
export function sameTerms(a: VersionTerms, b: VersionTerms): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

/** Names of the material term groups that differ (audit detail). */
export function changedTermFields(a: VersionTerms, b: VersionTerms): string[] {
  return (Object.keys(a) as Array<keyof VersionTerms>).filter((k) => canonicalJson(a[k]) !== canonicalJson(b[k]));
}

/**
 * Merchant-facing terms hash of ONE exact version: what an invited merchant reviews and signs (BR-034).
 * sha256 over canonical JSON of { schema, campaignId, version, kind, priceMinor, rules, fulfillmentPlan, startsAt,
 * endsAt }. The cost policy and sponsor funding are platform-side economics (bound by the economics proof hash
 * instead); the merchant's own products, payouts and allocations are its own input to `acceptCampaign` and are
 * stored with the acceptance. Including campaignId + version makes every version's hash distinct, so an
 * acceptance can never be replayed against a successor version.
 */
export function merchantTermsHash(campaignId: string, version: number, kind: CampaignKind, t: VersionTerms): string {
  return sha256Hex(
    canonicalJson({
      schema: 'liwa.campaign.terms/1',
      campaignId,
      version,
      kind,
      priceMinor: t.priceMinor,
      rules: t.rules,
      fulfillmentPlan: t.fulfillmentPlan,
      startsAt: t.startsAt,
      endsAt: t.endsAt,
    }),
  );
}

// ------------------------------------------------------------------------------------------------ DTOs

export interface VariantView {
  id: string;
  businessId: string;
  productId: string;
  sku: string;
  label: string;
  priceMinor: number;
  currency: 'AED';
  unit: string;
  taxCode?: string;
  attributes: Record<string, unknown>;
  active: boolean;
  version: number;
}

export interface EligibleProductDto {
  campaignProductId: string;
  businessId: string;
  variant: VariantView;
  maximumPerBox: number;
  availableQuantity: number;
}

export interface CampaignDto {
  id: string;
  regionId: string;
  name: { en: string; ar?: string };
  kind: CampaignKind;
  priceMinor?: number;
  rules?: BoxRules;
  fulfillmentPlan?: FulfillmentPlan;
  startsAt: string;
  endsAt: string;
  costPolicy?: CostPolicy;
  status: CampaignStatus;
  version: number;
  eligibleProducts: EligibleProductDto[];
}

export type PublicCampaignDto = Omit<CampaignDto, 'costPolicy'> & {
  /**
   * Public reads of BOX campaigns with a box cap (cust-commerce G4): boxes still available on the served version
   * (cap − reserved − sold, never negative) and whether none is left. Indicative only (public responses are briefly
   * cached); reserving a box stays the authority (409 CAMPAIGN_SOLD_OUT).
   */
  remainingBoxes?: number;
  soldOut?: boolean;
};

export interface ParticipationProductDto {
  variantId: string;
  branchId: string;
  allocatedQuantity: number;
  payoutPerUnitMinor: number;
  maxPerBox: number;
}

export interface ParticipationDto {
  id: string;
  businessId: string;
  campaignId: string;
  campaignVersion: number;
  status: ParticipationStatus;
  termsHash?: string;
  products: ParticipationProductDto[];
  /** Participation lists only (B12): enough campaign context to render an invitation row without another call. */
  campaign?: ParticipationCampaignDto;
  /** Participation lists only: the participating business's public name (admin rows need no extra join). */
  businessName?: { en: string; ar?: string };
}

/** Campaign summary on a participation (B12): name, kind, observed status and the participation version's window. */
export interface ParticipationCampaignDto {
  name: { en: string; ar?: string };
  kind: CampaignKind;
  status: CampaignStatus;
  startsAt: string;
  endsAt: string;
}

/** Status as observed now: a published/paused campaign whose served version ended reads ENDED before the job runs. */
export function effectiveStatus(stored: CampaignStatus, servedEndsAt: string | null, now = Date.now()): CampaignStatus {
  if ((stored === 'PUBLISHED' || stored === 'PAUSED') && servedEndsAt && Date.parse(servedEndsAt) <= now) return 'ENDED';
  return stored;
}

export function localizedName(c: Row): { en: string; ar?: string } {
  return c.name_ar ? { en: c.name_en, ar: c.name_ar } : { en: c.name_en };
}

/**
 * Admin Campaign: identity + the LATEST version's terms (a pending successor of a published version included),
 * `version` = latest version number (also the ETag / If-Match value). `status` is the campaign status; while a
 * successor is negotiated a PUBLISHED campaign keeps serving its published version (see the public projection).
 */
export function toCampaignDto(c: Row, latest: Row, eligibleProducts: EligibleProductDto[], servedEndsAt: string | null): CampaignDto {
  const t = termsFromRow(latest);
  const dto: CampaignDto = {
    id: c.id,
    regionId: c.region_id,
    name: localizedName(c),
    kind: c.kind,
    startsAt: t.startsAt,
    endsAt: t.endsAt,
    status: effectiveStatus(c.status, servedEndsAt),
    version: latest.version,
    eligibleProducts,
  };
  if (t.priceMinor !== null) dto.priceMinor = t.priceMinor;
  if (t.rules) dto.rules = t.rules;
  if (t.fulfillmentPlan) dto.fulfillmentPlan = t.fulfillmentPlan;
  if (t.costPolicy) dto.costPolicy = t.costPolicy;
  return dto;
}

/**
 * PublicCampaign of one exact version (the served/published version for customers, or the participation's version
 * in the merchant terms view). Never carries the cost policy, funding, payouts or other merchants' terms.
 */
export function toPublicCampaignDto(c: Row, version: Row, eligibleProducts: EligibleProductDto[], status: CampaignStatus): PublicCampaignDto {
  const t = termsFromRow(version);
  const dto: PublicCampaignDto = {
    id: c.id,
    regionId: c.region_id,
    name: localizedName(c),
    kind: c.kind,
    startsAt: t.startsAt,
    endsAt: t.endsAt,
    status,
    version: version.version,
    eligibleProducts,
  };
  if (t.priceMinor !== null) dto.priceMinor = t.priceMinor;
  if (t.rules) dto.rules = t.rules;
  if (t.fulfillmentPlan) dto.fulfillmentPlan = t.fulfillmentPlan;
  return dto;
}

/**
 * Participation. `termsHash` is the merchant-facing hash of the participation's version — the value the merchant
 * echoes in ParticipationInput.termsHash; an accepted participation stores the same hash as acceptance evidence.
 * `products` is empty for an INVITED participation (the contract's `minItems: 1` cannot hold before the merchant
 * nominates products). PROPOSED participations carry the previous version's commitment as a pre-filled proposal.
 */
export function toParticipationDto(p: Row, products: Row[]): ParticipationDto {
  const dto: ParticipationDto = {
    id: p.id,
    businessId: p.business_id,
    campaignId: p.campaign_id,
    campaignVersion: p.version,
    status: p.status,
    products: products.map((r) => ({
      variantId: r.variant_id,
      branchId: r.branch_id,
      allocatedQuantity: Number(r.allocated_quantity),
      payoutPerUnitMinor: Number(r.payout_per_unit_minor),
      maxPerBox: Number(r.max_per_box),
    })),
  };
  const hash = p.version_terms_hash ?? p.terms_hash;
  if (hash) dto.termsHash = hash;
  if (p.business_name_en) dto.businessName = p.business_name_ar ? { en: p.business_name_en, ar: p.business_name_ar } : { en: p.business_name_en };
  // Rows read with the campaign summary columns (participation lists) carry the B12 campaign summary.
  if (p.campaign_name_en && p.version_starts_at && p.version_ends_at) {
    dto.campaign = {
      name: p.campaign_name_ar ? { en: p.campaign_name_en, ar: p.campaign_name_ar } : { en: p.campaign_name_en },
      kind: p.campaign_kind,
      status: effectiveStatus(p.campaign_status, p.served_ends_at ? new Date(p.served_ends_at).toISOString() : null),
      startsAt: new Date(p.version_starts_at).toISOString(),
      endsAt: new Date(p.version_ends_at).toISOString(),
    };
  }
  return dto;
}
