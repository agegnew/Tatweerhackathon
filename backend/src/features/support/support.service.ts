import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { assertVersion } from '../../core/http/etag';
import { Errors } from '../../core/http/errors';
import { Actor, requireUserId } from '../../core/security/actor';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { AccessService } from '../memberships/access.service';
import { cursorAtSql, pageOf, readCursor } from '../memberships/keyset';
import { OrdersService } from '../orders/orders.service';
import { triagePreview } from './support-text';

export const CASE_STATUSES = ['OPEN', 'IN_PROGRESS', 'WAITING', 'RESOLVED', 'CLOSED'] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

/** Opening abuse control: cases per user per hour (an abuse limit, not authorization). */
export const OPEN_LIMIT_PER_HOUR = 10;

/** SupportCase (OpenAPI, additionalProperties: false). Optional fields are omitted rather than null. */
export interface SupportCaseDto {
  id: string;
  businessId?: string;
  orderId?: string;
  kind: string;
  description: string;
  status: CaseStatus;
  resolution?: string;
}

export interface Versioned<T> {
  data: T;
  version: number;
}

export interface OpenCaseInput {
  businessId?: string;
  orderId?: string;
  kind: string;
  description: string;
}

export interface UpdateCaseInput {
  assignedTo?: string;
  status: CaseStatus;
  resolution?: string;
}

interface Subject {
  regionId: string;
  businessId: string;
  orderId: string | null;
}

/**
 * Allowed status changes. CLOSED is terminal; RESOLVED can only be closed or reopened (IN_PROGRESS).
 * A same-status update (reassignment) is allowed while the case is still being worked.
 */
const TRANSITIONS: Record<CaseStatus, ReadonlySet<CaseStatus>> = {
  OPEN: new Set<CaseStatus>(['OPEN', 'IN_PROGRESS', 'WAITING', 'RESOLVED', 'CLOSED']),
  IN_PROGRESS: new Set<CaseStatus>(['OPEN', 'IN_PROGRESS', 'WAITING', 'RESOLVED', 'CLOSED']),
  WAITING: new Set<CaseStatus>(['OPEN', 'IN_PROGRESS', 'WAITING', 'RESOLVED', 'CLOSED']),
  RESOLVED: new Set<CaseStatus>(['IN_PROGRESS', 'CLOSED']),
  CLOSED: new Set<CaseStatus>(),
};

export function canTransition(from: CaseStatus, to: CaseStatus): boolean {
  return TRANSITIONS[from].has(to);
}

const isTerminal = (s: CaseStatus) => s === 'RESOLVED' || s === 'CLOSED';

function toDto(r: Row): SupportCaseDto {
  const dto: SupportCaseDto = { id: r.id, kind: r.kind, description: r.description, status: r.status };
  if (r.business_id) dto.businessId = r.business_id;
  if (r.order_id) dto.orderId = r.order_id;
  if (r.resolution) dto.resolution = r.resolution;
  return dto;
}

/**
 * Support cases (BE-035 support part, RQ-038; 03 §5, 14-SECURITY §3/§8/§9). Owns support_cases.
 *
 * - Opening: an authenticated user who is actually related to the subject — the customer of the order, a
 *   member of the order's business with `orders.read` covering its branch, or (business-only case) an active
 *   member of that business. Anything else, including a forged or mismatched id, is a non-disclosing 404.
 *   The region is always derived from the subject. Opening is rate limited per user.
 * - Reading: the opener, or staff holding `region.support.read` in the case's region (purpose-bound and
 *   audited as `support_case.accessed`). Everyone else gets 404, so case existence is never disclosed.
 * - Regional queue: `region.support.read`; active (non-CLOSED) cases, oldest first, with a minimized
 *   description (contacts masked, clipped).
 * - Updates: `region.support.manage`, optional If-Match (412 when stale), a transition table, a resolution
 *   reason to resolve/close, audit. A party to the case (its opener or anyone affiliated with its business)
 *   may only hand it to an independent operator; resolving, changing status or self-assignment is 403.
 *
 * Support records a resolution; it never writes orders, payments, refunds or stamps (corrections to money go
 * through their own audited features with this case as the reference).
 */
@Injectable()
export class SupportService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly orders: OrdersService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiter,
  ) {}

  async open(actor: Actor, input: OpenCaseInput): Promise<Versioned<SupportCaseDto>> {
    const userId = requireUserId(actor);
    this.limiter.consume('support-case-open', userId, OPEN_LIMIT_PER_HOUR, 3600);
    return this.db.transaction(async () => {
      const subject = await this.resolveSubject(actor, userId, input);
      const row = await this.db.one(
        `INSERT INTO support_cases(region_id, business_id, order_id, opened_by, kind, status, description)
         VALUES ($1,$2,$3,$4,$5,'OPEN',$6) RETURNING *`,
        [subject.regionId, subject.businessId, subject.orderId, userId, input.kind, input.description],
      );
      await this.audit.record({
        action: 'support_case.opened',
        resourceType: 'support_case',
        resourceId: row.id,
        actorUserId: userId,
        businessId: subject.businessId,
        regionId: subject.regionId,
        detail: { kind: input.kind, subjectType: subject.orderId ? 'ORDER' : 'BUSINESS', orderId: subject.orderId },
      });
      return { data: toDto(row), version: row.version };
    });
  }

  async get(actor: Actor, caseId: string): Promise<Versioned<SupportCaseDto>> {
    const userId = requireUserId(actor);
    const row = await this.db.maybeOne(`SELECT * FROM support_cases WHERE id = $1`, [caseId]);
    if (!row) throw Errors.notFound('Support case not found');
    if (row.opened_by !== userId) {
      const region = await this.access.loadRegionAccess(userId, row.region_id);
      if (!region || !region.permissions.has('region.support.read')) throw Errors.notFound('Support case not found');
      await this.audit.record({
        action: 'support_case.accessed',
        resourceType: 'support_case',
        resourceId: row.id,
        actorUserId: userId,
        businessId: row.business_id,
        regionId: row.region_id,
        detail: { status: row.status },
      });
    }
    return { data: toDto(row), version: row.version };
  }

  async listRegional(actor: Actor, regionId: string, page: { cursor?: string; limit: number }) {
    await this.access.requireRegion(actor, regionId, 'region.support.read');
    const after = readCursor(page.cursor);
    const rows = await this.db.query(
      `SELECT c.id, c.business_id, c.order_id, c.kind, c.description, c.status, c.resolution,
              ${cursorAtSql('c.created_at')} AS cursor_at
         FROM support_cases c
        WHERE c.region_id = $1 AND c.status <> 'CLOSED'
          AND ($2::timestamptz IS NULL OR (c.created_at, c.id) > ($2::timestamptz, $3::uuid))
        ORDER BY c.created_at, c.id LIMIT $4`,
      [regionId, after?.at ?? null, after?.id ?? null, page.limit + 1],
    );
    const { rows: items, nextCursor } = pageOf(rows as Array<Row & { id: string; cursor_at: string }>, page.limit);
    return {
      items: items.map((r) => {
        const dto = toDto(r);
        dto.description = triagePreview(dto.description);
        if (dto.resolution) dto.resolution = triagePreview(dto.resolution);
        return dto;
      }),
      nextCursor,
    };
  }

  async update(
    actor: Actor,
    regionId: string,
    caseId: string,
    expectedVersion: number | undefined,
    input: UpdateCaseInput,
  ): Promise<Versioned<SupportCaseDto>> {
    return this.db.transaction(async () => {
      const region = await this.access.requireRegion(actor, regionId, 'region.support.manage');
      const staff = region.userId;
      const row = await this.db.maybeOne(`SELECT * FROM support_cases WHERE id = $1 AND region_id = $2 FOR UPDATE`, [caseId, regionId]);
      if (!row) throw Errors.notFound('Support case not found');
      assertVersion(expectedVersion, row.version);

      const from = row.status as CaseStatus;
      const to = input.status;
      if (await this.isParty(staff, row)) {
        if (to !== from || input.resolution !== undefined || input.assignedTo === staff) {
          throw Errors.forbidden('You are a party to this case; assign it to an independent support operator', 'CONFLICT_OF_INTEREST');
        }
      }
      if (!canTransition(from, to)) {
        throw Errors.conflict('INVALID_STATE_TRANSITION', `A ${from} support case cannot move to ${to}`);
      }

      let resolution: string | null;
      if (isTerminal(to)) {
        resolution = input.resolution ?? (from === 'RESOLVED' ? row.resolution : null);
        if (!resolution) {
          throw Errors.validation('A resolution reason is required to resolve or close a case', [
            { field: 'resolution', code: 'required', message: 'Required when status is RESOLVED or CLOSED' },
          ]);
        }
      } else {
        if (input.resolution !== undefined) {
          throw Errors.validation('A resolution is recorded only when resolving or closing a case', [
            { field: 'resolution', code: 'not_allowed', message: 'Only with status RESOLVED or CLOSED' },
          ]);
        }
        // Reopening clears the previous resolution; it stays in the audit trail.
        resolution = null;
      }

      const assignee = input.assignedTo ?? row.assigned_to ?? null;
      if (input.assignedTo !== undefined && input.assignedTo !== row.assigned_to) await this.requireAssignee(row, input.assignedTo);

      const unchanged = to === from && assignee === (row.assigned_to ?? null) && resolution === (row.resolution ?? null);
      if (unchanged) return { data: toDto(row), version: row.version };

      const updated = await this.db.one(
        `UPDATE support_cases SET status = $2, assigned_to = $3, resolution = $4, version = version + 1, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [caseId, to, assignee, resolution],
      );
      await this.audit.record({
        action: auditAction(from, to),
        resourceType: 'support_case',
        resourceId: caseId,
        actorUserId: staff,
        businessId: row.business_id,
        regionId,
        reason: isTerminal(to) ? resolution : null,
        detail: {
          fromStatus: from,
          toStatus: to,
          fromAssignee: row.assigned_to ?? null,
          toAssignee: assignee,
          orderId: row.order_id ?? null,
          version: updated.version,
        },
      });
      return { data: toDto(updated), version: updated.version };
    });
  }

  // ------------------------------------------------------------------------------------------ internals

  /**
   * Resolves the subject the caller is related to. The same 404 is returned for a missing, forged,
   * mismatched or unrelated subject so the response never confirms that someone else's order exists.
   */
  private async resolveSubject(actor: Actor, userId: string, input: OpenCaseInput): Promise<Subject> {
    const notFound = () => Errors.notFound('Order or business not found');
    if (input.orderId) {
      const order = (await this.orders.getOrderRecord(input.orderId))?.order;
      if (!order) throw notFound();
      if (input.businessId && input.businessId !== order.business_id) throw notFound();
      const subject = { regionId: order.region_id, businessId: order.business_id, orderId: order.id };
      if (order.customer_user_id === userId) return subject;
      const merchant = await this.access.businessPermission(actor, order.business_id, 'orders.read');
      if (merchant && this.access.coversBranch(merchant, order.branch_id)) return subject;
      throw notFound();
    }
    if (!input.businessId) throw Errors.validation('businessId or orderId is required', [{ field: 'orderId', code: 'required' }]);
    const member = await this.access.loadBusinessAccess(userId, input.businessId);
    if (!member) throw notFound();
    return { regionId: member.regionId, businessId: member.businessId, orderId: null };
  }

  /** The opener and anyone affiliated with the case's business are parties (03 §5 self-interest rule). */
  private async isParty(userId: string, row: Row): Promise<boolean> {
    if (row.opened_by === userId) return true;
    return !!row.business_id && (await this.access.affiliatedBusinessIds(userId)).includes(row.business_id);
  }

  /** An assignee must be an independent support operator of the case's region. */
  private async requireAssignee(row: Row, assigneeId: string): Promise<void> {
    const region = await this.access.loadRegionAccess(assigneeId, row.region_id);
    if (!region || !region.permissions.has('region.support.manage')) {
      throw Errors.unprocessable('INVALID_ASSIGNEE', 'The assignee must be a support operator of this region');
    }
    if (await this.isParty(assigneeId, row)) {
      throw Errors.unprocessable('ASSIGNEE_CONFLICT_OF_INTEREST', 'The assignee is a party to this case; choose an independent operator');
    }
  }
}

function auditAction(from: CaseStatus, to: CaseStatus): string {
  if (to === 'RESOLVED') return 'support_case.resolved';
  if (to === 'CLOSED') return 'support_case.closed';
  if (from === 'RESOLVED') return 'support_case.reopened';
  return 'support_case.updated';
}
