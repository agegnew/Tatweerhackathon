import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { OutboxService } from '../../core/messaging/outbox.service';
import { cursorAtSql, pageOf, readCursor } from '../memberships/keyset';
import { BusinessDto, toVerificationDto, VerificationDto } from './business.dto';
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
