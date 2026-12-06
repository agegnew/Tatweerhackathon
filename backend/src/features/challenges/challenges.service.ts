import { Injectable, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { JobRegistry } from '../../core/jobs/job-registry';
import { Actor } from '../../core/security/actor';
import { AccessService } from '../memberships/access.service';
import { clampLimit, decodeTimeCursor, LoyaltyPage, pageOf, pgCode } from '../rewards/paging';
import { RewardsService } from '../rewards/rewards.service';
import { ChallengeDto, ChallengeInput, rulesForStorage, toChallengeDto } from './challenge-model';
import { ChallengeRules } from './challenge-rules';

export const CHALLENGES_END_JOB = 'challenges.end-expired';

/**
 * Versioned challenge definitions (BE-017, 07-PASSPORT §5). Owns `challenges`.
 *
 * - Each version is an immutable row once published. Editing a published version drafts (or updates the single
 *   open draft of) a successor version in the same lineage; publishing the successor makes it the version new
 *   participants join, while users already participating keep their pinned version (ChallengeProgressService).
 * - Merchant challenges (`rewards.manage` / `rewards.read`) are scoped to the path business and may only count
 *   that business's stamps; publishing requires a verified business and an ACTIVE funded reward with capacity.
 * - Regional challenges (`region.challenges.manage`) are scoped to the admin's region; participants must be
 *   verified businesses of the region. A regional version may be published as an explicitly unfunded exploration
 *   challenge; merchants fund rewards for it with their own definitions (their explicit consent), never the admin.
 * - Public reads expose only non-draft versions; the public list shows live current versions.
 *
 * MODULE BOUNDARY NOTE: `passport_programs`, `businesses` and `regions` are read READ-ONLY for scoping/validation.
 */
@Injectable()
export class ChallengesService implements OnModuleInit {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly rewards: RewardsService,
    private readonly audit: AuditService,
    private readonly jobs: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: CHALLENGES_END_JOB, intervalMs: 60_000, run: async () => void (await this.endExpired()) });
  }

  // ------------------------------------------------------------------ public

  /** listChallenges: live current versions (published, not ended, not superseded), optionally by region. */
  async listPublic(regionId: string | undefined, page: LoyaltyPage = {}): Promise<{ items: ChallengeDto[]; nextCursor: string | null }> {
    const limit = clampLimit(page.limit);
    const c = decodeTimeCursor(page.cursor);
    const rows = await this.db.query(
      `SELECT ch.*, ch.starts_at::text AS sort_key
         FROM challenges ch
         JOIN passport_programs p ON p.id = ch.program_id AND p.active
         JOIN regions r ON r.id = p.region_id AND r.status = 'ACTIVE'
         LEFT JOIN businesses b ON b.id = ch.business_id
        WHERE ch.status = 'PUBLISHED' AND ch.ends_at > now()
          AND (ch.business_id IS NULL OR b.status = 'VERIFIED')
          AND ($1::uuid IS NULL OR p.region_id = $1::uuid)
          AND NOT EXISTS (SELECT 1 FROM challenges s WHERE s.lineage_id = ch.lineage_id AND s.version > ch.version AND s.status <> 'DRAFT')
          AND ($2::timestamptz IS NULL OR (ch.starts_at, ch.id) > ($2::timestamptz, $3::uuid))
        ORDER BY ch.starts_at, ch.id LIMIT $4`,
      [regionId ?? null, c?.k ?? null, c?.id ?? null, limit + 1],
    );
    return this.withRewards(rows, limit);
  }

  /** getChallenge: any non-draft version (historical terms stay readable for participants). */
  async getPublic(challengeId: string): Promise<ChallengeDto> {
    const row = await this.db.maybeOne(`SELECT * FROM challenges WHERE id = $1 AND status <> 'DRAFT'`, [challengeId]);
    if (!row) throw Errors.notFound('Challenge not found');
    const rewards = await this.rewards.fundedRewardsFor([row.id]);
    return toChallengeDto(row, rewards.get(row.id));
  }

  // ------------------------------------------------------------------ regional

  async createRegional(actor: Actor, regionId: string, input: ChallengeInput): Promise<ChallengeDto> {
    const region = await this.access.requireRegion(actor, regionId, 'region.challenges.manage');
    if (input.businessId) {
      throw Errors.validation('A regional challenge has no owning business', [{ field: 'businessId', code: 'not_allowed' }]);
    }
    return this.db.transaction(async () => {
      await this.requireProgramInRegion(input.programId, region.regionId);
      if (input.rules.eligibleBusinessIds?.length) await this.requireRegionParticipants(region.regionId, input.rules.eligibleBusinessIds);
      const row = await this.insertVersion({ input, businessId: null, createdBy: region.userId });
      return toChallengeDto(row);
    });
  }

  async publishRegional(actor: Actor, regionId: string, challengeId: string): Promise<ChallengeDto> {
    const region = await this.access.requireRegion(actor, regionId, 'region.challenges.manage');
    return this.db.transaction(async () => {
      const ref = await this.db.maybeOne(
        `SELECT c.id, c.lineage_id FROM challenges c JOIN passport_programs p ON p.id = c.program_id
          WHERE c.id = $1 AND c.business_id IS NULL AND p.region_id = $2`,
        [challengeId, region.regionId],
      );
      if (!ref) throw Errors.notFound('Challenge not found');
      const c = await this.lockVersion(ref.lineage_id, challengeId);
      if (c.status === 'PUBLISHED') return this.dtoWithRewards(c);
      if (c.status !== 'DRAFT') throw Errors.conflict('CHALLENGE_NOT_DRAFT', 'Only a draft challenge version can be published');
      await this.requirePublishable(c, region.regionId);
      const eligible = (c.rules as ChallengeRules).eligibleBusinessIds;
      if (eligible?.length) await this.requireRegionParticipants(region.regionId, eligible);
      const published = await this.markPublished(c);
      await this.audit.record({
        action: 'challenge.published',
        resourceType: 'challenge',
        resourceId: c.id,
        regionId: region.regionId,
        detail: { version: c.version, lineageId: c.lineage_id, supersedesId: c.supersedes_id, scope: 'REGION' },
      });
      return this.dtoWithRewards(published);
    });
  }

  // ------------------------------------------------------------------ merchant

  async listMerchant(actor: Actor, businessId: string, page: LoyaltyPage = {}) {
    await this.access.requireBusiness(actor, businessId, 'rewards.read');
    const limit = clampLimit(page.limit);
    const c = decodeTimeCursor(page.cursor);
    const rows = await this.db.query(
      `SELECT ch.*, ch.created_at::text AS sort_key FROM challenges ch
        WHERE ch.business_id = $1 AND ($2::timestamptz IS NULL OR (ch.created_at, ch.id) < ($2::timestamptz, $3::uuid))
        ORDER BY ch.created_at DESC, ch.id DESC LIMIT $4`,
      [businessId, c?.k ?? null, c?.id ?? null, limit + 1],
    );
    return this.withRewards(rows, limit);
  }

  async createMerchant(actor: Actor, businessId: string, input: ChallengeInput): Promise<ChallengeDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'rewards.manage');
    this.assertPathBusiness(input, businessId);
    return this.db.transaction(async () => {
      await this.requireProgramInRegion(input.programId, access.regionId);
      const eligible = this.merchantEligibleBusinesses(input, businessId);
      const row = await this.insertVersion({ input, businessId, createdBy: access.userId, eligibleBusinessIds: eligible });
      return toChallengeDto(row);
    });
  }

  /**
   * updateMerchantChallenge: a DRAFT version is edited in place. Published terms are immutable: editing a
   * non-draft version drafts the lineage's successor version (or updates the open successor draft) and returns it.
   */
  async updateMerchant(actor: Actor, businessId: string, challengeId: string, input: ChallengeInput): Promise<ChallengeDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'rewards.manage');
    this.assertPathBusiness(input, businessId);
    return this.db.transaction(async () => {
      const ref = await this.db.maybeOne(`SELECT lineage_id FROM challenges WHERE id = $1 AND business_id = $2`, [challengeId, businessId]);
      if (!ref) throw Errors.notFound('Challenge not found');
      const versions = await this.lockLineage(ref.lineage_id);
      const current = versions.find((v) => v.id === challengeId)!;
      await this.requireProgramInRegion(input.programId, access.regionId);
      const eligible = this.merchantEligibleBusinesses(input, businessId);
      const draft = current.status === 'DRAFT' ? current : versions.find((v) => v.status === 'DRAFT');
      if (current.status !== 'DRAFT' && input.programId !== current.program_id) {
        throw Errors.unprocessable('INELIGIBLE', 'A successor version must stay in the same passport program', [{ field: 'programId' }]);
      }
      if (draft) {
        const rules = rulesForStorage(input.rules, draft.version, eligible);
        const row = await this.db.one(
          `UPDATE challenges SET program_id = $2, title_en = $3, title_ar = $4, rules = $5, starts_at = $6, ends_at = $7, updated_at = now()
            WHERE id = $1 RETURNING *`,
          [draft.id, input.programId, input.title.en, input.title.ar ?? null, JSON.stringify(rules), input.startsAt, input.endsAt],
        );
        return this.dtoWithRewards(row);
      }
      const latestPublished = versions.filter((v) => v.status !== 'DRAFT').pop()!;
      const row = await this.insertVersion({
        input,
        businessId,
        createdBy: access.userId,
        eligibleBusinessIds: eligible,
        lineage: { lineageId: ref.lineage_id, version: Math.max(...versions.map((v) => v.version)) + 1, supersedesId: latestPublished.id },
      });
      return toChallengeDto(row);
    });
  }

  async publishMerchant(actor: Actor, businessId: string, challengeId: string): Promise<ChallengeDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'rewards.manage');
    this.access.requireOperational(access);
    return this.db.transaction(async () => {
      const ref = await this.db.maybeOne(`SELECT lineage_id FROM challenges WHERE id = $1 AND business_id = $2`, [challengeId, businessId]);
      if (!ref) throw Errors.notFound('Challenge not found');
      const c = await this.lockVersion(ref.lineage_id, challengeId);
      if (c.status === 'PUBLISHED') return this.dtoWithRewards(c);
      if (c.status !== 'DRAFT') throw Errors.conflict('CHALLENGE_NOT_DRAFT', 'Only a draft challenge version can be published');
      await this.requirePublishable(c, access.regionId);
      const funded = (await this.rewards.fundedRewardsFor([c.id])).get(c.id) ?? [];
      const now = Date.now();
      const usable = funded.filter(
        (r) => r.status === 'ACTIVE' && r.businessId === businessId && r.issuedCount < r.quantityCap && new Date(r.validUntil).getTime() > now,
      );
      if (!usable.length) {
        throw Errors.unprocessable(
          'UNFUNDED_REWARD',
          'Publishing a merchant challenge requires an active funded reward linked to this version (create and activate one first)',
        );
      }
      const published = await this.markPublished(c);
      await this.audit.record({
        action: 'challenge.published',
        resourceType: 'challenge',
        resourceId: c.id,
        businessId,
        regionId: access.regionId,
        detail: {
          version: c.version,
          lineageId: c.lineage_id,
          supersedesId: c.supersedes_id,
          scope: 'BUSINESS',
          rewardDefinitionIds: usable.map((r) => r.rewardDefinitionId),
        },
      });
      return this.dtoWithRewards(published);
    });
  }

  /** Marks versions whose window has passed as ENDED (display state; evaluation still honors late in-window evidence). */
  async endExpired(): Promise<number> {
    const rows = await this.db.transaction(() =>
      this.db.query(
        `UPDATE challenges SET status = 'ENDED', updated_at = now() WHERE status IN ('PUBLISHED','PAUSED') AND ends_at <= now() RETURNING id`,
      ),
    );
    return rows.length;
  }

  // ------------------------------------------------------------------ internals

  private assertPathBusiness(input: ChallengeInput, businessId: string): void {
    if (input.businessId && input.businessId !== businessId) {
      throw Errors.validation('businessId is derived from the path', [{ field: 'businessId', code: 'mismatch' }]);
    }
  }

  /** A merchant challenge counts only its own business's stamps (no community agreement in this baseline). */
  private merchantEligibleBusinesses(input: ChallengeInput, businessId: string): string[] {
    const listed = [...new Set(input.rules.eligibleBusinessIds ?? [businessId])];
    if (listed.length !== 1 || listed[0] !== businessId) {
      throw Errors.unprocessable(
        'INELIGIBLE',
        'Merchant challenges can only count the business’s own stamps; multi-merchant challenges are regional',
        [{ field: 'rules.eligibleBusinessIds' }],
      );
    }
    if ((input.rules.minimumDistinctBusinesses ?? 1) > 1) {
      throw Errors.unprocessable('INELIGIBLE', 'A single-business challenge cannot require several distinct businesses', [
        { field: 'rules.minimumDistinctBusinesses' },
      ]);
    }
    return [businessId];
  }

  private async requireProgramInRegion(programId: string, regionId: string): Promise<void> {
    const p = await this.db.maybeOne(`SELECT region_id, active FROM passport_programs WHERE id = $1`, [programId]);
    if (!p || p.region_id !== regionId || !p.active) {
      throw Errors.unprocessable('INELIGIBLE', 'The passport program is not an active program of this region', [{ field: 'programId' }]);
    }
  }

  private async requireRegionParticipants(regionId: string, businessIds: string[]): Promise<void> {
    const ids = [...new Set(businessIds)];
    const ok = await this.db.query<{ id: string }>(
      `SELECT id FROM businesses WHERE id = ANY($1::uuid[]) AND region_id = $2 AND status = 'VERIFIED'`,
      [ids, regionId],
    );
    if (ok.length !== ids.length) {
      const known = new Set(ok.map((r) => r.id));
      throw Errors.unprocessable(
        'INELIGIBLE',
        'Every participating business must be a verified business of this region',
        ids.filter((id) => !known.has(id)).map((id) => ({ field: 'rules.eligibleBusinessIds', businessId: id })),
      );
    }
  }

  private async requirePublishable(c: Row, regionId: string): Promise<void> {
    if (new Date(c.ends_at).getTime() <= Date.now()) {
      throw Errors.unprocessable('INELIGIBLE', 'The challenge window has already ended; adjust endsAt before publishing');
    }
    await this.requireProgramInRegion(c.program_id, regionId);
  }

  private async markPublished(c: Row): Promise<Row> {
    const rules = { ...(c.rules as Record<string, unknown>), ruleVersion: c.version, repeatable: false };
    return this.db.one(
      `UPDATE challenges SET status = 'PUBLISHED', published_at = now(), rules = $2, updated_at = now() WHERE id = $1 RETURNING *`,
      [c.id, JSON.stringify(rules)],
    );
  }

  private async lockLineage(lineageId: string): Promise<Row[]> {
    return this.db.query(`SELECT * FROM challenges WHERE lineage_id = $1 ORDER BY version FOR UPDATE`, [lineageId]);
  }

  private async lockVersion(lineageId: string, challengeId: string): Promise<Row> {
    const versions = await this.lockLineage(lineageId);
    return versions.find((v) => v.id === challengeId)!;
  }

  private async insertVersion(args: {
    input: ChallengeInput;
    businessId: string | null;
    createdBy: string;
    eligibleBusinessIds?: string[];
    lineage?: { lineageId: string; version: number; supersedesId: string };
  }): Promise<Row> {
    const id = randomUUID();
    const version = args.lineage?.version ?? 1;
    const rules = rulesForStorage(args.input.rules, version, args.eligibleBusinessIds);
    try {
      return await this.db.one(
        `INSERT INTO challenges(id, lineage_id, supersedes_id, program_id, business_id, title_en, title_ar, version, rules, starts_at, ends_at,
                                status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'DRAFT',$12) RETURNING *`,
        [
          id,
          args.lineage?.lineageId ?? id,
          args.lineage?.supersedesId ?? null,
          args.input.programId,
          args.businessId,
          args.input.title.en,
          args.input.title.ar ?? null,
          version,
          JSON.stringify(rules),
          args.input.startsAt,
          args.input.endsAt,
          args.createdBy,
        ],
      );
    } catch (err) {
      if (pgCode(err) === '23505') throw Errors.conflict('CHALLENGE_DRAFT_EXISTS', 'A draft version of this challenge already exists');
      throw err;
    }
  }

  private async dtoWithRewards(row: Row): Promise<ChallengeDto> {
    const rewards = await this.rewards.fundedRewardsFor([row.id]);
    return toChallengeDto(row, rewards.get(row.id));
  }

  private async withRewards(rows: Row[], limit: number) {
    const ids = rows.slice(0, limit).map((r) => r.id);
    const rewards = await this.rewards.fundedRewardsFor(ids);
    return pageOf(rows, limit, (r) => toChallengeDto(r, rewards.get(r.id)));
  }
}
