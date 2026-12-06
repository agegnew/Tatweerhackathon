import { z } from 'zod';
import { Row } from '../../core/database/db';
import { zMinor, zUuid } from '../../core/http/zod.pipe';
import { iso, localized } from '../rewards/paging';
import { LocalizedTextInput } from '../rewards/reward-model';
import { FundedRewardSummary } from '../rewards/rewards.service';
import { ASSURANCE_LEVELS, ChallengeRules, normalizeRules, STAMP_KINDS } from './challenge-rules';

/**
 * OpenAPI ChallengeRules / ChallengeInput. Note on `allowHistoricalStamps`: the published schema renders it as
 * `const: true` through a shared YAML anchor (`*id003`, the same node as `openNow`), while 07-PASSPORT §5 and the
 * demo fixture use `false` as the no-backfill default. Both booleans are accepted and stored as given; the
 * evaluator honours them (see challenge-rules.ts). `repeatable` stays `false` (v1 baseline).
 */
export const ChallengeRulesInput = z
  .strictObject({
    eligibleStampKinds: z.array(z.enum(STAMP_KINDS)).min(1).max(3),
    eligibleBusinessIds: z.array(zUuid).max(500).optional(),
    minimumNetMerchandiseMinor: zMinor.optional(),
    minimumDistinctBusinesses: z.number().int().min(1).max(100).optional(),
    targetCount: z.number().int().min(1).max(1000),
    allowedAssurance: z.array(z.enum(ASSURANCE_LEVELS)).min(1).max(3),
    allowHistoricalStamps: z.boolean(),
    repeatable: z.literal(false),
    ruleVersion: z.number().int().min(1).max(1_000_000),
  })
  .refine((r) => r.minimumDistinctBusinesses === undefined || r.minimumDistinctBusinesses <= r.targetCount, {
    message: 'minimumDistinctBusinesses cannot exceed targetCount',
    path: ['minimumDistinctBusinesses'],
  })
  .refine(
    (r) =>
      r.minimumDistinctBusinesses === undefined ||
      r.eligibleBusinessIds === undefined ||
      new Set(r.eligibleBusinessIds).size >= r.minimumDistinctBusinesses,
    { message: 'Not enough eligible businesses for minimumDistinctBusinesses', path: ['eligibleBusinessIds'] },
  );

export const ChallengeInputSchema = z
  .strictObject({
    programId: zUuid,
    businessId: zUuid.optional(),
    title: LocalizedTextInput,
    rules: ChallengeRulesInput,
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
  })
  .refine((c) => new Date(c.endsAt).getTime() > new Date(c.startsAt).getTime(), {
    message: 'endsAt must be after startsAt',
    path: ['endsAt'],
  });
export type ChallengeInput = z.infer<typeof ChallengeInputSchema>;

export type ChallengeStatus = 'DRAFT' | 'PUBLISHED' | 'PAUSED' | 'ENDED';

export interface ChallengeDto {
  id: string;
  programId: string;
  businessId?: string;
  title: { en: string; ar?: string };
  rules: ChallengeRules;
  startsAt: string;
  endsAt: string;
  status: ChallengeStatus;
  rewardSummary?: string;
}

/** Stored terms: deduplicated lists and the server-assigned version number as `ruleVersion`. */
export function rulesForStorage(input: ChallengeInput['rules'], version: number, eligibleBusinessIds?: string[]): ChallengeRules {
  const rules: ChallengeRules = {
    eligibleStampKinds: [...new Set(input.eligibleStampKinds)],
    targetCount: input.targetCount,
    allowedAssurance: [...new Set(input.allowedAssurance)],
    allowHistoricalStamps: input.allowHistoricalStamps,
    repeatable: false,
    ruleVersion: version,
  };
  const businesses = eligibleBusinessIds ?? input.eligibleBusinessIds;
  if (businesses) rules.eligibleBusinessIds = [...new Set(businesses)];
  if (input.minimumNetMerchandiseMinor !== undefined) rules.minimumNetMerchandiseMinor = input.minimumNetMerchandiseMinor;
  if (input.minimumDistinctBusinesses !== undefined) rules.minimumDistinctBusinesses = input.minimumDistinctBusinesses;
  return rules;
}

function day(isoString: string): string {
  return isoString.slice(0, 10);
}

/**
 * Disclosure of the funded rewards attached to a version (07 §6: limited capacity must be disclosed before
 * participation). Never includes funding references. Absent for an explicitly unfunded exploration challenge.
 */
export function rewardSummaryOf(rewards: FundedRewardSummary[] | undefined): string | undefined {
  if (!rewards?.length) return undefined;
  const parts = rewards.map((r) => {
    if (r.status === 'PAUSED') return `${r.title}: new rewards paused`;
    const remaining = Math.max(0, r.quantityCap - r.issuedCount);
    if (remaining === 0) return `${r.title}: all ${r.quantityCap} rewards have been issued`;
    return `${r.title}: limited to ${r.quantityCap} rewards (${remaining} remaining), valid until ${day(r.validUntil)}`;
  });
  const text = parts.join('; ');
  return text.length > 1000 ? `${text.slice(0, 997)}...` : text;
}

export function toChallengeDto(c: Row, rewards?: FundedRewardSummary[]): ChallengeDto {
  const rules = normalizeRules(c.rules, c.version);
  rules.ruleVersion = c.version;
  const dto: ChallengeDto = {
    id: c.id,
    programId: c.program_id,
    title: localized(c.title_en, c.title_ar),
    rules,
    startsAt: iso(c.starts_at),
    endsAt: iso(c.ends_at),
    status: c.status,
  };
  if (c.business_id) dto.businessId = c.business_id;
  const summary = rewardSummaryOf(rewards);
  if (summary) dto.rewardSummary = summary;
  return dto;
}
