import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { Actor, requireUserId } from '../../core/security/actor';
import { AccessService } from '../memberships/access.service';
import { PlatformPermission, RegionRole } from '../memberships/permissions';
import { RegionGrantDto, RegionGrantsService } from '../memberships/region-grants.service';
import { RegionDto, RegionInput, RegionsService } from '../regions/regions.service';

/**
 * Platform administration (03-ROLES-AND-PERMISSIONS §5 "Platform admin"; BE-004/BE-035): regions and regional
 * admin grants. Authority comes only from active `platform_roles` (PLATFORM_ADMIN: regions + identity;
 * SECURITY_OPERATOR: identity), re-read on every operation, so a revoked platform role stops working at once.
 *
 * Denial semantics mirror the region-scoped admin routes: a signed-in user with no platform authority at all does
 * not see the platform scope (404 NOT_FOUND, like a non-member of a region); a platform operator lacking the specific
 * permission gets 403 PERMISSION_DENIED (like a region member lacking a permission); an unknown region is 404.
 * Mutations additionally need recent authentication (controller) and are audited with actor and reason.
 */
@Injectable()
export class PlatformAdminService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly regions: RegionsService,
    private readonly grants: RegionGrantsService,
    private readonly audit: AuditService,
  ) {}

  /** createRegion — platform.regions.manage. */
  async createRegion(actor: Actor, input: RegionInput): Promise<RegionDto> {
    const userId = await this.authorize(actor, 'platform.regions.manage');
    return this.db.transaction(async () => {
      const region = await this.regions.create(input);
      await this.audit.record({
        action: 'region.created',
        resourceType: 'region',
        resourceId: region.id,
        actorUserId: userId,
        regionId: region.id,
        detail: { slug: region.slug, timezone: region.timezone, currency: region.currency },
      });
      return region;
    });
  }

  /** listRegionalGrants — platform.identity.manage. */
  async listGrants(actor: Actor, regionId: string, page: { cursor?: string; limit: number }) {
    await this.authorize(actor, 'platform.identity.manage');
    await this.requireRegion(regionId);
    return this.grants.list(regionId, page);
  }

  /** assignRegionalGrant — platform.identity.manage; runs in the idempotency transaction. */
  async assignGrant(
    actor: Actor,
    regionId: string,
    input: { userId: string; role: RegionRole; permissions: string[]; reason: string },
  ): Promise<RegionGrantDto> {
    const actorUserId = await this.authorize(actor, 'platform.identity.manage');
    return this.db.transaction(async () => {
      await this.requireRegion(regionId);
      return this.grants.assign({ regionId, actorUserId, ...input });
    });
  }

  /** revokeRegionalGrant — platform.identity.manage; effective on the revoked operator's next request. */
  async revokeGrant(actor: Actor, regionId: string, userId: string, reason: string): Promise<{ accepted: true; reference: string }> {
    const actorUserId = await this.authorize(actor, 'platform.identity.manage');
    return this.db.transaction(async () => {
      await this.requireRegion(regionId);
      const { grantId } = await this.grants.revoke({ regionId, actorUserId, userId, reason });
      return { accepted: true as const, reference: grantId };
    });
  }

  private async authorize(actor: Actor, permission: PlatformPermission): Promise<string> {
    const userId = requireUserId(actor);
    const held = await this.access.platformPermissions(userId);
    if (held.has(permission)) return userId;
    if (held.size === 0) throw Errors.notFound();
    throw Errors.forbidden();
  }

  private async requireRegion(regionId: string): Promise<void> {
    if (!(await this.regions.exists(regionId))) throw Errors.notFound('Region not found');
  }
}
