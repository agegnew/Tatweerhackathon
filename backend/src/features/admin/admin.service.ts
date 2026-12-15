import { Injectable } from '@nestjs/common';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { Actor } from '../../core/security/actor';
import { BranchesService } from '../businesses/branches.service';
import {
  AdminBusinessDetailDto,
  AdminBusinessDto,
  BusinessDto,
  BusinessStatus,
  BusinessStatusChangeDto,
  VerificationDto,
} from '../businesses/business.dto';
import { BusinessLifecycleService, VerificationDecision } from '../businesses/business-lifecycle.service';
import { BusinessesService } from '../businesses/businesses.service';
import { AccessService } from '../memberships/access.service';
import { cursorAtSql, pageOf, readCursor } from '../memberships/keyset';
import { RegionPermission } from '../memberships/permissions';

export interface AuditEventDto {
  id: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  actorId?: string;
  /** The actor's display name, only for staff (a member of this region or of one of its businesses). */
  actorName?: string;
  /** The order's reference (LW-…) when the entry is about an order, its checkout, payment or refund. */
  orderReference?: string;
  occurredAt: string;
  reason?: string;
  detail: Record<string, unknown>;
}

/**
 * Region-scoped administration (BE-035, 03 §5). Every operation first requires the exact region
 * permission (unassigned region → 404, missing permission → 403); the business must belong to that
 * region (otherwise 404). An administrator affiliated with the business (any active membership or
 * ownership) cannot decide its verification, suspend or reinstate it (403 CONFLICT_OF_INTEREST).
 * There is deliberately no admin path to prices, payouts, catalog or ownership.
 */
@Injectable()
export class AdminService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly lifecycle: BusinessLifecycleService,
    private readonly businesses: BusinessesService,
    private readonly branches: BranchesService,
  ) {}

  private async authorize(actor: Actor, regionId: string, permission: RegionPermission, businessId?: string): Promise<string> {
    const region = await this.access.requireRegion(actor, regionId, permission);
    if (businessId) {
      if (!(await this.businesses.isInRegion(businessId, regionId))) throw Errors.notFound('Business not found');
      if ((await this.access.affiliatedBusinessIds(region.userId)).includes(businessId)) {
        throw Errors.forbidden('You are affiliated with this business; another administrator must handle it', 'CONFLICT_OF_INTEREST');
      }
    }
    return region.userId;
  }

  /** listRegionBusinesses — region.businesses.verify OR region.businesses.suspend; every status, newest first. */
  async listBusinesses(
    actor: Actor,
    regionId: string,
    filter: { status?: BusinessStatus; verificationStatus?: VerificationDto['status']; q?: string },
    page: { cursor?: string; limit: number },
  ): Promise<{ items: AdminBusinessDto[]; nextCursor: string | null }> {
    await this.access.requireRegionAny(actor, regionId, BUSINESS_DIRECTORY_PERMISSIONS);
    return this.lifecycle.listForRegion(regionId, filter, page);
  }

  /**
   * getRegionBusiness — region.businesses.verify OR region.businesses.suspend. One business of the region in any
   * status with its status reason and history, submissions, every branch and open-work counts. Read-only.
   * Evidence references are private to reviewers: a member without region.businesses.verify (suspend duty only)
   * sees every submission with an empty evidenceMediaIds list.
   */
  async getBusiness(actor: Actor, regionId: string, businessId: string): Promise<AdminBusinessDetailDto> {
    const access = await this.access.requireRegionAny(actor, regionId, BUSINESS_DIRECTORY_PERMISSIONS);
    const business = await this.lifecycle.getForRegion(regionId, businessId);
    const submissions = await this.lifecycle.verificationsOf(businessId);
    const verifications = access.permissions.has('region.businesses.verify')
      ? submissions
      : submissions.map((v) => ({ ...v, evidenceMediaIds: [] }));
    const branches = await this.branches.listAllForBusiness(businessId);
    const statusHistory = await this.statusHistory(businessId);
    const counts = await this.openWork(regionId, businessId);
    const detail: AdminBusinessDetailDto = { business, statusHistory, verifications, branches, counts };
    const latest = verifications[0];
    const current = statusHistory.find((h) => h.toStatus === business.status);
    let reason: string | undefined;
    if (business.status === 'REJECTED' && latest?.status === 'REJECTED') reason = latest.reason;
    else if (business.status === 'DRAFT' && latest?.status === 'NEEDS_INFORMATION') reason = latest.reason;
    else if (business.status === 'SUSPENDED' || business.status === 'ARCHIVED') reason = current?.reason;
    if (reason) detail.statusReason = reason;
    if (current) detail.statusChangedAt = current.at;
    return detail;
  }

  /**
   * Regulated status changes of one business from the audit trail (newest first, bounded). Named cross-feature
   * administrative read over the core audit_events table, like listAudit.
   */
  private async statusHistory(businessId: string): Promise<BusinessStatusChangeDto[]> {
    const rows = await this.db.query(
      `SELECT a.action, a.resource_id, a.reason, a.detail, a.occurred_at FROM audit_events a
        WHERE a.business_id = $1 AND a.action = ANY($2::text[])
        ORDER BY a.occurred_at DESC, a.id DESC LIMIT 50`,
      [businessId, Object.keys(STATUS_ACTIONS)],
    );
    return rows.map((r) => toStatusChange(r)).filter((c): c is BusinessStatusChangeDto => c !== null);
  }

  /**
   * Open work about a business for the reviewer: active listings, open or appealed reports (on the business or its
   * content) and unresolved help requests. Read-only counts over the products, moderation and support tables.
   */
  private async openWork(regionId: string, businessId: string): Promise<AdminBusinessDetailDto['counts']> {
    return this.db.one(
      `SELECT
         (SELECT count(*) FROM products WHERE business_id = $1 AND status = 'ACTIVE')::int AS "activeProducts",
         (SELECT count(*) FROM moderation_reports
           WHERE region_id = $2 AND status IN ('OPEN','APPEALED')
             AND (business_id = $1 OR (resource_type = 'BUSINESS' AND resource_id = $1)))::int AS "openReports",
         (SELECT count(*) FROM support_cases WHERE business_id = $1 AND status IN ('OPEN','IN_PROGRESS','WAITING'))::int AS "openSupportCases"`,
      [businessId, regionId],
    );
  }

  async listPendingVerifications(actor: Actor, regionId: string, page: { cursor?: string; limit: number }) {
    await this.access.requireRegion(actor, regionId, 'region.businesses.verify');
    return this.lifecycle.listPendingForRegion(regionId, page);
  }

  async getVerificationEvidence(actor: Actor, regionId: string, verificationId: string): Promise<VerificationDto> {
    await this.access.requireRegion(actor, regionId, 'region.businesses.verify');
    return this.lifecycle.getVerificationInRegion(regionId, verificationId);
  }

  async decideVerification(
    actor: Actor,
    regionId: string,
    businessId: string,
    input: { decision: VerificationDecision; reason: string },
  ): Promise<BusinessDto> {
    return this.db.transaction(async () => {
      const userId = await this.authorize(actor, regionId, 'region.businesses.verify', businessId);
      return this.lifecycle.decideVerification({ businessId, regionId, actorUserId: userId, decision: input.decision, reason: input.reason });
    });
  }

  async suspendBusiness(actor: Actor, regionId: string, businessId: string, reason: string): Promise<BusinessDto> {
    return this.db.transaction(async () => {
      const userId = await this.authorize(actor, regionId, 'region.businesses.suspend', businessId);
      return this.lifecycle.suspend({ businessId, regionId, actorUserId: userId, reason });
    });
  }

  async reinstateBusiness(actor: Actor, regionId: string, businessId: string, reason: string): Promise<BusinessDto> {
    return this.db.transaction(async () => {
      const userId = await this.authorize(actor, regionId, 'region.businesses.suspend', businessId);
      return this.lifecycle.reinstate({ businessId, regionId, actorUserId: userId, reason });
    });
  }

  /**
   * Region audit trail (redacted at write time by AuditService). Includes events recorded with the
   * region and events of businesses in the region that other features recorded without a region id.
   * Named cross-feature administrative read over the core audit_events table (14-SECURITY §3).
   */
  async listAudit(actor: Actor, regionId: string, page: { cursor?: string; limit: number }) {
    await this.access.requireRegion(actor, regionId, 'region.audit.read');
    const after = readCursor(page.cursor);
    const rows = await this.db.query(
      `SELECT a.id, a.action, a.resource_type, a.resource_id, a.actor_user_id, a.occurred_at, a.reason, a.detail,
              ${cursorAtSql('a.occurred_at')} AS cursor_at,
              -- Staff are named; a visitor never is.
              (SELECT u.display_name FROM users u
                WHERE u.id = a.actor_user_id
                  AND (EXISTS (SELECT 1 FROM region_memberships rm WHERE rm.user_id = u.id AND rm.region_id = $1)
                       OR EXISTS (SELECT 1 FROM business_memberships bm JOIN businesses b ON b.id = bm.business_id
                                   WHERE bm.user_id = u.id AND b.region_id = $1))) AS actor_name,
              CASE a.resource_type
                WHEN 'order' THEN (SELECT o.reference FROM orders o WHERE o.id = a.resource_id)
                WHEN 'checkout' THEN (SELECT o.reference FROM orders o WHERE o.checkout_id = a.resource_id ORDER BY o.created_at LIMIT 1)
                WHEN 'refund' THEN (SELECT o.reference FROM refunds r JOIN orders o ON o.id = r.order_id WHERE r.id = a.resource_id)
                WHEN 'payment_attempt' THEN (SELECT o.reference FROM payment_attempts p JOIN orders o ON o.checkout_id = p.checkout_id
                                              WHERE p.id = a.resource_id ORDER BY o.created_at LIMIT 1)
              END AS order_reference
         FROM audit_events a
        WHERE (a.region_id = $1 OR (a.region_id IS NULL AND a.business_id IN (SELECT id FROM businesses WHERE region_id = $1)))
          AND ($2::timestamptz IS NULL OR (a.occurred_at, a.id) < ($2::timestamptz, $3::uuid))
        ORDER BY a.occurred_at DESC, a.id DESC LIMIT $4`,
      [regionId, after?.at ?? null, after?.id ?? null, page.limit + 1],
    );
    const { rows: items, nextCursor } = pageOf(rows as Array<Row & { id: string; cursor_at: string }>, page.limit);
    return { items: items.map(toAuditDto), nextCursor };
  }
}

/** Either duty may open the regional business directory (reviewers verify, admins suspend and reinstate). */
const BUSINESS_DIRECTORY_PERMISSIONS: readonly RegionPermission[] = ['region.businesses.verify', 'region.businesses.suspend'];

const STATUS_ACTIONS: Record<string, true> = {
  'business.created': true,
  'business.verification.submitted': true,
  'business.verification.decided': true,
  'business.suspended': true,
  'business.reinstated': true,
  'business.archived': true,
};

const DECISIONS = new Set(['APPROVED', 'REJECTED', 'NEEDS_INFORMATION']);
const STATUSES = new Set<string>(['DRAFT', 'PENDING_REVIEW', 'VERIFIED', 'REJECTED', 'SUSPENDED', 'ARCHIVED']);
const asStatus = (v: unknown): BusinessStatus | undefined => (typeof v === 'string' && STATUSES.has(v) ? (v as BusinessStatus) : undefined);

function toStatusChange(r: Row): BusinessStatusChangeDto | null {
  const detail = (r.detail ?? {}) as Record<string, unknown>;
  const at = new Date(r.occurred_at).toISOString();
  const withReason = (c: BusinessStatusChangeDto): BusinessStatusChangeDto => (r.reason ? { ...c, reason: String(r.reason) } : c);
  switch (r.action) {
    case 'business.created':
      return { event: 'CREATED', toStatus: 'DRAFT', at };
    case 'business.verification.submitted': {
      const c: BusinessStatusChangeDto = { event: 'SUBMITTED', toStatus: 'PENDING_REVIEW', at, verificationId: r.resource_id };
      const from = asStatus(detail.fromStatus);
      return from ? { ...c, fromStatus: from } : c;
    }
    case 'business.verification.decided': {
      const to = asStatus(detail.toStatus);
      if (!to || typeof detail.decision !== 'string' || !DECISIONS.has(detail.decision)) return null;
      const c: BusinessStatusChangeDto = { event: detail.decision as BusinessStatusChangeDto['event'], toStatus: to, at, verificationId: r.resource_id };
      return withReason({ ...c, fromStatus: asStatus(detail.fromStatus) ?? 'PENDING_REVIEW' });
    }
    case 'business.suspended':
      return withReason({ event: 'SUSPENDED', fromStatus: 'VERIFIED', toStatus: 'SUSPENDED', at });
    case 'business.reinstated': {
      const c: BusinessStatusChangeDto = { event: 'REINSTATED', fromStatus: 'SUSPENDED', toStatus: 'VERIFIED', at };
      return withReason(typeof detail.verificationId === 'string' ? { ...c, verificationId: detail.verificationId } : c);
    }
    case 'business.archived': {
      const from = asStatus(detail.fromStatus);
      return withReason({ event: 'ARCHIVED', ...(from ? { fromStatus: from } : {}), toStatus: 'ARCHIVED', at });
    }
    default:
      return null;
  }
}

function toAuditDto(r: Row): AuditEventDto {
  const dto: AuditEventDto = {
    id: r.id,
    action: r.action,
    resourceType: r.resource_type,
    occurredAt: new Date(r.occurred_at).toISOString(),
    detail: (r.detail ?? {}) as Record<string, unknown>,
  };
  if (r.resource_id) dto.resourceId = r.resource_id;
  if (r.actor_user_id) dto.actorId = r.actor_user_id;
  if (r.actor_name) dto.actorName = r.actor_name;
  if (r.order_reference) dto.orderReference = r.order_reference;
  if (r.reason) dto.reason = r.reason;
  return dto;
}
