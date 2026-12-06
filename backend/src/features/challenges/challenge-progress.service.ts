import { Injectable, Logger } from '@nestjs/common';
import { Db, Row } from '../../core/database/db';
import { ChallengeProgressEntry, ChallengeProgressReader } from '../passport/challenge-progress.port';
import { ruleFromSnapshot } from '../passport/program-policy';
import { loadOrderFacts, netEligibleMerchandiseMinor } from '../passport/purchase-qualification';
import { GrantIssueOutcome, GrantRevocationOutcome, RewardsService } from '../rewards/rewards.service';
import { ChallengeEvaluation, ChallengeRules, evaluateChallenge, normalizeRules, StampFact } from './challenge-rules';

export type ChallengeEvaluationOutcome = {
  challengeId: string;
  version: number;
  count: number;
  target: number;
  outcome: 'NOT_PARTICIPATING' | 'PROGRESS' | 'COMPLETED' | 'STILL_COMPLETED' | 'NO_LONGER_COMPLETED';
  grants?: GrantIssueOutcome[];
  revocations?: GrantRevocationOutcome[];
};

interface Target {
  challenge: Row;
  rules: ChallengeRules;
  progress: Row | null;
}

/**
 * Challenge progress and completion (BE-017). Owns challenge_progress and challenge_evidence (both rebuildable
 * from passport facts).
 *
 * Version pinning ("freeze terms when participation begins", 07 §5): within a lineage, a user who already has a
 * progress row stays on that version; a user without one is evaluated against the newest non-draft version, and a
 * progress row is created only once qualifying evidence exists. Each evaluation recomputes from the user's current
 * ACTIVE stamps under a per-user advisory lock, so duplicate, redelivered or reordered stamp/refund events converge.
 * Completion transitions (false → true) issue the linked funded rewards once (RewardsService source keys); a
 * true → false transition revokes unspent dependent grants and flags spent ones. Completion needs the version to
 * have started; new grants need status PUBLISHED or ENDED (a late event for evidence inside the window still counts).
 *
 * MODULE BOUNDARY NOTE (guide §3 rule 2): passport `stamps` are read READ-ONLY here as the evidence facts, and the
 * passport feature's read-only order-fact helpers recompute a purchase's current eligible merchandise (after
 * confirmed refunds, with the program's frozen tax treatment) when a version sets a minimum spend.
 */
@Injectable()
export class ChallengeProgressService implements ChallengeProgressReader {
  private readonly logger = new Logger('ChallengeProgress');

  constructor(
    private readonly db: Db,
    private readonly rewards: RewardsService,
  ) {}

  /** ChallengeProgressReader for GET /me/passport: the user's progress rows in the program's challenges. */
  async progressFor(userId: string, programId: string): Promise<ChallengeProgressEntry[]> {
    const rows = await this.db.query(
      `SELECT cp.challenge_id, cp.qualifying_count, cp.completed_at, c.rules, c.version
         FROM challenge_progress cp JOIN challenges c ON c.id = cp.challenge_id
        WHERE cp.user_id = $1 AND c.program_id = $2
        ORDER BY cp.created_at, cp.challenge_id`,
      [userId, programId],
    );
    return rows.map((r) => {
      const rules = normalizeRules(r.rules, r.version);
      return {
        challengeId: r.challenge_id,
        count: Math.min(r.qualifying_count, rules.targetCount),
        target: rules.targetCount,
        completed: r.completed_at !== null,
      };
    });
  }

  /** Re-evaluates every challenge of `programId` for one user from current passport facts. Idempotent. */
  async evaluateUser(userId: string, programId: string): Promise<ChallengeEvaluationOutcome[]> {
    return this.db.transaction(async () => {
      await this.db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`challenges:user:${userId}`]);
      const challenges = await this.db.query(
        `SELECT * FROM challenges WHERE program_id = $1 AND status <> 'DRAFT' ORDER BY lineage_id, version`,
        [programId],
      );
      if (!challenges.length) return [];
      const progressRows = await this.db.query(
        `SELECT * FROM challenge_progress WHERE user_id = $1 AND challenge_id = ANY($2::uuid[]) ORDER BY challenge_id FOR UPDATE`,
        [userId, challenges.map((c) => c.id)],
      );
      const progressByChallenge = new Map(progressRows.map((p) => [p.challenge_id as string, p]));
      const targets = this.selectTargets(challenges, progressByChallenge);
      const stamps = await this.loadStampFacts(userId, programId, targets);
      const now = Date.now();
      const outcomes: ChallengeEvaluationOutcome[] = [];
      for (const t of targets) {
        outcomes.push(await this.applyEvaluation(userId, t, stamps, now));
      }
      return outcomes;
    });
  }

  /** After a confirmed refund: re-evaluate the owners of the order's stamps (net value may now miss a minimum). */
  async evaluateForOrder(orderId: string): Promise<ChallengeEvaluationOutcome[]> {
    const pairs = await this.db.query<{ user_id: string; program_id: string }>(
      `SELECT DISTINCT user_id, program_id FROM stamps WHERE order_id = $1 ORDER BY user_id, program_id`,
      [orderId],
    );
    const out: ChallengeEvaluationOutcome[] = [];
    for (const p of pairs) out.push(...(await this.evaluateUser(p.user_id, p.program_id)));
    return out;
  }

  /** One version per lineage: the pinned version when the user participates, otherwise the newest non-draft one. */
  private selectTargets(challenges: Row[], progressByChallenge: Map<string, Row>): Target[] {
    const lineages = new Map<string, Row[]>();
    for (const c of challenges) {
      const list = lineages.get(c.lineage_id) ?? [];
      list.push(c);
      lineages.set(c.lineage_id, list);
    }
    const targets: Target[] = [];
    for (const versions of lineages.values()) {
      const pinned = [...versions].reverse().find((v) => progressByChallenge.has(v.id));
      const challenge = pinned ?? versions[versions.length - 1];
      targets.push({ challenge, rules: normalizeRules(challenge.rules, challenge.version), progress: pinned ? progressByChallenge.get(pinned.id)! : null });
    }
    return targets;
  }

  private async loadStampFacts(userId: string, programId: string, targets: Target[]): Promise<StampFact[]> {
    const rows = await this.db.query(
      `SELECT id, business_id, kind, assurance, status, awarded_at, order_id, qualifying_net_minor, rule_snapshot
         FROM stamps WHERE user_id = $1 AND program_id = $2 AND status = 'ACTIVE' ORDER BY awarded_at, id`,
      [userId, programId],
    );
    const needsNet = targets.some(
      (t) => t.rules.eligibleStampKinds.includes('PURCHASE') && (t.rules.minimumNetMerchandiseMinor ?? 0) > 1,
    );
    const facts: StampFact[] = [];
    for (const r of rows) {
      let net: number | null = r.kind === 'PURCHASE' ? (r.qualifying_net_minor ?? 0) : null;
      if (needsNet && r.kind === 'PURCHASE' && r.order_id) {
        const order = await loadOrderFacts(this.db, r.order_id);
        if (order) net = netEligibleMerchandiseMinor(order, ruleFromSnapshot(r.rule_snapshot));
      }
      facts.push({
        id: r.id,
        businessId: r.business_id,
        kind: r.kind,
        assurance: r.assurance,
        status: r.status,
        awardedAt: new Date(r.awarded_at),
        netMerchandiseMinor: net,
      });
    }
    return facts;
  }

  private async applyEvaluation(userId: string, t: Target, stamps: StampFact[], now: number): Promise<ChallengeEvaluationOutcome> {
    const c = t.challenge;
    const window = { startsAt: new Date(c.starts_at), endsAt: new Date(c.ends_at) };
    const ev: ChallengeEvaluation = evaluateChallenge(t.rules, window, stamps);
    const base = { challengeId: c.id as string, version: c.version as number, count: ev.count, target: ev.target };
    if (!t.progress && ev.count === 0) return { ...base, outcome: 'NOT_PARTICIPATING' };

    const completedNow = ev.completed && ev.completedAt !== null && now >= window.startsAt.getTime();
    const wasCompleted = !!t.progress?.completed_at;
    const completedAt = completedNow ? (wasCompleted ? new Date(t.progress!.completed_at) : ev.completedAt) : null;

    if (!t.progress) {
      await this.db.exec(
        `INSERT INTO challenge_progress(challenge_id, user_id, qualifying_count, completed_at) VALUES ($1,$2,$3,$4)`,
        [c.id, userId, ev.count, completedAt],
      );
    } else if (t.progress.qualifying_count !== ev.count || wasCompleted !== completedNow) {
      await this.db.exec(
        `UPDATE challenge_progress SET qualifying_count = $2, completed_at = $3, version = version + 1, updated_at = now() WHERE id = $1`,
        [t.progress.id, ev.count, completedAt],
      );
    }
    await this.syncEvidence(c.id, userId, ev.qualifyingStampIds);

    if (completedNow && !wasCompleted) {
      const grants =
        c.status === 'PUBLISHED' || c.status === 'ENDED'
          ? await this.rewards.issueForChallengeCompletion({
              challengeId: c.id,
              userId,
              evidenceStampIds: ev.completingStampIds,
              completedAt: completedAt!,
            })
          : [];
      return { ...base, outcome: 'COMPLETED', grants };
    }
    if (!completedNow && wasCompleted) {
      const reason =
        `Challenge "${c.title_en}" (version ${c.version}) is no longer complete: ${ev.count} of ${ev.target} qualifying ` +
        `stamps remain after a stamp reversal or refund.`;
      const revocations = await this.rewards.revokeForChallenge({ challengeId: c.id, userId, reason });
      this.logger.log(`challenge ${c.id} v${c.version} lost completion for a user; ${revocations.length} dependent grant(s) re-evaluated`);
      return { ...base, outcome: 'NO_LONGER_COMPLETED', revocations };
    }
    return { ...base, outcome: completedNow ? 'STILL_COMPLETED' : 'PROGRESS' };
  }

  /** challenge_evidence mirrors the qualifying set: new links active, links no longer qualifying deactivated. */
  private async syncEvidence(challengeId: string, userId: string, stampIds: string[]): Promise<void> {
    await this.db.exec(
      `UPDATE challenge_evidence SET active = false, updated_at = now()
        WHERE challenge_id = $1 AND user_id = $2 AND active AND NOT (stamp_id = ANY($3::uuid[]))`,
      [challengeId, userId, stampIds],
    );
    if (!stampIds.length) return;
    await this.db.exec(
      `INSERT INTO challenge_evidence(challenge_id, user_id, stamp_id, active)
       SELECT $1, $2, s, true FROM unnest($3::uuid[]) AS s
       ON CONFLICT (challenge_id, user_id, stamp_id) DO UPDATE SET active = true, updated_at = now() WHERE NOT challenge_evidence.active`,
      [challengeId, userId, stampIds],
    );
  }
}
