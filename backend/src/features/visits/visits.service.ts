import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { AppConfig } from '../../core/config/app-config';
import { Db, Row } from '../../core/database/db';
import { DomainError, Errors } from '../../core/http/errors';
import { Actor, requireUserId } from '../../core/security/actor';
import { CryptoService } from '../../core/security/crypto.service';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { OpeningHoursService } from '../discovery/opening-hours.service';
import { localDateOf } from '../discovery/time-zone';
import { AccessService, BusinessAccess } from '../memberships/access.service';
import { PassportService, StampDto } from '../passport/passport.service';

/** Customer pairing proof and on-site challenge validity (24-DECISIONS §4: QR validity five minutes). */
export const VISITOR_PROOF_TTL_SECONDS = 300;
export const VISIT_CHALLENGE_TTL_SECONDS = 300;
/** A pending check-in must be confirmed promptly, on the same branch-local day. */
export const CHECKIN_CONFIRM_WINDOW_SECONDS = 30 * 60;
const PROOF_PURPOSE = 'visitor-proof';
const CHALLENGE_PURPOSE = 'visit-challenge';

export type ProofPurpose = 'VISIT' | 'EXPERIENCE';

export interface VisitProofDto {
  token: string;
  expiresAt: string;
  purpose: ProofPurpose;
}

export interface VisitChallengeDto {
  id: string;
  branchId: string;
  token: string;
  expiresAt: string;
  /** Customer-app link to encode in the on-site QR: `${PUBLIC_APP_BASE_URL}/visit#<token>` (fragment: never sent to servers). */
  url: string;
}

/** OpenAPI `MyVisitCheckin` (A9): the visitor's own check-in, polled after scanning until staff decide. */
export interface MyCheckinDto extends CheckinDto {
  businessId: string;
  createdAt: string;
  /** When staff confirmed or rejected it; null while PENDING_CONFIRMATION. */
  decidedAt: string | null;
}

export interface CheckinDto {
  id: string;
  branchId: string;
  status: 'PENDING_CONFIRMATION' | 'CONFIRMED' | 'REJECTED';
  localDate: string;
  stampId?: string;
}

/**
 * Visit and experience verification (BE-021, 07-PASSPORT §4, BR-027/BR-029, 14-SECURITY §6). Owns visit_challenges,
 * visitor_proofs, visit_checkins and experience_attendances.
 *
 * - Presence is proven only by the staff protocol: (a) staff issue a rotating short-lived on-site challenge, the
 *   customer scans it (pending check-in) and staff confirm; or (b) the customer shows a single-use pairing proof that
 *   staff record (camera/location-denied fallback). Scanning, possession of a QR or GPS alone never mints a stamp;
 *   no location is accepted or stored.
 * - Staff need `visits.verify` (or `experiences.verify`) on the business, the branch in their membership scope, a
 *   verified business, an ACTIVE branch and — for visits — the branch currently open (OpeningHoursService).
 *   Nobody can verify their own presence.
 * - One visit check-in per customer/branch/branch-local day (UNIQUE(user_id,branch_id,local_date), timezone from
 *   the branch, Asia/Dubai by default); one experience attendance per customer/experience/occurrence.
 * - Stamps are awarded through PassportService.awardStamp with VISIT/EXPERIENCE evidence and MERCHANT_CONFIRMED
 *   assurance in every active program of the region; a visit can never satisfy purchase-only terms.
 *
 * MODULE BOUNDARY NOTE: branches/businesses are read READ-ONLY for scope/status; the stamp id of a confirmed
 * check-in is read READ-ONLY from passport `stamps` for the response.
 */
@Injectable()
export class VisitsService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly passports: PassportService,
    private readonly hours: OpeningHoursService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiter,
    private readonly config: AppConfig,
  ) {}

  /**
   * getMyVisitCheckin (A9): the caller's OWN check-in (any other id, including another visitor's, is 404). Lets the
   * visitor see "Waiting for staff" → "Stamp added" / "Not confirmed" after scanning. No staff identity is exposed.
   */
  async getMyCheckin(actor: Actor, checkinId: string): Promise<MyCheckinDto> {
    const userId = requireUserId(actor);
    const row = await this.db.maybeOne(
      `SELECT c.*, br.business_id FROM visit_checkins c JOIN branches br ON br.id = c.branch_id WHERE c.id = $1 AND c.user_id = $2`,
      [checkinId, userId],
    );
    if (!row) throw Errors.notFound('Check-in not found');
    const base = row.status === 'CONFIRMED' ? await this.withStamp(row) : toCheckinDto(row);
    return {
      ...base,
      businessId: row.business_id,
      createdAt: new Date(row.created_at).toISOString(),
      decidedAt: row.status === 'PENDING_CONFIRMATION' ? null : new Date(row.updated_at).toISOString(),
    };
  }

  /** createVisitorProof: a single-use pairing token for staff-recorded visits/experiences (stored hashed). */
  async createVisitorProof(actor: Actor, purpose: ProofPurpose): Promise<VisitProofDto> {
    const userId = requireUserId(actor);
    this.limiter.consume('visitor-proof', userId, 30, 3600);
    const token = this.crypto.randomToken(32);
    const row = await this.db.one(
      `INSERT INTO visitor_proofs(user_id, purpose, token_hash, expires_at)
       VALUES ($1,$2,$3, now() + make_interval(secs => $4)) RETURNING expires_at`,
      [userId, purpose, this.crypto.hashToken(token, PROOF_PURPOSE), VISITOR_PROOF_TTL_SECONDS],
    );
    return { token, expiresAt: new Date(row.expires_at).toISOString(), purpose };
  }

  /**
   * createVisitChallenge: a rotating on-site challenge for one branch. Issuing a new one revokes the same staff
   * member's earlier live challenges for that branch, so a copied or photographed code stops working.
   */
  async createVisitChallenge(actor: Actor, businessId: string, branchId: string): Promise<VisitChallengeDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'visits.verify', { branchId });
    this.access.requireOperational(access);
    await this.requireActiveBranch(businessId, branchId);
    await this.requireOpenNow(branchId);
    const token = this.crypto.randomToken(32);
    return this.db.transaction(async () => {
      const row = await this.db.one(
        `INSERT INTO visit_challenges(branch_id, issued_by, token_hash, expires_at)
         VALUES ($1,$2,$3, now() + make_interval(secs => $4)) RETURNING *`,
        [branchId, access.userId, this.crypto.hashToken(token, CHALLENGE_PURPOSE), VISIT_CHALLENGE_TTL_SECONDS],
      );
      await this.db.exec(
        `UPDATE visit_challenges SET revoked_at = now(), updated_at = now()
          WHERE branch_id = $1 AND issued_by = $2 AND id <> $3 AND revoked_at IS NULL AND expires_at > now()`,
        [branchId, access.userId, row.id],
      );
      return { id: row.id, branchId, token, expiresAt: new Date(row.expires_at).toISOString(), url: this.challengeUrl(token) };
    });
  }

  /**
   * requestVisitCheckin: the customer scanned a live on-site challenge. Creates (or re-opens a pending/rejected)
   * check-in for today at that branch; never a stamp. A confirmed check-in for the same local day is final.
   */
  async requestCheckin(actor: Actor, challengeToken: string): Promise<CheckinDto> {
    const userId = requireUserId(actor);
    this.limiter.consume('visit-checkin', userId, 20, 3600);
    return this.db.transaction(async () => {
      const ch = await this.db.maybeOne(
        `SELECT vc.id, vc.branch_id, vc.expires_at, vc.revoked_at, br.timezone, br.status AS branch_status, b.status AS business_status
           FROM visit_challenges vc JOIN branches br ON br.id = vc.branch_id JOIN businesses b ON b.id = br.business_id
          WHERE vc.token_hash = $1`,
        [this.crypto.hashToken(challengeToken, CHALLENGE_PURPOSE)],
      );
      if (!ch) throw Errors.notFound('Visit code not recognised');
      if (ch.revoked_at || new Date(ch.expires_at).getTime() <= Date.now()) {
        throw Errors.gone('QR_EXPIRED', 'This visit code has expired; scan the current code at the counter');
      }
      if (ch.branch_status !== 'ACTIVE' || ch.business_status !== 'VERIFIED') {
        throw Errors.unprocessable('INELIGIBLE', 'This location is not accepting visits right now');
      }
      const localDate = localDateOf(new Date(), ch.timezone);
      const row = await this.db.maybeOne(
        `INSERT INTO visit_checkins(user_id, branch_id, local_date, visit_challenge_id, proof_kind, status)
         VALUES ($1,$2,$3,$4,'STAFF_CHALLENGE','PENDING_CONFIRMATION')
         ON CONFLICT (user_id, branch_id, local_date) DO UPDATE
            SET visit_challenge_id = EXCLUDED.visit_challenge_id, proof_kind = 'STAFF_CHALLENGE',
                status = 'PENDING_CONFIRMATION', confirmed_by = NULL, updated_at = now()
          WHERE visit_checkins.status <> 'CONFIRMED'
         RETURNING *`,
        [userId, ch.branch_id, localDate, ch.id],
      );
      if (!row) throw await this.alreadyVisited(userId, ch.branch_id, localDate);
      return toCheckinDto(row);
    });
  }

  /**
   * confirmVisitCheckin: staff in scope confirm (or reject) observed presence for a pending check-in of today, at a
   * branch that is open now. Confirmation awards the VISIT stamp(s); repeating it returns the confirmed check-in.
   */
  async confirmCheckin(
    actor: Actor,
    businessId: string,
    checkinId: string,
    input: { confirmed: boolean; reason?: string },
  ): Promise<CheckinDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'visits.verify');
    this.access.requireOperational(access);
    return this.db.transaction(async () => {
      const ci = await this.db.maybeOne(
        `SELECT vc.*, br.timezone, br.region_id, br.status AS branch_status
           FROM visit_checkins vc JOIN branches br ON br.id = vc.branch_id
          WHERE vc.id = $1 AND br.business_id = $2 FOR UPDATE OF vc`,
        [checkinId, businessId],
      );
      if (!ci) throw Errors.notFound('Check-in not found');
      if (!this.access.coversBranch(access, ci.branch_id)) throw Errors.forbidden('Your membership does not cover this branch');
      if (ci.user_id === access.userId) {
        throw Errors.forbidden('Staff cannot verify their own visit', 'SELF_VERIFICATION_DENIED');
      }
      if (ci.status === 'CONFIRMED') return this.withStamp(ci);
      if (ci.status === 'REJECTED') {
        throw Errors.conflict('CHECKIN_REJECTED', 'This check-in was rejected; the customer can scan the current code again');
      }
      const now = new Date();
      const stale = now.getTime() - new Date(ci.updated_at).getTime() > CHECKIN_CONFIRM_WINDOW_SECONDS * 1000;
      if (stale || localDateOf(now, ci.timezone) !== ci.local_date) {
        throw Errors.gone('CHECKIN_EXPIRED', 'This check-in request is no longer current; ask the customer to scan again');
      }
      if (!input.confirmed) {
        const rejected = await this.db.one(
          `UPDATE visit_checkins SET status = 'REJECTED', confirmed_by = $2, updated_at = now() WHERE id = $1 RETURNING *`,
          [ci.id, access.userId],
        );
        await this.audit.record({
          action: 'visit.rejected',
          resourceType: 'visit_checkin',
          resourceId: ci.id,
          businessId,
          regionId: access.regionId,
          reason: input.reason ?? null,
          detail: { branchId: ci.branch_id, localDate: ci.local_date },
        });
        return toCheckinDto(rejected);
      }
      if (ci.branch_status !== 'ACTIVE') throw Errors.unprocessable('INELIGIBLE', 'This location is not accepting visits right now');
      await this.requireOpenNow(ci.branch_id);
      const confirmed = await this.db.one(
        `UPDATE visit_checkins SET status = 'CONFIRMED', confirmed_by = $2, updated_at = now() WHERE id = $1 RETURNING *`,
        [ci.id, access.userId],
      );
      const stampId = await this.awardVisitStamps(access, confirmed, ci.region_id, ci.timezone, 'STAFF_CHALLENGE');
      await this.audit.record({
        action: 'visit.confirmed',
        resourceType: 'visit_checkin',
        resourceId: ci.id,
        businessId,
        regionId: access.regionId,
        reason: input.reason ?? null,
        detail: { branchId: ci.branch_id, localDate: ci.local_date, protocol: 'STAFF_CHALLENGE', stampId: stampId ?? null },
      });
      return toCheckinDto(confirmed, stampId);
    });
  }

  /**
   * recordStaffVisit: staff record an observed visit with the customer's single-use pairing proof (the fallback when
   * camera/location is unavailable). Same branch scope, open-now and local-day rules as challenge check-ins.
   */
  async recordStaffVisit(actor: Actor, businessId: string, input: { branchId: string; visitorProof: string }): Promise<CheckinDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'visits.verify', { branchId: input.branchId });
    this.access.requireOperational(access);
    const branch = await this.requireActiveBranch(businessId, input.branchId);
    await this.requireOpenNow(input.branchId);
    return this.db.transaction(async () => {
      const userId = await this.consumeProof(input.visitorProof, 'VISIT');
      if (userId === access.userId) throw Errors.forbidden('Staff cannot verify their own visit', 'SELF_VERIFICATION_DENIED');
      const localDate = localDateOf(new Date(), branch.timezone);
      const row = await this.db.maybeOne(
        `INSERT INTO visit_checkins(user_id, branch_id, local_date, visit_challenge_id, confirmed_by, proof_kind, status)
         VALUES ($1,$2,$3,NULL,$4,'STAFF_CONFIRMATION','CONFIRMED')
         ON CONFLICT (user_id, branch_id, local_date) DO UPDATE
            SET proof_kind = 'STAFF_CONFIRMATION', status = 'CONFIRMED', confirmed_by = EXCLUDED.confirmed_by, updated_at = now()
          WHERE visit_checkins.status <> 'CONFIRMED'
         RETURNING *`,
        [userId, input.branchId, localDate, access.userId],
      );
      if (!row) throw await this.alreadyVisited(userId, input.branchId, localDate);
      const stampId = await this.awardVisitStamps(access, row, branch.region_id, branch.timezone, 'STAFF_CONFIRMATION');
      await this.audit.record({
        action: 'visit.recorded',
        resourceType: 'visit_checkin',
        resourceId: row.id,
        businessId,
        regionId: access.regionId,
        detail: { branchId: input.branchId, localDate, protocol: 'STAFF_CONFIRMATION', stampId: stampId ?? null },
      });
      return toCheckinDto(row, stampId);
    });
  }

  /**
   * recordExperience: staff with `experiences.verify` record attendance of a named experience occurrence with the
   * customer's single-use EXPERIENCE proof; one stamp per customer/experience/occurrence. Experience keys are
   * namespaced by business so one merchant cannot occupy another's occurrence.
   */
  async recordExperience(
    actor: Actor,
    businessId: string,
    input: { branchId: string; visitorProof: string; experienceKey: string; occurrenceKey: string },
  ): Promise<StampDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'experiences.verify', { branchId: input.branchId });
    this.access.requireOperational(access);
    const branch = await this.requireActiveBranch(businessId, input.branchId);
    return this.db.transaction(async () => {
      const programs = await this.passports.activeProgramsForRegion(branch.region_id);
      if (!programs.length) throw Errors.unprocessable('INELIGIBLE', 'No active passport program accepts experience stamps here');
      const userId = await this.consumeProof(input.visitorProof, 'EXPERIENCE');
      if (userId === access.userId) throw Errors.forbidden('Staff cannot verify their own attendance', 'SELF_VERIFICATION_DENIED');
      const experienceKey = `${businessId}:${input.experienceKey}`;
      const row = await this.db.maybeOne(
        `INSERT INTO experience_attendances(user_id, business_id, branch_id, experience_key, occurrence_key, confirmed_by, evidence)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (user_id, experience_key, occurrence_key) DO NOTHING RETURNING *`,
        [
          userId,
          businessId,
          input.branchId,
          experienceKey,
          input.occurrenceKey,
          access.userId,
          JSON.stringify({ protocol: 'VISITOR_PROOF', recordedAt: new Date().toISOString() }),
        ],
      );
      if (!row) {
        throw Errors.conflict('EXPERIENCE_ALREADY_RECORDED', 'This attendance is already recorded for this experience occurrence');
      }
      let first: StampDto | null = null;
      for (const program of programs) {
        const { stamp } = await this.passports.awardStamp({
          userId,
          programId: program.id,
          businessId,
          source: { kind: 'EXPERIENCE', experienceAttendanceId: row.id },
          assurance: 'MERCHANT_CONFIRMED',
          ruleSnapshot: {
            programId: program.id,
            policyVersion: program.policyVersion,
            evidence: {
              kind: 'EXPERIENCE',
              protocol: 'VISITOR_PROOF',
              experienceAttendanceId: row.id,
              experienceKey: input.experienceKey,
              occurrenceKey: input.occurrenceKey,
              branchId: input.branchId,
              verifiedBy: access.userId,
            },
            evaluatedAt: new Date().toISOString(),
          },
        });
        first ??= stamp;
      }
      await this.audit.record({
        action: 'experience.recorded',
        resourceType: 'experience_attendance',
        resourceId: row.id,
        businessId,
        regionId: access.regionId,
        detail: { branchId: input.branchId, experienceKey: input.experienceKey, occurrenceKey: input.occurrenceKey, stampId: first!.id },
      });
      return first!;
    });
  }

  // ------------------------------------------------------------------ internals

  /** Consumes a live single-use pairing proof atomically; replay → 409, expiry → 410, unknown/wrong purpose → 404. */
  private async consumeProof(token: string, purpose: ProofPurpose): Promise<string> {
    const hash = this.crypto.hashToken(token, PROOF_PURPOSE);
    const consumed = await this.db.maybeOne<{ user_id: string }>(
      `UPDATE visitor_proofs SET consumed_at = now(), updated_at = now()
        WHERE token_hash = $1 AND purpose = $2 AND consumed_at IS NULL AND expires_at > now() RETURNING user_id`,
      [hash, purpose],
    );
    if (consumed) return consumed.user_id;
    const p = await this.db.maybeOne(`SELECT purpose, consumed_at, expires_at FROM visitor_proofs WHERE token_hash = $1`, [hash]);
    if (!p || p.purpose !== purpose) throw Errors.notFound('Visitor proof not recognised');
    if (p.consumed_at) throw Errors.conflict('PROOF_ALREADY_USED', 'This visitor proof was already used; ask the customer for a new one');
    throw Errors.gone('QR_EXPIRED', 'This visitor proof has expired; ask the customer for a new one');
  }

  private async awardVisitStamps(
    access: BusinessAccess,
    checkin: Row,
    regionId: string,
    timezone: string,
    protocol: 'STAFF_CHALLENGE' | 'STAFF_CONFIRMATION',
  ): Promise<string | undefined> {
    let first: string | undefined;
    for (const program of await this.passports.activeProgramsForRegion(regionId)) {
      const { stamp } = await this.passports.awardStamp({
        userId: checkin.user_id,
        programId: program.id,
        businessId: access.businessId,
        source: { kind: 'VISIT', visitCheckinId: checkin.id },
        assurance: 'MERCHANT_CONFIRMED',
        ruleSnapshot: {
          programId: program.id,
          policyVersion: program.policyVersion,
          evidence: {
            kind: 'VISIT',
            protocol,
            visitCheckinId: checkin.id,
            visitChallengeId: checkin.visit_challenge_id ?? null,
            branchId: checkin.branch_id,
            localDate: checkin.local_date,
            timezone,
            verifiedBy: access.userId,
          },
          evaluatedAt: new Date().toISOString(),
        },
      });
      first ??= stamp.id;
    }
    return first;
  }

  /** Customer-app visit link; the token travels in the fragment so it never reaches access logs or Referer headers. */
  private challengeUrl(token: string): string {
    return `${this.config.env.PUBLIC_APP_BASE_URL.replace(/\/+$/, '')}/visit#${encodeURIComponent(token)}`;
  }

  private async withStamp(checkin: Row): Promise<CheckinDto> {
    const s = await this.db.maybeOne(
      `SELECT s.id FROM stamps s JOIN passport_programs p ON p.id = s.program_id
        WHERE s.visit_checkin_id = $1 AND s.user_id = $2 ORDER BY p.created_at, p.id LIMIT 1`,
      [checkin.id, checkin.user_id],
    );
    return toCheckinDto(checkin, s?.id);
  }

  private async alreadyVisited(userId: string, branchId: string, localDate: string): Promise<DomainError> {
    const existing = await this.db.maybeOne(`SELECT id FROM visit_checkins WHERE user_id = $1 AND branch_id = $2 AND local_date = $3`, [
      userId,
      branchId,
      localDate,
    ]);
    return Errors.conflict('VISIT_ALREADY_RECORDED', 'A visit at this location is already recorded for today (one per local day)', [
      { checkinId: existing?.id, localDate },
    ]);
  }

  private async requireActiveBranch(businessId: string, branchId: string): Promise<Row> {
    const branch = await this.db.maybeOne(`SELECT id, region_id, timezone, status FROM branches WHERE id = $1 AND business_id = $2`, [
      branchId,
      businessId,
    ]);
    if (!branch) throw Errors.notFound('Branch not found');
    if (branch.status !== 'ACTIVE') throw Errors.unprocessable('INELIGIBLE', 'This location is not accepting visits right now');
    return branch;
  }

  private async requireOpenNow(branchId: string): Promise<void> {
    if (!(await this.hours.isOpenAt(branchId, new Date()))) {
      throw Errors.unprocessable('BRANCH_CLOSED', 'Visits can only be verified while the location is open');
    }
  }
}

export function toCheckinDto(r: Row, stampId?: string): CheckinDto {
  const dto: CheckinDto = { id: r.id, branchId: r.branch_id, status: r.status, localDate: String(r.local_date).slice(0, 10) };
  if (stampId) dto.stampId = stampId;
  return dto;
}
