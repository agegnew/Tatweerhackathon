import { Injectable } from '@nestjs/common';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { Actor } from '../../core/security/actor';
import { BusinessDto, VerificationDto } from '../businesses/business.dto';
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
              ${cursorAtSql('a.occurred_at')} AS cursor_at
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
  if (r.reason) dto.reason = r.reason;
  return dto;
}
