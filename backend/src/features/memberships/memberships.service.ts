import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { Actor } from '../../core/security/actor';
import { AccessService } from './access.service';
import { contactHint } from './contact-hint';
import { assertGrantAllowed, EmployeeRole } from './grants';
import { cursorAtSql, pageOf, readCursor } from './keyset';
import { BusinessPermission, BusinessRole, effectiveBusinessPermissions, ROLE_GRANTABLE } from './permissions';

export interface MembershipDto {
  id: string;
  businessId: string;
  userId: string;
  role: BusinessRole;
  permissions: string[];
  branchIds: string[];
  allBranches: boolean;
  status: 'ACTIVE' | 'REVOKED';
  /**
   * Who the member is, for team screens (`memberships.read` callers and the member themselves): the chosen display
   * name and a masked contact (`ca•••@example.invalid`, `+97150•••4567`). Never the full phone number or email.
   */
  member?: { displayName: string; contactHint: string | null };
}

export interface MembershipPatch {
  permissions?: string[];
  branchIds?: string[];
  allBranches?: boolean;
  status?: 'ACTIVE' | 'REVOKED';
  role?: EmployeeRole;
}

/**
 * Membership row plus the member's display name and ONE verified contact (email preferred) for the masked hint.
 * `users`/`user_identities` are read read-only (owned by users/auth) and only ever leave masked.
 */
const MEMBERSHIP_SELECT = `
  SELECT m.id, m.business_id, m.user_id, m.role, m.permissions, m.all_branches, m.status, ${cursorAtSql('m.created_at')} AS cursor_at,
         COALESCE((SELECT array_agg(mb.branch_id ORDER BY mb.branch_id) FROM membership_branches mb WHERE mb.membership_id = m.id), '{}') AS branch_ids,
         mu.display_name AS member_display_name, mi.kind AS member_contact_kind, mi.normalized_identifier AS member_contact
    FROM business_memberships m
    LEFT JOIN users mu ON mu.id = m.user_id
    LEFT JOIN LATERAL (
      SELECT ui.kind, ui.normalized_identifier FROM user_identities ui
       WHERE ui.user_id = m.user_id ORDER BY (ui.kind = 'EMAIL') DESC, ui.verified_at DESC LIMIT 1
    ) mi ON true`;

export function toMembershipDto(m: Row): MembershipDto {
  const role = m.role as BusinessRole;
  return {
    id: m.id,
    businessId: m.business_id,
    userId: m.user_id,
    role,
    permissions: [...effectiveBusinessPermissions(role, m.permissions ?? [])].sort(),
    branchIds: role === 'OWNER' || m.all_branches ? [] : (m.branch_ids ?? []),
    allBranches: role === 'OWNER' || m.all_branches,
    status: m.status,
    ...('member_display_name' in m
      ? {
          member: {
            displayName: String(m.member_display_name ?? '').slice(0, 120),
            contactHint: contactHint(m.member_contact_kind, m.member_contact),
          },
        }
      : {}),
  };
}

/**
 * Owns business_memberships and membership_branches (BE-004). Every change is authorized through
 * AccessService, validated by the delegation rules in grants.ts and recorded in the audit log.
 * Ownership is never assigned or removed here: the owner row is created with the business and an
 * owner transfer is a separate workflow (11 §4).
 */
@Injectable()
export class MembershipsService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  /** Creates the accountable OWNER membership; must run in the business-creation transaction. */
  async createOwnerMembership(businessId: string, userId: string): Promise<string> {
    const row = await this.db.one<{ id: string }>(
      `INSERT INTO business_memberships(business_id, user_id, role, all_branches) VALUES ($1,$2,'OWNER', true) RETURNING id`,
      [businessId, userId],
    );
    return row.id;
  }

  async list(actor: Actor, businessId: string, page: { cursor?: string; limit: number }) {
    await this.access.requireBusiness(actor, businessId, 'memberships.read');
    const after = readCursor(page.cursor);
    const rows = await this.db.query(
      `${MEMBERSHIP_SELECT}
        WHERE m.business_id = $1 AND ($2::timestamptz IS NULL OR (m.created_at, m.id) > ($2::timestamptz, $3::uuid))
        ORDER BY m.created_at, m.id LIMIT $4`,
      [businessId, after?.at ?? null, after?.id ?? null, page.limit + 1],
    );
    const { rows: items, nextCursor } = pageOf(rows as Array<Row & { id: string; cursor_at: string }>, page.limit);
    return { items: items.map(toMembershipDto), nextCursor };
  }

  async getDto(membershipId: string): Promise<MembershipDto> {
    return toMembershipDto(await this.db.one(`${MEMBERSHIP_SELECT} WHERE m.id = $1`, [membershipId]));
  }

  /** Branch ids that do not belong to the business (hostile foreign ids are rejected, 11 §4). */
  async foreignBranchIds(businessId: string, branchIds: string[]): Promise<string[]> {
    if (!branchIds.length) return [];
    const rows = await this.db.query<{ id: string }>(`SELECT id FROM branches WHERE business_id = $1 AND id = ANY($2::uuid[])`, [
      businessId,
      branchIds,
    ]);
    const own = new Set(rows.map((r) => r.id));
    return branchIds.filter((id) => !own.has(id));
  }

  async assertBranchesBelong(businessId: string, branchIds: string[]): Promise<void> {
    const foreign = await this.foreignBranchIds(businessId, branchIds);
    if (foreign.length) {
      throw Errors.unprocessable('BRANCH_NOT_IN_BUSINESS', 'Every branch must belong to this business', [{ field: 'branchIds' }]);
    }
  }

  /** Revokes unaccepted invitations of a business (optionally only those issued by one inviter). */
  async revokePendingInvitations(businessId: string, invitedBy?: string): Promise<number> {
    const res = await this.db.exec(
      `UPDATE membership_invitations SET revoked_at = now(), updated_at = now()
        WHERE business_id = $1 AND ($2::uuid IS NULL OR invited_by = $2::uuid) AND accepted_at IS NULL AND revoked_at IS NULL`,
      [businessId, invitedBy ?? null],
    );
    return res.rowCount;
  }

  async replaceBranches(membershipId: string, businessId: string, branchIds: string[]): Promise<void> {
    await this.db.exec(`DELETE FROM membership_branches WHERE membership_id = $1`, [membershipId]);
    if (branchIds.length) {
      await this.db.exec(
        `INSERT INTO membership_branches(membership_id, branch_id, business_id)
         SELECT $1, b, $3 FROM unnest($2::uuid[]) AS b`,
        [membershipId, branchIds, businessId],
      );
    }
  }

  async update(actor: Actor, businessId: string, membershipId: string, patch: MembershipPatch): Promise<MembershipDto> {
    return this.db.transaction(async () => {
      const access = await this.access.requireBusiness(actor, businessId, 'memberships.manage');
      const target = await this.db.maybeOne(
        `SELECT m.*, b.owner_user_id,
                COALESCE((SELECT array_agg(mb.branch_id ORDER BY mb.branch_id) FROM membership_branches mb WHERE mb.membership_id = m.id), '{}') AS branch_ids
           FROM business_memberships m JOIN businesses b ON b.id = m.business_id
          WHERE m.id = $1 AND m.business_id = $2 FOR UPDATE OF m`,
        [membershipId, businessId],
      );
      if (!target) throw Errors.notFound('Membership not found');
      if (target.user_id === access.userId) {
        throw Errors.forbidden('You cannot change your own membership');
      }
      const before = toMembershipDto(target);

      if (target.role === 'OWNER') {
        // Ownership is not an ordinary grant: the accountable/last owner is never demoted or removed here.
        const others = await this.db.one<{ n: number }>(
          `SELECT count(*)::int AS n FROM business_memberships WHERE business_id = $1 AND role = 'OWNER' AND status = 'ACTIVE' AND id <> $2`,
          [businessId, membershipId],
        );
        if (target.user_id === target.owner_user_id || others.n === 0) {
          throw Errors.conflict('LAST_OWNER_PROTECTED', 'The accountable owner cannot be changed through membership updates; use ownership transfer');
        }
        if (!patch.role && patch.status !== 'REVOKED') {
          throw Errors.unprocessable('OWNER_PERMISSIONS_FIXED', 'Owner permissions cannot be edited; change the role or revoke instead');
        }
      }

      const role: EmployeeRole = patch.role ?? (target.role === 'OWNER' ? 'MANAGER' : target.role);
      const status: 'ACTIVE' | 'REVOKED' = patch.status ?? target.status;
      const permissions =
        patch.permissions ?? (target.permissions as string[]).filter((p) => ROLE_GRANTABLE[role].has(p as BusinessPermission));
      const allBranches = patch.allBranches ?? (target.role === 'OWNER' ? false : target.all_branches);
      const branchIds = allBranches ? [] : [...new Set(patch.branchIds ?? (target.branch_ids as string[]))];
      if (patch.branchIds) await this.assertBranchesBelong(businessId, patch.branchIds);

      const explicit =
        status === 'ACTIVE' ? assertGrantAllowed(access, { role, permissions, allBranches, branchIds }) : permissions;

      await this.db.exec(
        `UPDATE business_memberships
            SET role = $2, permissions = $3, all_branches = $4, status = $5,
                revoked_at = CASE WHEN $5 = 'REVOKED' THEN COALESCE(revoked_at, now()) ELSE NULL END,
                updated_at = now()
          WHERE id = $1`,
        [membershipId, role, explicit, allBranches, status],
      );
      await this.replaceBranches(membershipId, businessId, branchIds);
      if (status === 'REVOKED' && target.status === 'ACTIVE') {
        // Invitations issued by a revoked member become stale immediately (acceptance also re-checks).
        await this.revokePendingInvitations(businessId, target.user_id);
      }
      const after = await this.getDto(membershipId);
      await this.audit.record({
        action: status === 'REVOKED' && target.status === 'ACTIVE' ? 'membership.revoked' : 'membership.updated',
        resourceType: 'business_membership',
        resourceId: membershipId,
        businessId,
        regionId: access.regionId,
        detail: { before: summarize(before), after: summarize(after), targetUserId: target.user_id },
      });
      return after;
    });
  }
}

function summarize(m: MembershipDto) {
  return { role: m.role, status: m.status, permissions: m.permissions, allBranches: m.allBranches, branchIds: m.branchIds };
}
