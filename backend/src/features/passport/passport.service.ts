import { Inject, Injectable, Optional } from '@nestjs/common';
import { Db, Row } from '../../core/database/db';
import { DomainError, Errors } from '../../core/http/errors';
import { decodeCursor, DEFAULT_PAGE_SIZE, encodeCursor, MAX_PAGE_SIZE } from '../../core/http/pagination';
import { OutboxService } from '../../core/messaging/outbox.service';
import { CHALLENGE_PROGRESS_READER, ChallengeProgressEntry, ChallengeProgressReader } from './challenge-progress.port';
import { Assurance, purchaseRuleOf, PurchaseRuleSnapshot, ruleFromSnapshot } from './program-policy';
import { evaluatePurchase, IneligibleReason, loadOrderFacts, netEligibleMerchandiseMinor } from './purchase-qualification';

export type StampKind = 'PURCHASE' | 'VISIT' | 'EXPERIENCE';
export type StampChannel = 'IN_STORE' | 'ONLINE' | 'BOX' | 'VISIT' | 'EXPERIENCE';

export interface StampDto {
  id: string;
  businessId: string;
  programId: string;
  kind: StampKind;
  channel: StampChannel;
  status: 'ACTIVE' | 'REVERSED';
  awardedAt: string;
  assurance: Assurance;
  reversalReason?: string;
  orderId?: string;
}

export interface PassportDto {
  id: string;
  programId: string;
  stamps: StampDto[];
  activeStampCount: number;
  historicalStampCount: number;
  /** Versioned challenge progress (BE-017) supplied by the challenges feature; empty when none (never fabricated). */
  challengeProgress: ChallengeProgressEntry[];
  nextCursor: string | null;
}

export interface PassportProgramDto {
  id: string;
  regionId: string;
  name: { en: string; ar?: string };
  policyVersion: number;
  active: true;
}

export interface PassportRecord {
  id: string;
  userId: string;
  programId: string;
  created: boolean;
}

/** Evidence source of a stamp. Exactly one source per stamp; `kind` follows from it. */
export type StampSource =
  | { kind: 'PURCHASE'; orderId: string; channel: 'IN_STORE' | 'ONLINE' | 'BOX' }
  | { kind: 'VISIT'; visitCheckinId: string }
  | { kind: 'EXPERIENCE'; experienceAttendanceId: string };

export interface AwardStampInput {
  userId: string;
  programId: string;
  businessId: string;
  source: StampSource;
  assurance: Assurance;
  qualifyingNetMinor?: number | null;
  /** Frozen terms and provenance; later re-evaluation uses these, never the current program definition. */
  ruleSnapshot: Record<string, unknown>;
}

export interface Provenance {
  eventType: string;
  eventId: string | null;
}

export type PurchaseAwardOutcome =
  | { programId: string; outcome: 'AWARDED' | 'ALREADY_AWARDED'; stampId: string }
  | { programId: string; outcome: 'NOT_ELIGIBLE'; reasons: IneligibleReason[]; netEligibleMerchandiseMinor: number };

export type RefundReevaluationOutcome = { stampId: string; outcome: 'RETAINED' | 'REVERSED'; netEligibleMerchandiseMinor: number };

export interface StampPage {
  cursor?: string;
  limit?: number;
}

const TIME_KEY = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)?$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Keyset cursor over (timestamptz text with microseconds, uuid); validated before reaching SQL casts. */
function decodeTimeCursor(raw: string | undefined): { k: string; id: string } | null {
  const c = decodeCursor(raw);
  if (!c) return null;
  if (typeof c.k !== 'string' || !TIME_KEY.test(c.k) || !UUID_RE.test(c.id)) {
    throw Errors.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
  }
  return { k: c.k, id: c.id };
}

function pageOf<T>(rows: Row[], limit: number, map: (r: Row) => T): { items: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor = rows.length > limit && last ? encodeCursor({ k: last.sort_key, id: last.id }) : null;
  return { items: page.map(map), nextCursor };
}

function clampLimit(limit: number | undefined): number {
  return Math.min(MAX_PAGE_SIZE, Math.max(1, limit ?? DEFAULT_PAGE_SIZE));
}

export function toStampDto(s: Row): StampDto {
  const dto: StampDto = {
    id: s.id,
    businessId: s.business_id,
    programId: s.program_id,
    kind: s.kind,
    channel: s.channel,
    status: s.status,
    awardedAt: new Date(s.awarded_at).toISOString(),
    assurance: s.assurance,
  };
  if (s.reversal_reason) dto.reversalReason = String(s.reversal_reason).slice(0, 1000);
  if (s.order_id) dto.orderId = s.order_id;
  return dto;
}

function toProgramDto(p: Row): PassportProgramDto {
  return {
    id: p.id,
    regionId: p.region_id,
    name: p.name_ar ? { en: p.name_en, ar: p.name_ar } : { en: p.name_en },
    policyVersion: p.policy_version,
    active: true,
  };
}

function formatAed(minor: number): string {
  return `AED ${(minor / 100).toFixed(2)}`;
}

/**
 * Persistent passport and stamps (BE-016, 07-PASSPORT, BR-025..BR-030, BR-039). Owns `passport_programs`,
 * `passports` and `stamps`.
 *
 * Purchase stamps are derived only from eligible completed merchant orders, evaluated at outbox-processing time
 * from current database facts (see purchase-qualification.ts for the documented read-only access to the
 * orders/payments tables). Exactly-once effects come from the database: `passports UNIQUE(user_id,program_id)`,
 * `stamp_unique_order (program_id,order_id)` and an advisory transaction lock per order that serializes award
 * and refund re-evaluation of the same order, so redelivery, duplicate completion events, claim races and
 * refund/completion reordering cannot mint a second stamp or leave a stale active stamp. There is no endpoint
 * that awards an arbitrary stamp (14-SECURITY §6).
 *
 * Exported for later features (challenges BE-017, visits/experiences, refunds BE-020): `awardStamp`,
 * `getOrCreatePassport`, `findPassport`, `listStamps`, `awardPurchaseStamps`, `reevaluateAfterRefund`,
 * `reverseStamp`, `activeProgramsForRegion`.
 */
@Injectable()
export class PassportService {
  constructor(
    private readonly db: Db,
    private readonly outbox: OutboxService,
    @Optional() @Inject(CHALLENGE_PROGRESS_READER) private readonly challengeProgress?: ChallengeProgressReader | null,
  ) {}

  // ---------------------------------------------------------------- programs

  /** Public read of a region's active programs (listPassportPrograms). */
  async listActivePrograms(regionId: string, page: StampPage = {}): Promise<{ items: PassportProgramDto[]; nextCursor: string | null }> {
    const region = await this.db.maybeOne(`SELECT id FROM regions WHERE id = $1 AND status = 'ACTIVE'`, [regionId]);
    if (!region) throw Errors.notFound('Region not found');
    const limit = clampLimit(page.limit);
    const c = decodeTimeCursor(page.cursor);
    const rows = await this.db.query(
      `SELECT id, region_id, name_en, name_ar, policy_version, created_at::text AS sort_key
         FROM passport_programs
        WHERE region_id = $1 AND active
          AND ($2::timestamptz IS NULL OR (created_at, id) > ($2::timestamptz, $3::uuid))
        ORDER BY created_at, id LIMIT $4`,
      [regionId, c?.k ?? null, c?.id ?? null, limit + 1],
    );
    return pageOf(rows, limit, toProgramDto);
  }

  /** Active programs of a region in deterministic order (one purchase stamp per program/order, BR-025). */
  async activeProgramsForRegion(regionId: string): Promise<Array<{ id: string; regionId: string; policyVersion: number; policy: unknown }>> {
    const rows = await this.db.query(
      `SELECT id, region_id, policy_version, policy FROM passport_programs WHERE region_id = $1 AND active ORDER BY created_at, id`,
      [regionId],
    );
    return rows.map((r) => ({ id: r.id, regionId: r.region_id, policyVersion: r.policy_version, policy: r.policy }));
  }

  // ---------------------------------------------------------------- passports

  async findPassport(userId: string, programId: string): Promise<{ id: string; userId: string; programId: string } | null> {
    const row = await this.db.maybeOne(`SELECT id, user_id, program_id FROM passports WHERE user_id = $1 AND program_id = $2`, [
      userId,
      programId,
    ]);
    return row ? { id: row.id, userId: row.user_id, programId: row.program_id } : null;
  }

  /**
   * Returns the user's unique collection for a program, creating it when missing. Safe under concurrency:
   * a racing insert waits on the unique key and then reads the committed row. Never enrolls in marketing.
   */
  async getOrCreatePassport(userId: string, programId: string): Promise<PassportRecord> {
    return this.db.transaction(async () => {
      const program = await this.db.maybeOne(`SELECT id FROM passport_programs WHERE id = $1`, [programId]);
      if (!program) throw Errors.notFound('Passport program not found');
      const inserted = await this.db.maybeOne(
        `INSERT INTO passports(user_id, program_id) VALUES ($1,$2) ON CONFLICT (user_id, program_id) DO NOTHING
         RETURNING id, user_id, program_id`,
        [userId, programId],
      );
      if (inserted) return { id: inserted.id, userId: inserted.user_id, programId: inserted.program_id, created: true };
      const existing = await this.db.one(`SELECT id, user_id, program_id FROM passports WHERE user_id = $1 AND program_id = $2`, [
        userId,
        programId,
      ]);
      return { id: existing.id, userId: existing.user_id, programId: existing.program_id, created: false };
    });
  }

  /** initializePassport: idempotent per user+program; new passports only for active programs. */
  async initializePassport(userId: string, programId: string): Promise<PassportDto> {
    return this.db.transaction(async () => {
      const program = await this.db.maybeOne(`SELECT id, active FROM passport_programs WHERE id = $1`, [programId]);
      if (!program) throw Errors.notFound('Passport program not found');
      const existing = await this.findPassport(userId, programId);
      if (!existing && !program.active) {
        throw Errors.unprocessable('INELIGIBLE', 'This passport program is not accepting new passports');
      }
      await this.getOrCreatePassport(userId, programId);
      return this.getPassportView(userId, programId);
    });
  }

  /** GET /me/passport: the caller's own collection only; 404 PASSPORT_NOT_INITIALIZED when absent. */
  async getPassportView(userId: string, programId: string, page: StampPage = {}): Promise<PassportDto> {
    const passport = await this.findPassport(userId, programId);
    if (!passport) {
      throw new DomainError(404, 'PASSPORT_NOT_INITIALIZED', 'No passport exists for this program yet; initialize your own passport first');
    }
    const { items, nextCursor } = await this.stampPage(passport.id, userId, page);
    const counts = await this.db.one<{ active: number; total: number }>(
      `SELECT count(*) FILTER (WHERE status = 'ACTIVE')::int AS active, count(*)::int AS total
         FROM stamps WHERE passport_id = $1 AND user_id = $2`,
      [passport.id, userId],
    );
    return {
      id: passport.id,
      programId: passport.programId,
      stamps: items,
      activeStampCount: counts.active,
      historicalStampCount: counts.total,
      challengeProgress: this.challengeProgress ? await this.challengeProgress.progressFor(userId, programId) : [],
      nextCursor,
    };
  }

  /** The user's stamps in a program (newest first), including reversed history. Empty when no passport. */
  async listStamps(userId: string, programId: string, page: StampPage = {}): Promise<{ items: StampDto[]; nextCursor: string | null }> {
    const passport = await this.findPassport(userId, programId);
    if (!passport) return { items: [], nextCursor: null };
    return this.stampPage(passport.id, userId, page);
  }

  private async stampPage(passportId: string, userId: string, page: StampPage) {
    const limit = clampLimit(page.limit);
    const c = decodeTimeCursor(page.cursor);
    const rows = await this.db.query(
      `SELECT s.*, s.awarded_at::text AS sort_key FROM stamps s
        WHERE s.passport_id = $1 AND s.user_id = $2
          AND ($3::timestamptz IS NULL OR (s.awarded_at, s.id) < ($3::timestamptz, $4::uuid))
        ORDER BY s.awarded_at DESC, s.id DESC LIMIT $5`,
      [passportId, userId, c?.k ?? null, c?.id ?? null, limit + 1],
    );
    return pageOf(rows, limit, toStampDto);
  }

  // ---------------------------------------------------------------- stamps

  /**
   * Appends one stamp for verified evidence, creating the passport if missing, and publishes
   * `passport.stamp.awarded` in the same transaction. Idempotent by source: the unique indexes
   * (program+order, user+program+visit, user+program+experience) make a repeat return the existing stamp.
   * INTERNAL: callers must have verified the evidence (eligible completed order, confirmed visit/experience).
   */
  async awardStamp(input: AwardStampInput): Promise<{ stamp: StampDto; created: boolean }> {
    const src = input.source;
    const channel: StampChannel = src.kind === 'PURCHASE' ? src.channel : src.kind;
    if (src.kind === 'PURCHASE' && !['IN_STORE', 'ONLINE', 'BOX'].includes(src.channel)) {
      throw new Error(`Invalid purchase channel ${src.channel}`);
    }
    const orderId = src.kind === 'PURCHASE' ? src.orderId : null;
    const visitId = src.kind === 'VISIT' ? src.visitCheckinId : null;
    const experienceId = src.kind === 'EXPERIENCE' ? src.experienceAttendanceId : null;

    return this.db.transaction(async () => {
      const program = await this.db.maybeOne(`SELECT id, region_id FROM passport_programs WHERE id = $1`, [input.programId]);
      if (!program) throw Errors.notFound('Passport program not found');
      const passport = await this.getOrCreatePassport(input.userId, input.programId);
      const inserted = await this.db.maybeOne(
        `INSERT INTO stamps(passport_id, user_id, program_id, business_id, order_id, visit_checkin_id, experience_attendance_id,
                            kind, channel, assurance, qualifying_net_minor, rule_snapshot)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT DO NOTHING RETURNING *`,
        [
          passport.id,
          input.userId,
          input.programId,
          input.businessId,
          orderId,
          visitId,
          experienceId,
          src.kind,
          channel,
          input.assurance,
          input.qualifyingNetMinor ?? null,
          JSON.stringify(input.ruleSnapshot),
        ],
      );
      if (inserted) {
        await this.publishStampEvent('passport.stamp.awarded', inserted, program.region_id, 1);
        return { stamp: toStampDto(inserted), created: true };
      }
      const existing =
        src.kind === 'PURCHASE'
          ? await this.db.one(`SELECT * FROM stamps WHERE program_id = $1 AND order_id = $2`, [input.programId, orderId])
          : src.kind === 'VISIT'
            ? await this.db.one(`SELECT * FROM stamps WHERE user_id = $1 AND program_id = $2 AND visit_checkin_id = $3`, [
                input.userId,
                input.programId,
                visitId,
              ])
            : await this.db.one(`SELECT * FROM stamps WHERE user_id = $1 AND program_id = $2 AND experience_attendance_id = $3`, [
                input.userId,
                input.programId,
                experienceId,
              ]);
      return { stamp: toStampDto(existing), created: false };
    });
  }

  /**
   * Evaluates one merchant order against every active program of its merchant's region and awards at most one
   * purchase stamp per program (BR-025). Called for `order.completed` and `order.claimed`; the payload is only
   * a hint. A guest order earns nothing until it is claimed; a paid-but-unfulfilled order earns nothing until
   * COMPLETED; an online order is a channel attribute of the same single stamp.
   */
  async awardPurchaseStamps(orderId: string, provenance: Provenance = { eventType: 'evaluation', eventId: null }): Promise<PurchaseAwardOutcome[]> {
    return this.db.transaction(async () => {
      await this.lockOrder(orderId);
      const facts = await loadOrderFacts(this.db, orderId);
      if (!facts) return [];
      const outcomes: PurchaseAwardOutcome[] = [];
      for (const program of await this.activeProgramsForRegion(facts.regionId)) {
        const existing = await this.db.maybeOne(`SELECT id FROM stamps WHERE program_id = $1 AND order_id = $2`, [program.id, orderId]);
        if (existing) {
          outcomes.push({ programId: program.id, outcome: 'ALREADY_AWARDED', stampId: existing.id });
          continue;
        }
        const rule = purchaseRuleOf(program.policy);
        const q = evaluatePurchase(facts, rule);
        if (!q.qualifies || !facts.customerUserId) {
          outcomes.push({ programId: program.id, outcome: 'NOT_ELIGIBLE', reasons: q.reasons, netEligibleMerchandiseMinor: q.netEligibleMerchandiseMinor });
          continue;
        }
        const snapshot: PurchaseRuleSnapshot = {
          programId: program.id,
          policyVersion: program.policyVersion,
          purchaseRule: rule,
          evaluatedNetMerchandiseMinor: q.netEligibleMerchandiseMinor,
          evaluatedAt: new Date().toISOString(),
          provenance: { eventType: provenance.eventType, eventId: provenance.eventId },
          order: { channel: facts.channel, assurance: facts.assurance, completedAt: facts.completedAt },
        };
        const { stamp, created } = await this.awardStamp({
          userId: facts.customerUserId,
          programId: program.id,
          businessId: facts.businessId,
          source: { kind: 'PURCHASE', orderId, channel: facts.channel },
          assurance: facts.assurance,
          qualifyingNetMinor: q.netEligibleMerchandiseMinor,
          ruleSnapshot: snapshot as unknown as Record<string, unknown>,
        });
        outcomes.push({ programId: program.id, outcome: created ? 'AWARDED' : 'ALREADY_AWARDED', stampId: stamp.id });
      }
      return outcomes;
    });
  }

  /**
   * After a confirmed refund (BR-039): recompute each active purchase stamp of the order against the ORIGINAL
   * terms frozen in its rule snapshot. Keep it while the remaining eligible merchandise still meets the original
   * threshold; otherwise mark it REVERSED (record retained with reason/time) and publish `passport.stamp.reversed`.
   */
  async reevaluateAfterRefund(orderId: string): Promise<RefundReevaluationOutcome[]> {
    return this.db.transaction(async () => {
      await this.lockOrder(orderId);
      const stamps = await this.db.query(
        `SELECT * FROM stamps WHERE order_id = $1 AND kind = 'PURCHASE' AND status = 'ACTIVE' ORDER BY id FOR UPDATE`,
        [orderId],
      );
      if (!stamps.length) return [];
      const facts = await loadOrderFacts(this.db, orderId);
      if (!facts) return [];
      const outcomes: RefundReevaluationOutcome[] = [];
      for (const s of stamps) {
        const rule = ruleFromSnapshot(s.rule_snapshot);
        const net = netEligibleMerchandiseMinor(facts, rule);
        if (net >= rule.minimumNetMerchandiseMinor) {
          outcomes.push({ stampId: s.id, outcome: 'RETAINED', netEligibleMerchandiseMinor: net });
          continue;
        }
        const version = (s.rule_snapshot as { policyVersion?: number } | null)?.policyVersion ?? 1;
        const reason =
          `Refund confirmed: eligible merchandise remaining after refunds is ${formatAed(net)}, below the original ` +
          `program minimum of ${formatAed(rule.minimumNetMerchandiseMinor)} (policy v${version}).`;
        await this.reverseStamp(s.id, reason);
        outcomes.push({ stampId: s.id, outcome: 'REVERSED', netEligibleMerchandiseMinor: net });
      }
      return outcomes;
    });
  }

  /**
   * Marks an ACTIVE stamp REVERSED with reason and time, keeping the row (append-only history), and publishes
   * `passport.stamp.reversed`. Returns false when it was already reversed. Manual corrections must be audited
   * by the calling support workflow and reference the original evidence (07 §2).
   */
  async reverseStamp(stampId: string, reason: string): Promise<boolean> {
    return this.db.transaction(async () => {
      const row = await this.db.maybeOne(
        `UPDATE stamps s SET status = 'REVERSED', reversed_at = now(), reversal_reason = $2, updated_at = now()
           FROM passport_programs p
          WHERE s.id = $1 AND s.status = 'ACTIVE' AND p.id = s.program_id
          RETURNING s.*, p.region_id AS program_region_id`,
        [stampId, reason.slice(0, 1000)],
      );
      if (!row) return false;
      await this.publishStampEvent('passport.stamp.reversed', row, row.program_region_id, 2);
      return true;
    });
  }

  /** Serializes award and refund re-evaluation of one order (both run inside the consumer transaction). */
  private async lockOrder(orderId: string): Promise<void> {
    await this.db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`passport:order:${orderId}`]);
  }

  private async publishStampEvent(type: string, s: Row, regionId: string, version: number): Promise<void> {
    const payload: Record<string, unknown> = {
      stampId: s.id,
      passportId: s.passport_id,
      userId: s.user_id,
      programId: s.program_id,
      kind: s.kind,
      businessId: s.business_id,
      regionId,
    };
    if (s.order_id) payload.orderId = s.order_id;
    await this.outbox.publish({ type, aggregateType: 'stamp', aggregateId: s.id, aggregateVersion: version, payload });
  }
}
