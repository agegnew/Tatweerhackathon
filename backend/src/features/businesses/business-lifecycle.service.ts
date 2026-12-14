import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { OutboxService } from '../../core/messaging/outbox.service';
import { cursorAtSql, pageOf, readCursor } from '../memberships/keyset';
import { AdminBusinessDto, BusinessDto, BusinessStatus, toVerificationDto, VerificationDto } from './business.dto';
import { BusinessesService } from './businesses.service';

export type VerificationDecision = 'APPROVED' | 'REJECTED' | 'NEEDS_INFORMATION';

/** Business status after a review decision. NEEDS_INFORMATION returns the business to an editable draft. */
const DECISION_STATUS: Record<VerificationDecision, 'VERIFIED' | 'REJECTED' | 'DRAFT'> = {
  APPROVED: 'VERIFIED',
  REJECTED: 'REJECTED',
  NEEDS_INFORMATION: 'DRAFT',
};

export interface RegionalCommand {
  businessId: string;
  /** The administrative region the caller is authorized for; the business must belong to it. */
  regionId: string;
  actorUserId: string;
  reason: string;
}

/**
 * Regulated status transitions of a business (BE-005/BE-035, 03 §6):
 *   DRAFT/REJECTED → PENDING_REVIEW (submit, BusinessesService) → VERIFIED | REJECTED | DRAFT (decision)
 *   VERIFIED → SUSPENDED (suspend) → VERIFIED (reinstate);  any → ARCHIVED (owner archive).
 * Callers (the admin feature) authorize the region permission and conflict of interest first; this
 * service scopes every row by (business, region), locks it, checks the prior state, records the reason
 * in the audit log and publishes business.verified / business.suspended / business.reinstated in the
 * same transaction. It never touches prices, payouts or ownership.
 */
@Injectable()
export class BusinessLifecycleService {
  constructor(
    private readonly db: Db,
    private readonly businesses: BusinessesService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  private async lockInRegion(businessId: string, regionId: string): Promise<Row> {
    const row = await this.db.maybeOne(
      `SELECT id, region_id, status, version, owner_user_id FROM businesses WHERE id = $1 AND region_id = $2 FOR UPDATE`,
      [businessId, regionId],
    );
    if (!row) throw Errors.notFound('Business not found');
    return row;
  }

  private async publish(type: string, businessId: string, regionId: string): Promise<void> {
    const v = await this.db.one<{ version: number }>(`SELECT version FROM businesses WHERE id = $1`, [businessId]);
    await this.outbox.publish({ type, aggregateType: 'business', aggregateId: businessId, aggregateVersion: v.version, payload: { businessId, regionId } });
  }

  async decideVerification(cmd: RegionalCommand & { decision: VerificationDecision }): Promise<BusinessDto> {
    return this.db.transaction(async () => {
      const biz = await this.lockInRegion(cmd.businessId, cmd.regionId);
      if (biz.status !== 'PENDING_REVIEW') {
        throw Errors.conflict('INVALID_STATE_TRANSITION', `A business that is ${biz.status} has no submission awaiting review`);
      }
      const v = await this.db.maybeOne(
        `SELECT id, submitted_by, submission_version FROM business_verifications WHERE business_id = $1 AND status = 'SUBMITTED' FOR UPDATE`,
        [cmd.businessId],
      );
      if (!v) throw Errors.conflict('INVALID_STATE_TRANSITION', 'There is no submission awaiting review');
      if (v.submitted_by === cmd.actorUserId) throw Errors.forbidden('You cannot review your own submission', 'CONFLICT_OF_INTEREST');
      const next = DECISION_STATUS[cmd.decision];
      await this.db.exec(
        `UPDATE business_verifications SET status = $2, reviewed_by = $3, reason = $4, reviewed_at = now(), updated_at = now() WHERE id = $1`,
        [v.id, cmd.decision, cmd.actorUserId, cmd.reason],
      );
      await this.db.exec(`UPDATE businesses SET status = $2, version = version + 1, updated_at = now() WHERE id = $1`, [cmd.businessId, next]);
      await this.audit.record({
        action: 'business.verification.decided',
        resourceType: 'business_verification',
        resourceId: v.id,
        actorUserId: cmd.actorUserId,
        businessId: cmd.businessId,
        regionId: cmd.regionId,
        reason: cmd.reason,
        detail: { decision: cmd.decision, fromStatus: biz.status, toStatus: next, submissionVersion: v.submission_version },
      });
      if (next === 'VERIFIED') await this.publish('business.verified', cmd.businessId, cmd.regionId);
      return this.businesses.load(cmd.businessId);
    });
  }

  /** VERIFIED → SUSPENDED. Blocks new discovery and sales; existing orders, refunds and history remain. */
  async suspend(cmd: RegionalCommand): Promise<BusinessDto> {
    return this.db.transaction(async () => {
      const biz = await this.lockInRegion(cmd.businessId, cmd.regionId);
      if (biz.status !== 'VERIFIED') {
        throw Errors.conflict('INVALID_STATE_TRANSITION', `Only a verified business can be suspended (current: ${biz.status})`);
      }
      await this.db.exec(`UPDATE businesses SET status = 'SUSPENDED', version = version + 1, updated_at = now() WHERE id = $1`, [cmd.businessId]);
      await this.audit.record({
        action: 'business.suspended',
        resourceType: 'business',
        resourceId: cmd.businessId,
        actorUserId: cmd.actorUserId,
        businessId: cmd.businessId,
        regionId: cmd.regionId,
        reason: cmd.reason,
        detail: { fromStatus: 'VERIFIED', toStatus: 'SUSPENDED' },
      });
      await this.publish('business.suspended', cmd.businessId, cmd.regionId);
      return this.businesses.load(cmd.businessId);
    });
  }

  /** SUSPENDED → VERIFIED, only for a business whose verification was approved (eligibility check). */
  async reinstate(cmd: RegionalCommand): Promise<BusinessDto> {
    return this.db.transaction(async () => {
      const biz = await this.lockInRegion(cmd.businessId, cmd.regionId);
      if (biz.status !== 'SUSPENDED') {
        throw Errors.conflict('INVALID_STATE_TRANSITION', `Only a suspended business can be reinstated (current: ${biz.status})`);
      }
      const approved = await this.db.maybeOne(
        `SELECT id FROM business_verifications WHERE business_id = $1 AND status = 'APPROVED' ORDER BY reviewed_at DESC LIMIT 1`,
        [cmd.businessId],
      );
      if (!approved) {
        throw Errors.unprocessable('INELIGIBLE', 'The business has no approved verification; it must be reviewed before reinstatement');
      }
      await this.db.exec(`UPDATE businesses SET status = 'VERIFIED', version = version + 1, updated_at = now() WHERE id = $1`, [cmd.businessId]);
      await this.audit.record({
        action: 'business.reinstated',
        resourceType: 'business',
        resourceId: cmd.businessId,
        actorUserId: cmd.actorUserId,
        businessId: cmd.businessId,
        regionId: cmd.regionId,
        reason: cmd.reason,
        detail: { fromStatus: 'SUSPENDED', toStatus: 'VERIFIED', verificationId: approved.id },
      });
      await this.publish('business.reinstated', cmd.businessId, cmd.regionId);
      return this.businesses.load(cmd.businessId);
    });
  }

  /** Regional review queue: open submissions of PENDING_REVIEW businesses, oldest first. */
  async listPendingForRegion(regionId: string, page: { cursor?: string; limit: number }) {
    const after = readCursor(page.cursor);
    const rows = await this.db.query(
      `SELECT v.*, ${cursorAtSql('v.created_at')} AS cursor_at
         FROM business_verifications v JOIN businesses b ON b.id = v.business_id
        WHERE b.region_id = $1 AND b.status = 'PENDING_REVIEW' AND v.status = 'SUBMITTED'
          AND ($2::timestamptz IS NULL OR (v.created_at, v.id) > ($2::timestamptz, $3::uuid))
        ORDER BY v.created_at, v.id LIMIT $4`,
      [regionId, after?.at ?? null, after?.id ?? null, page.limit + 1],
    );
    const { rows: items, nextCursor } = pageOf(rows as Array<Row & { id: string; cursor_at: string }>, page.limit);
    const businesses = await this.businesses.loadMany(items.map((r) => r.business_id));
    return { items: items.map((r): VerificationDto => toVerificationDto(r, businesses.get(r.business_id))), nextCursor };
  }

  /**
   * Regional business directory for region staff: every business of the region in any status (newest first), with
   * its latest verification submission. Filters: business status, latest submission status (e.g. DRAFT +
   * NEEDS_INFORMATION = "changes requested") and a name search (English or Arabic name, or address slug).
   */
  async listForRegion(
    regionId: string,
    filter: { status?: BusinessStatus; verificationStatus?: VerificationDto['status']; q?: string },
    page: { cursor?: string; limit: number },
  ): Promise<{ items: AdminBusinessDto[]; nextCursor: string | null }> {
    const after = readCursor(page.cursor);
    const pattern = filter.q ? `%${filter.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const rows = await this.db.query(
      `SELECT b.id, b.created_at, ${cursorAtSql('b.created_at')} AS cursor_at,
              lv.id AS lv_id, lv.status AS lv_status, lv.created_at AS lv_created_at, lv.reviewed_at AS lv_reviewed_at
         FROM businesses b
         LEFT JOIN LATERAL (
           SELECT v.id, v.status, v.created_at, v.reviewed_at FROM business_verifications v
            WHERE v.business_id = b.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1
         ) lv ON true
        WHERE b.region_id = $1
          AND ($2::text IS NULL OR b.status = $2)
          AND ($3::text IS NULL OR lv.status = $3)
          AND ($4::text IS NULL OR b.name_en ILIKE $4 OR b.name_ar ILIKE $4 OR b.slug ILIKE $4)
          AND ($5::timestamptz IS NULL OR (b.created_at, b.id) < ($5::timestamptz, $6::uuid))
        ORDER BY b.created_at DESC, b.id DESC LIMIT $7`,
      [regionId, filter.status ?? null, filter.verificationStatus ?? null, pattern, after?.at ?? null, after?.id ?? null, page.limit + 1],
    );
    const { rows: items, nextCursor } = pageOf(rows as Array<Row & { id: string; cursor_at: string }>, page.limit);
    const businesses = await this.businesses.loadMany(items.map((r) => r.id));
    return { items: items.map((r) => toAdminBusinessDto(businesses.get(r.id)!, r)), nextCursor };
  }

  /** One business of the region (any status) in the admin projection; 404 outside the region. */
  async getForRegion(regionId: string, businessId: string): Promise<AdminBusinessDto> {
    const row = await this.db.maybeOne(
      `SELECT b.id, b.created_at, lv.id AS lv_id, lv.status AS lv_status, lv.created_at AS lv_created_at, lv.reviewed_at AS lv_reviewed_at
         FROM businesses b
         LEFT JOIN LATERAL (
           SELECT v.id, v.status, v.created_at, v.reviewed_at FROM business_verifications v
            WHERE v.business_id = b.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1
         ) lv ON true
        WHERE b.id = $1 AND b.region_id = $2`,
      [businessId, regionId],
    );
    if (!row) throw Errors.notFound('Business not found');
    return toAdminBusinessDto(await this.businesses.load(businessId), row);
  }

  /** Every verification submission of a business, newest first (bounded). Callers authorize the region first. */
  async verificationsOf(businessId: string, limit = 50): Promise<VerificationDto[]> {
    const rows = await this.db.query(
      `SELECT v.* FROM business_verifications v WHERE v.business_id = $1 ORDER BY v.created_at DESC, v.id DESC LIMIT $2`,
      [businessId, limit],
    );
    return rows.map((r) => toVerificationDto(r));
  }

  /** One submission (any status) of a business in the region, with its private evidence references. */
  async getVerificationInRegion(regionId: string, verificationId: string): Promise<VerificationDto> {
    const row = await this.db.maybeOne(
      `SELECT v.* FROM business_verifications v JOIN businesses b ON b.id = v.business_id WHERE v.id = $1 AND b.region_id = $2`,
      [verificationId, regionId],
    );
    if (!row) throw Errors.notFound('Verification not found');
    return toVerificationDto(row, await this.businesses.load(row.business_id));
  }
}

function toAdminBusinessDto(business: BusinessDto, r: Row): AdminBusinessDto {
  const dto: AdminBusinessDto = { ...business, createdAt: new Date(r.created_at).toISOString() };
  if (r.lv_id) {
    dto.latestVerification = { id: r.lv_id, status: r.lv_status, submittedAt: new Date(r.lv_created_at).toISOString() };
    if (r.lv_reviewed_at) dto.latestVerification.reviewedAt = new Date(r.lv_reviewed_at).toISOString();
  }
  return dto;
}
