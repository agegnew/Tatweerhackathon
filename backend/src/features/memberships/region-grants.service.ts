import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { cursorAtSql, pageOf, readCursor } from './keyset';
import { effectiveRegionPermissions, REGION_PERMISSIONS, REGION_ROLE_DEFAULTS, RegionPermission, RegionRole } from './permissions';

/** OpenAPI RegionGrant. `permissions` is the effective set the grant authorizes (role defaults + explicit grants). */
export interface RegionGrantDto {
  userId: string;
  role: RegionRole;
  permissions: string[];
  reason: string;
}

export interface AssignRegionGrantInput {
  regionId: string;
  actorUserId: string;
  userId: string;
  role: RegionRole;
  permissions: string[];
  reason: string;
}

/** Shown for grants created before reasons were recorded (seeds, earlier fixtures). */
const UNRECORDED_REASON = 'Assigned before grant reasons were recorded';

/**
 * Regional administrator grants (BE-004/BE-035, 03-ROLES-AND-PERMISSIONS §5 "Manage admin region assignments").
 * Owns the writes to `region_memberships`; authorization (platform.identity.manage + recent authentication) and the
 * region's existence are checked by the caller. Rules:
 *  - permissions come only from the region catalog (unknown names → 400); role defaults are implied, only the extra
 *    grants are stored;
 *  - no self-escalation: an operator cannot grant regional authority to themselves (403 SELF_GRANT_FORBIDDEN);
 *  - only an ACTIVE account with a verified identity can receive authority (422 OPERATOR_NOT_VERIFIED);
 *  - assigning again replaces the grant (role/permissions/reason) and reactivates a revoked one;
 *  - revocation is immediate: AccessService re-reads ACTIVE rows on every request, so the next regional call of the
 *    revoked operator is refused. Revoking an already revoked grant is an idempotent no-op (no second audit row).
 * Every change is audited with actor, reason, region and before/after.
 *
 * Documented read-only cross-feature read (guide §3 rule 2): `users`/`user_identities` to verify the grantee.
 */
@Injectable()
export class RegionGrantsService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  /** ACTIVE grants of a region, oldest first, keyset-paginated. */
  async list(regionId: string, page: { cursor?: string; limit: number }): Promise<{ items: RegionGrantDto[]; nextCursor: string | null }> {
    const after = readCursor(page.cursor);
    const rows = await this.db.query<Row & { id: string; cursor_at: string }>(
      `SELECT id, user_id, role, permissions, reason, ${cursorAtSql('created_at')} AS cursor_at
         FROM region_memberships
        WHERE region_id = $1 AND status = 'ACTIVE'
          AND ($2::timestamptz IS NULL OR (created_at, id) > ($2::timestamptz, $3::uuid))
        ORDER BY created_at, id LIMIT $4`,
      [regionId, after?.at ?? null, after?.id ?? null, page.limit + 1],
    );
    const { rows: items, nextCursor } = pageOf(rows, page.limit);
    return { items: items.map(toRegionGrantDto), nextCursor };
  }

  /** assignRegionalGrant — must run inside the caller's (idempotency) transaction. */
  async assign(input: AssignRegionGrantInput): Promise<RegionGrantDto> {
    if (!this.db.inTransaction()) throw new Error('assign must run inside a transaction');
    if (input.userId === input.actorUserId) {
      throw Errors.forbidden('You cannot grant regional authority to yourself; another identity administrator must do it', 'SELF_GRANT_FORBIDDEN');
    }
    const unknown = input.permissions.filter((p) => !(REGION_PERMISSIONS as readonly string[]).includes(p));
    if (unknown.length) {
      throw Errors.validation('Unknown permission names', unknown.map((p) => ({ field: 'permissions', code: 'unknown_permission', permission: p })));
    }
    const target = await this.db.maybeOne<{ status: string; verified: boolean }>(
      `SELECT u.status, EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = u.id AND i.verified_at IS NOT NULL) AS verified
         FROM users u WHERE u.id = $1`,
      [input.userId],
    );
    if (!target) throw Errors.notFound('User not found');
    if (target.status !== 'ACTIVE' || !target.verified) {
      throw Errors.unprocessable('OPERATOR_NOT_VERIFIED', 'Regional authority can only be granted to an active account with a verified identity');
    }
    const explicit = [...new Set(input.permissions)].filter((p) => !REGION_ROLE_DEFAULTS[input.role].has(p as RegionPermission)).sort();
    const before = await this.db.maybeOne(`SELECT * FROM region_memberships WHERE region_id = $1 AND user_id = $2 FOR UPDATE`, [
      input.regionId,
      input.userId,
    ]);
    const row = await this.db.one(
      `INSERT INTO region_memberships(region_id, user_id, role, permissions, status, reason, granted_by)
       VALUES ($1,$2,$3,$4,'ACTIVE',$5,$6)
       ON CONFLICT (region_id, user_id) DO UPDATE
         SET role = EXCLUDED.role, permissions = EXCLUDED.permissions, status = 'ACTIVE', reason = EXCLUDED.reason,
             granted_by = EXCLUDED.granted_by, revoked_at = NULL, revoked_by = NULL, revoke_reason = NULL, updated_at = now()
       RETURNING *`,
      [input.regionId, input.userId, input.role, explicit, input.reason, input.actorUserId],
    );
    await this.audit.record({
      action: before?.status === 'ACTIVE' ? 'region_grant.changed' : 'region_grant.assigned',
      resourceType: 'region_membership',
      resourceId: row.id,
      actorUserId: input.actorUserId,
      regionId: input.regionId,
      reason: input.reason,
      detail: { targetUserId: input.userId, before: before ? summarize(before) : null, after: summarize(row) },
    });
    return toRegionGrantDto(row);
  }

  /** revokeRegionalGrant — must run inside a transaction. 404 when the user never held a grant in the region. */
  async revoke(input: { regionId: string; actorUserId: string; userId: string; reason: string }): Promise<{ grantId: string; revoked: boolean }> {
    if (!this.db.inTransaction()) throw new Error('revoke must run inside a transaction');
    const before = await this.db.maybeOne(`SELECT * FROM region_memberships WHERE region_id = $1 AND user_id = $2 FOR UPDATE`, [
      input.regionId,
      input.userId,
    ]);
    if (!before) throw Errors.notFound('Regional grant not found');
    if (before.status !== 'ACTIVE') return { grantId: before.id, revoked: false };
    const row = await this.db.one(
      `UPDATE region_memberships SET status = 'REVOKED', revoked_at = now(), revoked_by = $2, revoke_reason = $3, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [before.id, input.actorUserId, input.reason],
    );
    await this.audit.record({
      action: 'region_grant.revoked',
      resourceType: 'region_membership',
      resourceId: row.id,
      actorUserId: input.actorUserId,
      regionId: input.regionId,
      reason: input.reason,
      detail: { targetUserId: input.userId, before: summarize(before), after: summarize(row) },
    });
    return { grantId: row.id, revoked: true };
  }
}

function summarize(r: Row) {
  return { role: r.role, permissions: [...(r.permissions ?? [])].sort(), status: r.status };
}

export function toRegionGrantDto(r: Row): RegionGrantDto {
  return {
    userId: r.user_id,
    role: r.role,
    permissions: [...effectiveRegionPermissions(r.role, r.permissions ?? [])].sort(),
    reason: String(r.reason ?? UNRECORDED_REASON).slice(0, 1000),
  };
}
