import { Injectable } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { Actor, requireUserId } from '../../core/security/actor';
import {
  BusinessPermission,
  BusinessRole,
  effectiveBusinessPermissions,
  effectiveRegionPermissions,
  PLATFORM_ROLE_PERMISSIONS,
  PlatformPermission,
  RegionPermission,
  RegionRole,
} from './permissions';

export type BusinessStatus = 'DRAFT' | 'PENDING_REVIEW' | 'VERIFIED' | 'REJECTED' | 'SUSPENDED' | 'ARCHIVED';

export interface BusinessAccess {
  userId: string;
  businessId: string;
  regionId: string;
  businessStatus: BusinessStatus;
  membershipId: string;
  role: BusinessRole;
  permissions: Set<BusinessPermission>;
  allBranches: boolean;
  branchIds: string[];
}

export interface RegionAccess {
  userId: string;
  regionId: string;
  role: RegionRole;
  permissions: Set<RegionPermission>;
}

/**
 * Scoped authorization (BE-004, 03-ROLES-AND-PERMISSIONS §1). Every decision re-reads active membership
 * rows, so revocation takes effect on the next request. Non-members get 404 (resource invisibility);
 * members lacking a permission get 403. Feature services must still scope their own queries by the
 * returned businessId/branch and check resource state.
 */
@Injectable()
export class AccessService {
  constructor(private readonly db: Db) {}

  async requireBusiness(
    actor: Actor,
    businessId: string,
    permission: BusinessPermission,
    opts: { branchId?: string } = {},
  ): Promise<BusinessAccess> {
    const access = await this.loadBusinessAccess(requireUserId(actor), businessId);
    if (!access) throw Errors.notFound();
    if (!access.permissions.has(permission)) throw Errors.forbidden();
    if (opts.branchId) await this.requireBranchInScope(access, opts.branchId);
    return access;
  }

  /** Non-throwing variant used when an operation accepts several kinds of caller (e.g. payer or merchant). */
  async businessPermission(actor: Actor, businessId: string, permission: BusinessPermission): Promise<BusinessAccess | null> {
    if (!actor.user) return null;
    const access = await this.loadBusinessAccess(actor.user.id, businessId);
    return access && access.permissions.has(permission) ? access : null;
  }

  /** Verifies that the branch belongs to the business (404 otherwise) and is covered by the membership (403). */
  async requireBranchInScope(access: BusinessAccess, branchId: string): Promise<void> {
    const branch = await this.db.maybeOne(`SELECT id FROM branches WHERE id = $1 AND business_id = $2`, [branchId, access.businessId]);
    if (!branch) throw Errors.notFound('Branch not found');
    if (!this.coversBranch(access, branchId)) throw Errors.forbidden('Your membership does not cover this branch');
  }

  coversBranch(access: BusinessAccess, branchId: string | null | undefined): boolean {
    if (access.allBranches || access.role === 'OWNER') return true;
    return !!branchId && access.branchIds.includes(branchId);
  }

  /** New sales, listings and publications require a VERIFIED business (BR-008). */
  requireOperational(access: { businessStatus: BusinessStatus }): void {
    if (access.businessStatus !== 'VERIFIED') {
      throw Errors.unprocessable('BUSINESS_NOT_OPERATIONAL', 'The business must be verified and active to perform this action');
    }
  }

  async loadBusinessAccess(userId: string, businessId: string): Promise<BusinessAccess | null> {
    if (!isUuid(businessId)) return null;
    const row = await this.db.maybeOne(
      `SELECT b.id AS business_id, b.region_id, b.status AS business_status,
              m.id AS membership_id, m.role, m.permissions, m.all_branches,
              COALESCE(array_agg(mb.branch_id) FILTER (WHERE mb.branch_id IS NOT NULL), '{}') AS branch_ids
         FROM businesses b
         JOIN business_memberships m ON m.business_id = b.id AND m.user_id = $1 AND m.status = 'ACTIVE'
         LEFT JOIN membership_branches mb ON mb.membership_id = m.id
        WHERE b.id = $2
        GROUP BY b.id, m.id`,
      [userId, businessId],
    );
    if (!row) return null;
    return {
      userId,
      businessId: row.business_id,
      regionId: row.region_id,
      businessStatus: row.business_status,
      membershipId: row.membership_id,
      role: row.role,
      permissions: effectiveBusinessPermissions(row.role, row.permissions ?? []),
      allBranches: row.role === 'OWNER' || row.all_branches,
      branchIds: row.branch_ids ?? [],
    };
  }

  async requireRegion(actor: Actor, regionId: string, permission: RegionPermission): Promise<RegionAccess> {
    const userId = requireUserId(actor);
    const access = await this.loadRegionAccess(userId, regionId);
    if (!access) throw Errors.notFound();
    if (!access.permissions.has(permission)) throw Errors.forbidden();
    return access;
  }

  /** Like requireRegion, for reads open to several duties: the member needs at least one of `permissions`. */
  async requireRegionAny(actor: Actor, regionId: string, permissions: readonly RegionPermission[]): Promise<RegionAccess> {
    const userId = requireUserId(actor);
    const access = await this.loadRegionAccess(userId, regionId);
    if (!access) throw Errors.notFound();
    if (!permissions.some((p) => access.permissions.has(p))) throw Errors.forbidden();
    return access;
  }

  async loadRegionAccess(userId: string, regionId: string): Promise<RegionAccess | null> {
    if (!isUuid(regionId)) return null;
    const row = await this.db.maybeOne(
      `SELECT rm.role, rm.permissions FROM region_memberships rm JOIN regions r ON r.id = rm.region_id
        WHERE rm.user_id = $1 AND rm.region_id = $2 AND rm.status = 'ACTIVE'`,
      [userId, regionId],
    );
    if (!row) return null;
    return { userId, regionId, role: row.role, permissions: effectiveRegionPermissions(row.role, row.permissions ?? []) };
  }

  async platformPermissions(userId: string): Promise<Set<PlatformPermission>> {
    const rows = await this.db.query<{ role: string }>(
      `SELECT role FROM platform_roles WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
    return new Set(rows.flatMap((r) => PLATFORM_ROLE_PERMISSIONS[r.role] ?? []));
  }

  async requirePlatform(actor: Actor, permission: PlatformPermission): Promise<string> {
    const userId = requireUserId(actor);
    if (!(await this.platformPermissions(userId)).has(permission)) throw Errors.forbidden();
    return userId;
  }

  /** Businesses the user belongs to (any role) — used for self-interest conflict checks (03 §5). */
  async affiliatedBusinessIds(userId: string): Promise<string[]> {
    const rows = await this.db.query<{ business_id: string }>(
      `SELECT business_id FROM business_memberships WHERE user_id = $1 AND status = 'ACTIVE'
       UNION SELECT id FROM businesses WHERE owner_user_id = $1`,
      [userId],
    );
    return rows.map((r) => r.business_id);
  }

  /** GET /me/memberships projection (AccessContext). */
  async describeAccess(userId: string) {
    const businesses = await this.db.query(
      `SELECT m.id, m.business_id, m.user_id, m.role, m.permissions, m.all_branches, m.status,
              COALESCE(array_agg(mb.branch_id) FILTER (WHERE mb.branch_id IS NOT NULL), '{}') AS branch_ids
         FROM business_memberships m LEFT JOIN membership_branches mb ON mb.membership_id = m.id
        WHERE m.user_id = $1 AND m.status = 'ACTIVE'
        GROUP BY m.id ORDER BY m.created_at`,
      [userId],
    );
    const regions = await this.db.query(
      `SELECT region_id, role, permissions FROM region_memberships WHERE user_id = $1 AND status = 'ACTIVE' ORDER BY created_at`,
      [userId],
    );
    return {
      businessMemberships: businesses.map((m) => ({
        id: m.id,
        businessId: m.business_id,
        userId: m.user_id,
        role: m.role,
        permissions: [...effectiveBusinessPermissions(m.role, m.permissions ?? [])].sort(),
        branchIds: m.branch_ids ?? [],
        allBranches: m.role === 'OWNER' || m.all_branches,
        status: m.status,
      })),
      regionMemberships: regions.map((r) => ({
        regionId: r.region_id,
        role: r.role,
        permissions: [...effectiveRegionPermissions(r.role, r.permissions ?? [])].sort(),
      })),
      platformPermissions: [...(await this.platformPermissions(userId))].sort(),
    };
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}
