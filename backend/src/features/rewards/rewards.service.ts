import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { DomainError, Errors } from '../../core/http/errors';
import { JobRegistry } from '../../core/jobs/job-registry';
import { OutboxService } from '../../core/messaging/outbox.service';
import { Actor, requireUserId } from '../../core/security/actor';
import { CryptoService } from '../../core/security/crypto.service';
import { AccessService, BusinessAccess } from '../memberships/access.service';
import { clampLimit, decodeTimeCursor, iso, LoyaltyPage, pageOf, pgCode } from './paging';
import {
  assertKindTerms,
  GrantTermsSnapshot,
  RedemptionDto,
  RedemptionInput,
  RewardDefinitionDto,
  RewardGrantDto,
  RewardInput,
  toDefinitionDto,
  toGrantDto,
  toRedemptionDto,
} from './reward-model';

export const REWARDS_EXPIRY_JOB = 'rewards.expire-due';
/** Redemption proof validity (24-DECISIONS §4 "QR validity: five minutes"); never beyond the grant's own expiry. */
export const RESERVATION_TTL_SECONDS = 300;
const TOKEN_PURPOSE = 'reward-redemption';

export interface ChallengeCompletionInput {
  challengeId: string;
  userId: string;
  /** Stamps that satisfied the challenge; recorded as grant evidence for later re-evaluation. */
  evidenceStampIds: string[];
  completedAt: Date;
}

export type GrantIssueOutcome =
  | { rewardDefinitionId: string; outcome: 'GRANTED' | 'ALREADY_GRANTED'; rewardGrantId: string }
  | { rewardDefinitionId: string; outcome: 'CAPACITY_EXHAUSTED' | 'NOT_AVAILABLE' };

export type GrantRevocationOutcome = { rewardGrantId: string; outcome: 'REVOKED' | 'FLAGGED_SPENT' | 'UNCHANGED' };

/** Linked funded reward as disclosed on challenge terms (no funding reference: that stays private). */
export interface FundedRewardSummary {
  rewardDefinitionId: string;
  businessId: string;
  title: string;
  kind: string;
  quantityCap: number;
  issuedCount: number;
  validUntil: string;
  status: 'ACTIVE' | 'PAUSED';
}

/**
 * Funded rewards and atomic redemption (BE-018, 07-PASSPORT §6-§8, BR-032/BR-033/BR-039). Owns reward_definitions,
 * reward_grants, reward_grant_evidence, reward_redemptions and reward_grant_exceptions.
 *
 * Invariants:
 * - Issuance happens only through `issueForChallengeCompletion` (no endpoint mints a grant). Capacity is taken with
 *   one conditional `UPDATE ... issued_count < quantity_cap` (row lock + re-check), so concurrent completions never
 *   exceed the cap; `reward_grants.source_key` (challenge+user+definition) makes a grant exist at most once.
 * - Grants are benefits, never stored money: there is no balance, transfer or cash-out path.
 * - Redemption: the owner reserves (single live reservation per grant: row lock + unique partial index), staff with
 *   `rewards.redeem` of the redeeming business confirms with the short-lived single-use proof, which consumes the
 *   grant once. Free PRODUCT/EXPERIENCE benefits use this flow directly: no payment, order or purchase stamp.
 *   Lock order everywhere: grant row, then redemption row.
 * - Lost qualification revokes AVAILABLE/RESERVED grants; an already REDEEMED grant is never clawed back — it becomes
 *   an OPEN `reward_grant_exceptions` record plus an audit event (T-048).
 *
 * MODULE BOUNDARY NOTE (guide §3 rule 2): `assertLinkableChallenge` reads `challenges`/`passport_programs` READ-ONLY to
 * validate the challenge a merchant links a reward to (the challenges feature depends on this module, so it cannot
 * be injected here without a cycle). `reserve` reads `checkouts` READ-ONLY to validate an optional checkout link.
 */
@Injectable()
export class RewardsService implements OnModuleInit {
  private readonly logger = new Logger('Rewards');

  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
    private readonly jobs: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: REWARDS_EXPIRY_JOB, intervalMs: 30_000, run: async () => void (await this.expireDue()) });
  }

  // ------------------------------------------------------------------ merchant definitions

  async createDefinition(actor: Actor, businessId: string, input: RewardInput): Promise<RewardDefinitionDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'rewards.manage');
    return this.db.transaction(async () => {
      await this.validateDefinitionInput(access, input);
      const row = await this.db.one(
        `INSERT INTO reward_definitions(business_id, challenge_id, title_en, title_ar, kind, terms, quantity_cap, funding_reference,
                                        valid_until, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'DRAFT') RETURNING *`,
        [
          businessId,
          input.challengeId ?? null,
          input.title.en,
          input.title.ar ?? null,
          input.kind,
          JSON.stringify(normalizedInputTerms(input, businessId)),
          input.quantityCap,
          input.fundingReference,
          input.validUntil,
        ],
      );
      return toDefinitionDto(row);
    });
  }

  /** updateMerchantRewardDraft: only DRAFT definitions change; active terms are immutable (new definition instead). */
  async updateDraft(actor: Actor, businessId: string, rewardDefinitionId: string, input: RewardInput): Promise<RewardDefinitionDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'rewards.manage');
    return this.db.transaction(async () => {
      const current = await this.lockDefinition(businessId, rewardDefinitionId);
      if (current.status !== 'DRAFT') {
        throw Errors.conflict('REWARD_NOT_DRAFT', 'Only draft rewards can be edited; issued grants keep their terms. Create a new reward instead');
      }
      await this.validateDefinitionInput(access, input);
      const row = await this.db.one(
        `UPDATE reward_definitions SET challenge_id = $3, title_en = $4, title_ar = $5, kind = $6, terms = $7, quantity_cap = $8,
                funding_reference = $9, valid_until = $10, updated_at = now()
          WHERE id = $1 AND business_id = $2 RETURNING *`,
        [
          rewardDefinitionId,
          businessId,
          input.challengeId ?? null,
          input.title.en,
          input.title.ar ?? null,
          input.kind,
          JSON.stringify(normalizedInputTerms(input, businessId)),
          input.quantityCap,
          input.fundingReference,
          input.validUntil,
        ],
      );
      return toDefinitionDto(row);
    });
  }

  /** activateMerchantReward: requires a verified business, a funding reference, remaining capacity and a future expiry. */
  async activate(actor: Actor, businessId: string, rewardDefinitionId: string): Promise<RewardDefinitionDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'rewards.manage');
    this.access.requireOperational(access);
    return this.db.transaction(async () => {
      const d = await this.lockDefinition(businessId, rewardDefinitionId);
      if (d.status === 'ACTIVE') return toDefinitionDto(d);
      if (d.status === 'ENDED') throw Errors.conflict('REWARD_ENDED', 'This reward has ended and cannot be activated again');
      // B9: a reward is only ever granted by completing a challenge, so an unlinked reward could never be earned.
      if (!d.challenge_id) {
        throw Errors.unprocessable('REWARD_NEEDS_CHALLENGE', 'Link this reward to a challenge before activating it; rewards are earned by completing a challenge', [
          { field: 'challengeId' },
        ]);
      }
      if (!String(d.funding_reference ?? '').trim()) {
        throw Errors.unprocessable('UNFUNDED_REWARD', 'Activation requires a funding reference or commitment for the reward capacity');
      }
      if (new Date(d.valid_until).getTime() <= Date.now()) {
        throw Errors.unprocessable('INELIGIBLE', 'The reward validity has already passed; create a new reward');
      }
      if (d.issued_count >= d.quantity_cap) {
        throw Errors.unprocessable('REWARD_CAPACITY_EXHAUSTED', 'The reward capacity is already fully issued');
      }
      if (d.challenge_id) await this.assertLinkableChallenge(access, d.challenge_id);
      const row = await this.db.one(
        `UPDATE reward_definitions SET status = 'ACTIVE', updated_at = now() WHERE id = $1 RETURNING *`,
        [rewardDefinitionId],
      );
      await this.audit.record({
        action: 'reward.activated',
        resourceType: 'reward_definition',
        resourceId: rewardDefinitionId,
        businessId,
        regionId: access.regionId,
        detail: {
          previousStatus: d.status,
          quantityCap: d.quantity_cap,
          issuedCount: d.issued_count,
          fundingReference: d.funding_reference,
          validUntil: iso(d.valid_until),
          challengeId: d.challenge_id,
        },
      });
      return toDefinitionDto(row);
    });
  }

  /** pauseMerchantReward: stops new grants; existing grants stay redeemable under their snapshot. */
  async pause(actor: Actor, businessId: string, rewardDefinitionId: string): Promise<RewardDefinitionDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'rewards.manage');
    return this.db.transaction(async () => {
      const d = await this.lockDefinition(businessId, rewardDefinitionId);
      if (d.status === 'PAUSED') return toDefinitionDto(d);
      if (d.status === 'DRAFT') throw Errors.conflict('REWARD_NOT_ACTIVE', 'Only an active reward can be paused');
      if (d.status === 'ENDED') throw Errors.conflict('REWARD_ENDED', 'This reward has already ended');
      const row = await this.db.one(`UPDATE reward_definitions SET status = 'PAUSED', updated_at = now() WHERE id = $1 RETURNING *`, [
        rewardDefinitionId,
      ]);
      await this.audit.record({
        action: 'reward.paused',
        resourceType: 'reward_definition',
        resourceId: rewardDefinitionId,
        businessId,
        regionId: access.regionId,
        detail: { issuedCount: d.issued_count, quantityCap: d.quantity_cap },
      });
      return toDefinitionDto(row);
    });
  }

  /** listManagedRewards: the business's own definitions in every state (management DTO incl. funding reference). */
  async listManaged(actor: Actor, businessId: string, page: LoyaltyPage = {}) {
    await this.access.requireBusiness(actor, businessId, 'rewards.read');
    const limit = clampLimit(page.limit);
    const c = decodeTimeCursor(page.cursor);
    const rows = await this.db.query(
      `SELECT d.*, d.created_at::text AS sort_key FROM reward_definitions d
        WHERE d.business_id = $1 AND ($2::timestamptz IS NULL OR (d.created_at, d.id) < ($2::timestamptz, $3::uuid))
        ORDER BY d.created_at DESC, d.id DESC LIMIT $4`,
      [businessId, c?.k ?? null, c?.id ?? null, limit + 1],
    );
    return pageOf(rows, limit, toDefinitionDto);
  }

  // ------------------------------------------------------------------ customer grants and redemption

  /** listMyRewards: the caller's grants, newest first, including redeemed/expired/revoked history. */
  async listMine(userId: string, page: LoyaltyPage = {}): Promise<{ items: RewardGrantDto[]; nextCursor: string | null }> {
    const limit = clampLimit(page.limit);
    const c = decodeTimeCursor(page.cursor);
    const rows = await this.db.query(
      `SELECT g.*, d.status AS definition_status, d.title_en, d.title_ar, d.kind, d.terms, d.quantity_cap, d.valid_until,
              g.created_at::text AS sort_key
         FROM reward_grants g JOIN reward_definitions d ON d.id = g.reward_definition_id
        WHERE g.user_id = $1 AND ($2::timestamptz IS NULL OR (g.created_at, g.id) < ($2::timestamptz, $3::uuid))
        ORDER BY g.created_at DESC, g.id DESC LIMIT $4`,
      [userId, c?.k ?? null, c?.id ?? null, limit + 1],
    );
    const now = new Date();
    return pageOf(rows, limit, (r) => toGrantDto(r, now));
  }

  /**
   * reserveReward: the owner reserves one AVAILABLE grant for one redeeming merchant named in its frozen terms. Returns
   * a short-lived single-use proof (stored only as a keyed hash). One live reservation per grant; a lapsed one is
   * expired first, and a reservation never outlives the grant's own expiry (no indefinite preservation).
   */
  async reserve(actor: Actor, rewardGrantId: string, input: RedemptionInput): Promise<RedemptionDto> {
    const userId = requireUserId(actor);
    return this.db.transaction(async () => {
      const grant = await this.db.maybeOne(`SELECT * FROM reward_grants WHERE id = $1 AND user_id = $2 FOR UPDATE`, [rewardGrantId, userId]);
      if (!grant) throw Errors.notFound('Reward not found');
      const now = Date.now();
      let status: string = grant.status;
      if (status === 'RESERVED') {
        const open = await this.db.maybeOne(
          `SELECT * FROM reward_redemptions WHERE reward_grant_id = $1 AND status = 'RESERVED' FOR UPDATE`,
          [grant.id],
        );
        if (open && new Date(open.expires_at).getTime() > now) {
          throw Errors.conflict('REWARD_ALREADY_RESERVED', 'This reward already has an active reservation; use or cancel it first', [
            { redemptionId: open.id },
          ]);
        }
        if (open) await this.db.exec(`UPDATE reward_redemptions SET status = 'EXPIRED', updated_at = now() WHERE id = $1`, [open.id]);
        status = 'AVAILABLE';
      }
      if (status === 'REDEEMED') throw Errors.conflict('REWARD_ALREADY_USED', 'This reward has already been redeemed');
      if (status === 'REVOKED') throw Errors.conflict('REWARD_REVOKED', 'This reward was withdrawn under its terms');
      if (status === 'EXPIRED' || new Date(grant.expires_at).getTime() <= now) {
        throw Errors.gone('REWARD_EXPIRED', 'This reward has expired');
      }
      const snapshot = grant.terms_snapshot as GrantTermsSnapshot;
      const redeeming = snapshot?.terms?.redeemingBusinessIds ?? [];
      if (!redeeming.includes(input.businessId)) {
        throw Errors.unprocessable('INELIGIBLE', 'This reward cannot be redeemed at the selected business');
      }
      const business = await this.db.maybeOne(`SELECT status FROM businesses WHERE id = $1`, [input.businessId]);
      if (!business || business.status !== 'VERIFIED') {
        throw Errors.unprocessable('BUSINESS_NOT_OPERATIONAL', 'The selected business cannot honor rewards right now');
      }
      if (input.checkoutId) {
        const checkout = await this.db.maybeOne(
          `SELECT id FROM checkouts WHERE id = $1 AND business_id = $2 AND (payer_user_id IS NULL OR payer_user_id = $3)`,
          [input.checkoutId, input.businessId, userId],
        );
        if (!checkout) throw Errors.unprocessable('INELIGIBLE', 'The checkout is not eligible for this reward');
      }
      const token = this.crypto.randomToken(32);
      let row: Row;
      try {
        row = await this.db.one(
          `INSERT INTO reward_redemptions(reward_grant_id, business_id, checkout_id, token_hash, status, expires_at)
           VALUES ($1,$2,$3,$4,'RESERVED', LEAST(now() + make_interval(secs => $5), $6::timestamptz)) RETURNING *`,
          [grant.id, input.businessId, input.checkoutId ?? null, this.crypto.hashToken(token, TOKEN_PURPOSE), RESERVATION_TTL_SECONDS, grant.expires_at],
        );
      } catch (err) {
        if (pgCode(err) === '23505') throw Errors.conflict('REWARD_ALREADY_RESERVED', 'This reward already has an active reservation');
        throw err;
      }
      await this.db.exec(
        `UPDATE reward_grants SET status = 'RESERVED', version = version + 1, updated_at = now() WHERE id = $1`,
        [grant.id],
      );
      return toRedemptionDto(row, token, grant);
    });
  }

  /** cancelRedemption: the owner releases an unconfirmed reservation; the grant returns to AVAILABLE only while valid. */
  async cancel(actor: Actor, redemptionId: string): Promise<RedemptionDto> {
    const userId = requireUserId(actor);
    return this.db.transaction(async () => {
      const ref = await this.db.maybeOne(
        `SELECT r.reward_grant_id FROM reward_redemptions r JOIN reward_grants g ON g.id = r.reward_grant_id
          WHERE r.id = $1 AND g.user_id = $2`,
        [redemptionId, userId],
      );
      if (!ref) throw Errors.notFound('Redemption not found');
      const grant = await this.db.one(`SELECT * FROM reward_grants WHERE id = $1 FOR UPDATE`, [ref.reward_grant_id]);
      const r = await this.db.one(`SELECT * FROM reward_redemptions WHERE id = $1 FOR UPDATE`, [redemptionId]);
      if (r.status === 'CONFIRMED') throw Errors.conflict('REWARD_ALREADY_USED', 'This redemption was already confirmed by the merchant');
      if (r.status !== 'RESERVED') return toRedemptionDto(r, undefined, grant);
      const lapsed = new Date(r.expires_at).getTime() <= Date.now();
      const updated = await this.db.one(
        `UPDATE reward_redemptions SET status = $2, updated_at = now() WHERE id = $1 RETURNING *`,
        [r.id, lapsed ? 'EXPIRED' : 'RELEASED'],
      );
      await this.restoreGrantAfterReservation(grant);
      return toRedemptionDto(updated, undefined, grant);
    });
  }

  /**
   * confirmRedemption: staff with `rewards.redeem` of the redeeming business consume a live reservation using its
   * proof. Exactly one confirmation can win (grant+redemption row locks, unique partial index); a replayed or
   * second confirmation gets 409 REWARD_ALREADY_USED. Free benefits are recorded without payment, order or stamp.
   */
  async confirm(actor: Actor, businessId: string, redemptionId: string, redemptionToken: string): Promise<RedemptionDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'rewards.redeem');
    await this.requireBranchCoverage(access);
    return this.db.transaction(async () => {
      const ref = await this.db.maybeOne(`SELECT reward_grant_id FROM reward_redemptions WHERE id = $1 AND business_id = $2`, [
        redemptionId,
        businessId,
      ]);
      if (!ref) throw Errors.notFound('Redemption not found');
      const grant = await this.db.one(`SELECT * FROM reward_grants WHERE id = $1 FOR UPDATE`, [ref.reward_grant_id]);
      const r = await this.db.one(`SELECT * FROM reward_redemptions WHERE id = $1 FOR UPDATE`, [redemptionId]);
      if (!this.crypto.safeEqual(this.crypto.hashToken(redemptionToken, TOKEN_PURPOSE), r.token_hash)) {
        throw Errors.unprocessable('INVALID_REDEMPTION_TOKEN', 'The redemption proof does not match this reservation');
      }
      if (grant.user_id === access.userId) {
        throw Errors.forbidden('Staff cannot confirm the redemption of their own reward', 'SELF_VERIFICATION_DENIED');
      }
      const now = Date.now();
      if (r.status === 'CONFIRMED' || grant.status === 'REDEEMED') {
        throw Errors.conflict('REWARD_ALREADY_USED', 'This reward has already been redeemed');
      }
      if (grant.status === 'REVOKED') throw Errors.conflict('REWARD_REVOKED', 'This reward was withdrawn under its terms');
      if (r.status !== 'RESERVED' || new Date(r.expires_at).getTime() <= now) {
        throw Errors.gone('REDEMPTION_EXPIRED', 'This redemption proof has expired or was released; ask the customer to reserve again');
      }
      if (grant.status !== 'RESERVED' || new Date(grant.expires_at).getTime() <= now) {
        throw Errors.gone('REWARD_EXPIRED', 'This reward has expired');
      }
      const confirmed = await this.db.one(
        `UPDATE reward_redemptions SET status = 'CONFIRMED', confirmed_by = $2, confirmed_at = now(), updated_at = now()
          WHERE id = $1 RETURNING *`,
        [r.id, access.userId],
      );
      const redeemed = await this.db.one(
        `UPDATE reward_grants SET status = 'REDEEMED', version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`,
        [grant.id],
      );
      await this.publishGrantEvent('reward.redeemed', redeemed, businessId);
      await this.audit.record({
        action: 'reward.redemption.confirmed',
        resourceType: 'reward_redemption',
        resourceId: r.id,
        businessId,
        regionId: access.regionId,
        detail: {
          rewardGrantId: grant.id,
          rewardDefinitionId: grant.reward_definition_id,
          kind: (grant.terms_snapshot as GrantTermsSnapshot)?.kind ?? null,
          checkoutId: r.checkout_id,
        },
      });
      return toRedemptionDto(confirmed, undefined, grant);
    });
  }

  /**
   * getMyRedemption (B8): the reward owner's own redemption with the reward summary. A RESERVED proof past its expiry
   * reads EXPIRED before the expiry job records it (reads never write). The proof itself is never returned again.
   */
  async getMine(actor: Actor, redemptionId: string): Promise<RedemptionDto> {
    const userId = requireUserId(actor);
    const r = await this.db.maybeOne(
      `SELECT r.*, g.terms_snapshot, d.title_en, d.title_ar, d.kind
         FROM reward_redemptions r JOIN reward_grants g ON g.id = r.reward_grant_id JOIN reward_definitions d ON d.id = g.reward_definition_id
        WHERE r.id = $1 AND g.user_id = $2`,
      [redemptionId, userId],
    );
    if (!r) throw Errors.notFound('Redemption not found');
    return displayRedemption(toRedemptionDto(r, undefined, r), r);
  }

  /**
   * getBusinessRedemption (B8; rewards.redeem of the redeeming business): lets the counter show what a scanned reward
   * code is for before confirming it. Ids, status, expiry and the reward summary only: never the customer or the proof.
   */
  async getForBusiness(actor: Actor, businessId: string, redemptionId: string): Promise<RedemptionDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'rewards.redeem');
    const r = await this.db.maybeOne(
      `SELECT r.*, g.terms_snapshot, d.title_en, d.title_ar, d.kind
         FROM reward_redemptions r JOIN reward_grants g ON g.id = r.reward_grant_id JOIN reward_definitions d ON d.id = g.reward_definition_id
        WHERE r.id = $1 AND r.business_id = $2`,
      [redemptionId, access.businessId],
    );
    if (!r) throw Errors.notFound('Redemption not found');
    return displayRedemption(toRedemptionDto(r, undefined, r), r);
  }

  // ------------------------------------------------------------------ issuance and revocation (challenges feature)

  /**
   * Issues each ACTIVE funded reward linked to a completed challenge version, at most once per user (source key),
   * only within capacity and validity, and only for a verified issuer (suspended merchants issue nothing new).
   * Joins the caller's transaction (challenge evaluation), so progress and grants commit together.
   */
  async issueForChallengeCompletion(input: ChallengeCompletionInput): Promise<GrantIssueOutcome[]> {
    return this.db.transaction(async () => {
      const definitions = await this.db.query(
        `SELECT d.* FROM reward_definitions d JOIN businesses b ON b.id = d.business_id
          WHERE d.challenge_id = $1 AND d.status = 'ACTIVE' AND b.status = 'VERIFIED'
          ORDER BY d.created_at, d.id`,
        [input.challengeId],
      );
      const outcomes: GrantIssueOutcome[] = [];
      for (const d of definitions) {
        const sourceKey = `challenge:${input.challengeId}:user:${input.userId}:reward:${d.id}`;
        const existing = await this.db.maybeOne(`SELECT id FROM reward_grants WHERE source_key = $1`, [sourceKey]);
        if (existing) {
          outcomes.push({ rewardDefinitionId: d.id, outcome: 'ALREADY_GRANTED', rewardGrantId: existing.id });
          continue;
        }
        const capacity = await this.db.maybeOne(
          `UPDATE reward_definitions SET issued_count = issued_count + 1, updated_at = now()
            WHERE id = $1 AND status = 'ACTIVE' AND issued_count < quantity_cap AND valid_until > now()
            RETURNING *`,
          [d.id],
        );
        if (!capacity) {
          outcomes.push({
            rewardDefinitionId: d.id,
            outcome: new Date(d.valid_until).getTime() <= Date.now() ? 'NOT_AVAILABLE' : 'CAPACITY_EXHAUSTED',
          });
          continue;
        }
        const evidence = [...new Set(input.evidenceStampIds)].sort();
        const snapshot: GrantTermsSnapshot = {
          rewardDefinitionId: capacity.id,
          businessId: capacity.business_id,
          challengeId: input.challengeId,
          title: capacity.title_ar ? { en: capacity.title_en, ar: capacity.title_ar } : { en: capacity.title_en },
          kind: capacity.kind,
          terms: capacity.terms,
          quantityCap: capacity.quantity_cap,
          validUntil: iso(capacity.valid_until),
          issuedAt: input.completedAt.toISOString(),
          evidenceStampIds: evidence,
        };
        const grant = await this.db.one(
          `INSERT INTO reward_grants(reward_definition_id, user_id, source_key, status, terms_snapshot, expires_at, challenge_id)
           VALUES ($1,$2,$3,'AVAILABLE',$4,$5,$6) RETURNING *`,
          [capacity.id, input.userId, sourceKey, JSON.stringify(snapshot), capacity.valid_until, input.challengeId],
        );
        for (const stampId of evidence) {
          await this.db.exec(
            `INSERT INTO reward_grant_evidence(reward_grant_id, stamp_id) VALUES ($1,$2) ON CONFLICT (reward_grant_id, stamp_id) DO NOTHING`,
            [grant.id, stampId],
          );
        }
        await this.publishGrantEvent('reward.granted', grant, capacity.business_id);
        outcomes.push({ rewardDefinitionId: d.id, outcome: 'GRANTED', rewardGrantId: grant.id });
      }
      return outcomes;
    });
  }

  /**
   * The user no longer meets the challenge version (stamp reversal or refund): revoke unspent dependent grants
   * (AVAILABLE, or RESERVED with the reservation released). A REDEEMED grant is never reversed or charged back; it
   * is flagged once as an OPEN exception for review with an audit event (BR-039, T-048).
   */
  async revokeForChallenge(input: { challengeId: string; userId: string; reason: string }): Promise<GrantRevocationOutcome[]> {
    return this.db.transaction(async () => {
      const ids = await this.db.query<{ id: string }>(
        `SELECT id FROM reward_grants WHERE challenge_id = $1 AND user_id = $2 ORDER BY id`,
        [input.challengeId, input.userId],
      );
      const outcomes: GrantRevocationOutcome[] = [];
      for (const { id } of ids) {
        const grant = await this.db.one(`SELECT g.*, d.business_id FROM reward_grants g JOIN reward_definitions d ON d.id = g.reward_definition_id
                                          WHERE g.id = $1 FOR UPDATE OF g`, [id]);
        if (grant.status === 'AVAILABLE' || grant.status === 'RESERVED') {
          if (grant.status === 'RESERVED') {
            await this.db.exec(
              `UPDATE reward_redemptions SET status = 'RELEASED', updated_at = now() WHERE reward_grant_id = $1 AND status = 'RESERVED'`,
              [id],
            );
          }
          const revoked = await this.db.one(
            `UPDATE reward_grants SET status = 'REVOKED', status_reason = $2, version = version + 1, updated_at = now()
              WHERE id = $1 RETURNING *`,
            [id, input.reason.slice(0, 1000)],
          );
          await this.publishGrantEvent('reward.revoked', revoked, grant.business_id);
          outcomes.push({ rewardGrantId: id, outcome: 'REVOKED' });
          continue;
        }
        if (grant.status === 'REDEEMED') {
          const flagged = await this.db.maybeOne(
            `INSERT INTO reward_grant_exceptions(reward_grant_id, business_id, kind, detail)
             VALUES ($1,$2,'SPENT_GRANT_DISQUALIFIED',$3) ON CONFLICT (reward_grant_id, kind) DO NOTHING RETURNING id`,
            [id, grant.business_id, JSON.stringify({ challengeId: input.challengeId, reason: input.reason.slice(0, 1000) })],
          );
          if (flagged) {
            await this.audit.record({
              action: 'reward.exception.spent_grant_disqualified',
              resourceType: 'reward_grant',
              resourceId: id,
              actorUserId: null,
              businessId: grant.business_id,
              reason: input.reason.slice(0, 1000),
              detail: { challengeId: input.challengeId, exceptionId: flagged.id, policy: 'NO_CLAWBACK_REVIEW_CASE' },
            });
            this.logger.warn(`redeemed reward grant ${id} lost qualification; exception ${flagged.id} opened (no clawback)`);
          }
          outcomes.push({ rewardGrantId: id, outcome: 'FLAGGED_SPENT' });
          continue;
        }
        outcomes.push({ rewardGrantId: id, outcome: 'UNCHANGED' });
      }
      return outcomes;
    });
  }

  /** Funded (ACTIVE or PAUSED) rewards linked to the given challenge versions, for disclosure and publish checks. */
  async fundedRewardsFor(challengeIds: string[]): Promise<Map<string, FundedRewardSummary[]>> {
    const out = new Map<string, FundedRewardSummary[]>();
    if (!challengeIds.length) return out;
    const rows = await this.db.query(
      `SELECT id, challenge_id, business_id, title_en, kind, quantity_cap, issued_count, valid_until, status
         FROM reward_definitions WHERE challenge_id = ANY($1::uuid[]) AND status IN ('ACTIVE','PAUSED')
        ORDER BY created_at, id`,
      [[...new Set(challengeIds)]],
    );
    for (const r of rows) {
      const list = out.get(r.challenge_id) ?? [];
      list.push({
        rewardDefinitionId: r.id,
        businessId: r.business_id,
        title: r.title_en,
        kind: r.kind,
        quantityCap: r.quantity_cap,
        issuedCount: r.issued_count,
        validUntil: iso(r.valid_until),
        status: r.status,
      });
      out.set(r.challenge_id, list);
    }
    return out;
  }

  // ------------------------------------------------------------------ expiry

  /**
   * Expires lapsed reservations (grant back to AVAILABLE only while still valid), lapsed AVAILABLE grants and
   * definitions past their validity. Safe to run concurrently with requests (row locks, re-checked conditions).
   */
  async expireDue(limit = 200): Promise<{ reservations: number; grants: number; definitions: number }> {
    let reservations = 0;
    const due = await this.db.query<{ id: string; reward_grant_id: string }>(
      `SELECT id, reward_grant_id FROM reward_redemptions WHERE status = 'RESERVED' AND expires_at <= now() ORDER BY expires_at, id LIMIT $1`,
      [limit],
    );
    for (const d of due) {
      reservations += await this.db.transaction(async () => {
        const grant = await this.db.one(`SELECT * FROM reward_grants WHERE id = $1 FOR UPDATE`, [d.reward_grant_id]);
        const r = await this.db.maybeOne(
          `UPDATE reward_redemptions SET status = 'EXPIRED', updated_at = now()
            WHERE id = $1 AND status = 'RESERVED' AND expires_at <= now() RETURNING id`,
          [d.id],
        );
        if (!r) return 0;
        await this.restoreGrantAfterReservation(grant);
        return 1;
      });
    }
    const grants = await this.db.transaction(() =>
      this.db.query(
        `UPDATE reward_grants SET status = 'EXPIRED', status_reason = 'Reward validity ended before use', version = version + 1,
                updated_at = now()
          WHERE id IN (SELECT id FROM reward_grants WHERE status = 'AVAILABLE' AND expires_at <= now()
                        ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED)
          RETURNING id`,
        [limit],
      ),
    );
    const definitions = await this.db.transaction(() =>
      this.db.query(
        `UPDATE reward_definitions SET status = 'ENDED', updated_at = now()
          WHERE status IN ('ACTIVE','PAUSED') AND valid_until <= now() RETURNING id`,
      ),
    );
    return { reservations, grants: grants.length, definitions: definitions.length };
  }

  // ------------------------------------------------------------------ internals

  private async lockDefinition(businessId: string, rewardDefinitionId: string): Promise<Row> {
    const d = await this.db.maybeOne(`SELECT * FROM reward_definitions WHERE id = $1 AND business_id = $2 FOR UPDATE`, [
      rewardDefinitionId,
      businessId,
    ]);
    if (!d) throw Errors.notFound('Reward not found');
    return d;
  }

  /** After a reservation ends without confirmation: RESERVED grant → AVAILABLE if still valid, else EXPIRED. */
  private async restoreGrantAfterReservation(grant: Row): Promise<void> {
    if (grant.status !== 'RESERVED') return;
    await this.db.exec(
      `UPDATE reward_grants
          SET status = CASE WHEN expires_at > now() THEN 'AVAILABLE' ELSE 'EXPIRED' END,
              status_reason = CASE WHEN expires_at > now() THEN status_reason ELSE 'Reward validity ended before use' END,
              version = version + 1, updated_at = now()
        WHERE id = $1 AND status = 'RESERVED'`,
      [grant.id],
    );
  }

  /** Staff confirming at the counter must hold a membership covering at least one active branch of the business. */
  private async requireBranchCoverage(access: BusinessAccess): Promise<void> {
    if (access.allBranches) return;
    const covered = await this.db.maybeOne(
      `SELECT 1 AS ok FROM branches WHERE business_id = $1 AND status = 'ACTIVE' AND id = ANY($2::uuid[]) LIMIT 1`,
      [access.businessId, access.branchIds],
    );
    if (!covered) throw Errors.forbidden('Your membership does not cover an active branch of this business');
  }

  private async validateDefinitionInput(access: BusinessAccess, input: RewardInput): Promise<void> {
    if (new Date(input.validUntil).getTime() <= Date.now()) {
      throw Errors.unprocessable('INELIGIBLE', 'validUntil must be in the future', [{ field: 'validUntil' }]);
    }
    assertKindTerms(input.kind, input.terms);
    const redeeming = [...new Set(input.terms.redeemingBusinessIds)];
    if (redeeming.length !== 1 || redeeming[0] !== access.businessId) {
      throw Errors.unprocessable(
        'INELIGIBLE',
        'A merchant reward is redeemed only at the issuing business; cross-business benefits need an accepted community commitment',
        [{ field: 'terms.redeemingBusinessIds' }],
      );
    }
    const variants = [...new Set(input.terms.eligibleVariantIds ?? [])];
    if (variants.length) {
      const found = await this.db.query<{ id: string }>(
        `SELECT id FROM product_variants WHERE business_id = $1 AND id = ANY($2::uuid[])`,
        [access.businessId, variants],
      );
      if (found.length !== variants.length) {
        const known = new Set(found.map((f) => f.id));
        throw Errors.unprocessable(
          'INVALID_REWARD_TERMS',
          'Every eligible variant must belong to this business',
          variants.filter((v) => !known.has(v)).map((v) => ({ field: 'terms.eligibleVariantIds', variantId: v })),
        );
      }
    }
    if (input.challengeId) await this.assertLinkableChallenge(access, input.challengeId);
  }

  /**
   * A reward may fund the business's own challenge version, or a regional challenge of the business's region that
   * lists it as a participant (the merchant's own reward is its explicit consent to fund). Ended versions are not
   * linkable. READ-ONLY access to the challenges feature's rows (see class note).
   */
  private async assertLinkableChallenge(access: BusinessAccess, challengeId: string): Promise<void> {
    const c = await this.db.maybeOne(
      `SELECT c.id, c.business_id, c.status, c.ends_at, c.rules, p.region_id
         FROM challenges c JOIN passport_programs p ON p.id = c.program_id WHERE c.id = $1`,
      [challengeId],
    );
    const fail = (message: string) => new DomainError(422, 'INELIGIBLE', message, [{ field: 'challengeId' }]);
    if (!c) throw fail('The linked challenge does not exist');
    if (c.business_id && c.business_id !== access.businessId) throw fail('A reward can only fund this business’s own challenges');
    if (!c.business_id) {
      if (c.region_id !== access.regionId) throw fail('The regional challenge belongs to another region');
      const eligible = (c.rules as { eligibleBusinessIds?: string[] } | null)?.eligibleBusinessIds;
      if (eligible?.length && !eligible.includes(access.businessId)) {
        throw fail('This business is not a participant of the regional challenge');
      }
    }
    if (c.status === 'ENDED' || new Date(c.ends_at).getTime() <= Date.now()) throw fail('The linked challenge has ended');
  }

  private async publishGrantEvent(type: 'reward.granted' | 'reward.redeemed' | 'reward.revoked', grant: Row, businessId: string) {
    await this.outbox.publish({
      type,
      aggregateType: 'reward_grant',
      aggregateId: grant.id,
      aggregateVersion: grant.version,
      payload: { rewardGrantId: grant.id, rewardDefinitionId: grant.reward_definition_id, userId: grant.user_id, businessId },
    });
  }
}

/** A RESERVED proof past its expiry is shown as EXPIRED (the expiry job records it later). */
function displayRedemption(dto: RedemptionDto, r: Row): RedemptionDto {
  if (r.status === 'RESERVED' && new Date(r.expires_at).getTime() <= Date.now()) dto.status = 'EXPIRED';
  return dto;
}

/** Stored terms: the redeeming business list is canonicalised to the issuing business. */
function normalizedInputTerms(input: RewardInput, businessId: string) {
  const t = input.terms;
  return {
    ...(t.eligibleVariantIds ? { eligibleVariantIds: [...new Set(t.eligibleVariantIds)] } : {}),
    ...(t.discountMinor !== undefined ? { discountMinor: t.discountMinor } : {}),
    ...(t.discountPercentBps !== undefined ? { discountPercentBps: t.discountPercentBps } : {}),
    ...(t.minimumSpendMinor !== undefined ? { minimumSpendMinor: t.minimumSpendMinor } : {}),
    redeemingBusinessIds: [businessId],
    redemptionInstructions: t.redemptionInstructions,
  };
}
