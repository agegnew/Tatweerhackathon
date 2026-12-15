import { z } from 'zod';
import { Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { zMinor, zUuid } from '../../core/http/zod.pipe';
import { iso, localized } from './paging';

/** Request/response shapes mirroring OpenAPI RewardInput / RewardDefinition / RewardGrant / Redemption. */

export const LocalizedTextInput = z.strictObject({
  en: z.string().trim().min(1).max(4000),
  ar: z.string().trim().max(4000).optional(),
});

export const REWARD_KINDS = ['DISCOUNT', 'PRODUCT', 'EXPERIENCE'] as const;
export type RewardKind = (typeof REWARD_KINDS)[number];

export const RewardTermsInput = z.strictObject({
  eligibleVariantIds: z.array(zUuid).max(100).optional(),
  discountMinor: zMinor.optional(),
  discountPercentBps: z.number().int().min(1).max(10_000).optional(),
  minimumSpendMinor: zMinor.optional(),
  redeemingBusinessIds: z.array(zUuid).max(20),
  redemptionInstructions: z.string().max(2000),
});
export type RewardTerms = z.infer<typeof RewardTermsInput>;

export const RewardInputSchema = z.strictObject({
  challengeId: zUuid.optional(),
  title: LocalizedTextInput,
  kind: z.enum(REWARD_KINDS),
  terms: RewardTermsInput,
  quantityCap: z.number().int().min(1).max(1_000_000),
  fundingReference: z.string().max(200),
  validUntil: z.iso.datetime({ offset: true }),
});
export type RewardInput = z.infer<typeof RewardInputSchema>;

export const RedemptionInputSchema = z.strictObject({
  businessId: zUuid,
  checkoutId: zUuid.optional(),
});
export type RedemptionInput = z.infer<typeof RedemptionInputSchema>;

export const ConfirmRedemptionSchema = z.strictObject({
  redemptionToken: z.string().min(32).max(256),
});

export type DefinitionStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'ENDED';
export type GrantStatus = 'AVAILABLE' | 'RESERVED' | 'REDEEMED' | 'EXPIRED' | 'REVOKED';
export type RedemptionStatus = 'RESERVED' | 'CONFIRMED' | 'RELEASED' | 'EXPIRED' | 'REVERSED';

export interface RewardDefinitionDto {
  id: string;
  challengeId?: string;
  title: { en: string; ar?: string };
  kind: RewardKind;
  terms: RewardTerms;
  quantityCap: number;
  fundingReference: string;
  validUntil: string;
  status: DefinitionStatus;
  issuedCount: number;
}

/** Customer-facing projection: never carries the private funding reference or issued counts. */
export interface PublicRewardDefinitionDto {
  id: string;
  challengeId?: string;
  title: { en: string; ar?: string };
  kind: RewardKind;
  terms: RewardTerms;
  quantityCap: number;
  validUntil: string;
  status: DefinitionStatus;
}

export interface RewardGrantDto {
  id: string;
  definition: PublicRewardDefinitionDto;
  status: GrantStatus;
  expiresAt: string;
  version: number;
}

export interface RedemptionDto {
  id: string;
  rewardGrantId: string;
  businessId: string;
  status: RedemptionStatus;
  expiresAt: string;
  /** What is being redeemed (B8), from the grant's frozen terms: shown at the counter before and after confirming. */
  reward?: RedemptionRewardDto;
  /** Only in the reserve response: the short-lived single-use proof shown to the merchant. Stored hashed. */
  redemptionToken?: string;
}

/** Reward summary carried by a redemption (B8). */
export interface RedemptionRewardDto {
  title: { en: string; ar?: string };
  kind: RewardKind;
}

/** Terms frozen into `reward_grants.terms_snapshot` at issuance; later definition changes never alter them. */
export interface GrantTermsSnapshot {
  rewardDefinitionId: string;
  businessId: string;
  challengeId: string | null;
  title: { en: string; ar?: string };
  kind: RewardKind;
  terms: RewardTerms;
  quantityCap: number;
  validUntil: string;
  issuedAt: string;
  evidenceStampIds: string[];
}

/** Normalizes stored terms to the contract shape (drops unknown keys, keeps only defined optional fields). */
export function normalizeTerms(raw: unknown): RewardTerms {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: RewardTerms = {
    redeemingBusinessIds: Array.isArray(r.redeemingBusinessIds) ? (r.redeemingBusinessIds as string[]) : [],
    redemptionInstructions: typeof r.redemptionInstructions === 'string' ? r.redemptionInstructions : '',
  };
  if (Array.isArray(r.eligibleVariantIds)) out.eligibleVariantIds = r.eligibleVariantIds as string[];
  if (typeof r.discountMinor === 'number') out.discountMinor = r.discountMinor;
  if (typeof r.discountPercentBps === 'number') out.discountPercentBps = r.discountPercentBps;
  if (typeof r.minimumSpendMinor === 'number') out.minimumSpendMinor = r.minimumSpendMinor;
  return out;
}

export function toDefinitionDto(r: Row): RewardDefinitionDto {
  const dto: RewardDefinitionDto = {
    id: r.id,
    title: localized(r.title_en, r.title_ar),
    kind: r.kind,
    terms: normalizeTerms(r.terms),
    quantityCap: r.quantity_cap,
    fundingReference: r.funding_reference,
    validUntil: iso(r.valid_until),
    status: r.status,
    issuedCount: r.issued_count,
  };
  if (r.challenge_id) dto.challengeId = r.challenge_id;
  return dto;
}

/** Grant projection built from the frozen snapshot plus the definition's current lifecycle status. */
export function toGrantDto(r: Row, now: Date = new Date()): RewardGrantDto {
  const s = (r.terms_snapshot ?? {}) as Partial<GrantTermsSnapshot>;
  const definition: PublicRewardDefinitionDto = {
    id: r.reward_definition_id,
    title: s.title ?? localized(r.title_en, r.title_ar),
    kind: (s.kind ?? r.kind) as RewardKind,
    terms: normalizeTerms(s.terms ?? r.terms),
    quantityCap: s.quantityCap ?? r.quantity_cap,
    validUntil: s.validUntil ?? iso(r.valid_until),
    status: r.definition_status,
  };
  const challengeId = s.challengeId ?? r.challenge_id;
  if (challengeId) definition.challengeId = challengeId;
  return { id: r.id, definition, status: displayGrantStatus(r, now), expiresAt: iso(r.expires_at), version: r.version };
}

/** An AVAILABLE grant past its expiry is shown as EXPIRED before the expiry job records it (reads never write). */
export function displayGrantStatus(r: Row, now: Date): GrantStatus {
  if (r.status === 'AVAILABLE' && new Date(r.expires_at).getTime() <= now.getTime()) return 'EXPIRED';
  return r.status;
}

/**
 * Redemption projection. `grant` (the reward_grants row, joined with the definition's title/kind when available) adds
 * the B8 reward summary from the grant's frozen terms snapshot.
 */
export function toRedemptionDto(r: Row, token?: string, grant?: Row | null): RedemptionDto {
  const dto: RedemptionDto = {
    id: r.id,
    rewardGrantId: r.reward_grant_id,
    businessId: r.business_id,
    status: r.status,
    expiresAt: iso(r.expires_at),
  };
  const reward = grant ? redemptionRewardOf(grant) : null;
  if (reward) dto.reward = reward;
  if (token) dto.redemptionToken = token;
  return dto;
}

/** Title and kind of a grant: its frozen snapshot first, else the definition columns joined into the row. */
export function redemptionRewardOf(grant: Row): RedemptionRewardDto | null {
  const s = (grant.terms_snapshot ?? {}) as Partial<GrantTermsSnapshot>;
  const title = s.title?.en ? s.title : grant.title_en ? localized(grant.title_en, grant.title_ar) : null;
  const kind = (s.kind ?? grant.kind) as RewardKind | undefined;
  if (!title || !kind || !(REWARD_KINDS as readonly string[]).includes(kind)) return null;
  return { title: title.ar ? { en: title.en, ar: title.ar } : { en: title.en }, kind };
}

/**
 * Kind-specific term validation (12-API §7 conditional constraints). DISCOUNT needs exactly one of a positive
 * fixed amount or a percentage; PRODUCT names eligible variants; EXPERIENCE/PRODUCT carry no discount fields.
 * Benefits are never cash or stored value.
 */
export function assertKindTerms(kind: RewardKind, terms: RewardTerms): void {
  const hasFixed = terms.discountMinor !== undefined;
  const hasPercent = terms.discountPercentBps !== undefined;
  if (kind === 'DISCOUNT') {
    if (hasFixed === hasPercent) {
      throw Errors.unprocessable('INVALID_REWARD_TERMS', 'A DISCOUNT reward needs exactly one of discountMinor or discountPercentBps');
    }
    if (hasFixed && (terms.discountMinor ?? 0) <= 0) {
      throw Errors.unprocessable('INVALID_REWARD_TERMS', 'A fixed discount must be a positive amount');
    }
    return;
  }
  if (hasFixed || hasPercent) {
    throw Errors.unprocessable('INVALID_REWARD_TERMS', `A ${kind} reward cannot carry discount amounts`);
  }
  if (kind === 'PRODUCT' && !terms.eligibleVariantIds?.length) {
    throw Errors.unprocessable('INVALID_REWARD_TERMS', 'A PRODUCT reward must name at least one eligible variant');
  }
}
