import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { DomainError, Errors } from '../../core/http/errors';
import { Actor, requireUserId } from '../../core/security/actor';
import { CryptoService } from '../../core/security/crypto.service';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { IdentifierKind, normalizeIdentifier } from '../auth/identifier';
import { UsersService } from '../users/users.service';
import { AccessService } from './access.service';
import { contactHint } from './contact-hint';
import { assertGrantAllowed, EmployeeRole, GrantRequest } from './grants';
import { InvitationDelivery, InvitationDeliveryStatus } from './invitation-delivery';
import { cursorAtSql, pageOf, readCursor } from './keyset';
import { MembershipDto, MembershipsService } from './memberships.service';
import { BusinessRole, effectiveBusinessPermissions } from './permissions';

export const INVITATION_TTL_DAYS = 7;
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{16,512}$/;

export interface InvitationInput {
  identifier: string;
  role: EmployeeRole;
  permissions: string[];
  branchIds: string[];
  allBranches: boolean;
}

export interface InvitationDto {
  id: string;
  expiresAt: string;
  status: 'PENDING' | 'ACCEPTED' | 'REVOKED';
  deliveryStatus: InvitationDeliveryStatus;
  /** What the invitation grants and to whom (masked), for the team screen (biz-core G3). */
  role?: EmployeeRole;
  /** Effective permissions the invitee gets on acceptance (role defaults plus explicit grants). */
  permissions?: string[];
  allBranches?: boolean;
  branchIds?: string[];
  destinationHint?: string | null;
  createdAt?: string;
}

function toInvitationDto(r: Row, destinationHint?: string | null): InvitationDto {
  const dto: InvitationDto = {
    id: r.id,
    expiresAt: new Date(r.expires_at).toISOString(),
    status: r.accepted_at ? 'ACCEPTED' : r.revoked_at ? 'REVOKED' : 'PENDING',
    deliveryStatus: r.delivery_status,
  };
  if (r.role) {
    dto.role = r.role;
    dto.permissions = [...effectiveBusinessPermissions(r.role as BusinessRole, r.permissions ?? [])].sort();
    dto.allBranches = r.all_branches === true;
    dto.branchIds = r.all_branches === true ? [] : ((r.branch_ids ?? []) as string[]);
  }
  if (destinationHint !== undefined) dto.destinationHint = destinationHint;
  if (r.created_at) dto.createdAt = new Date(r.created_at).toISOString();
  return dto;
}

/**
 * Employee invitations (BE-004, 03 §7, 14-SECURITY §2). The token is a 256-bit random value delivered
 * once to the invited contact; only its keyed hash is stored. The destination is stored as a keyed
 * hash (lookup/superseding) and AES-GCM ciphertext (identity match at acceptance). Acceptance requires
 * an authenticated user whose verified identity is the invited destination, re-validates the inviter's
 * current authority and refuses invitations issued before a later revocation of the same person.
 */
@Injectable()
export class InvitationsService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly memberships: MembershipsService,
    private readonly users: UsersService,
    private readonly crypto: CryptoService,
    private readonly delivery: InvitationDelivery,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiter,
  ) {}

  async invite(actor: Actor, businessId: string, input: InvitationInput): Promise<InvitationDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'memberships.invite');
    if (access.businessStatus === 'ARCHIVED') throw Errors.conflict('BUSINESS_NOT_EDITABLE', 'An archived business cannot invite employees');
    this.limiter.consume('invitation-create', access.userId, 30, 3600);

    const kind: IdentifierKind = input.identifier.includes('@') ? 'EMAIL' : 'PHONE';
    const normalized = normalizeIdentifier(kind, input.identifier);
    await this.memberships.assertBranchesBelong(businessId, input.branchIds);
    const grant: GrantRequest = {
      role: input.role,
      permissions: input.permissions,
      allBranches: input.allBranches,
      branchIds: input.allBranches ? [] : [...new Set(input.branchIds)],
    };
    const explicit = assertGrantAllowed(access, grant);

    const existingUser = await this.users.findByIdentity(kind, normalized);
    if (existingUser) {
      const member = await this.db.maybeOne(
        `SELECT 1 FROM business_memberships WHERE business_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
        [businessId, existingUser.userId],
      );
      if (member) throw Errors.conflict('ALREADY_MEMBER', 'This person is already an active member of the business');
    }
    if (!this.delivery.available) {
      throw Errors.unavailable('PROVIDER_UNAVAILABLE', 'Invitations cannot be delivered right now; try again later');
    }

    const business = await this.db.one<{ name_en: string }>(`SELECT name_en FROM businesses WHERE id = $1`, [businessId]);
    const destinationHash = this.crypto.hashToken(`${kind}:${normalized}`, 'invitation-destination');
    const token = this.crypto.randomToken();
    const expiresAt = new Date(Date.now() + INVITATION_TTL_DAYS * 86_400_000);

    return this.db.transaction(async () => {
      // A newer invitation to the same person supersedes older pending ones.
      await this.db.exec(
        `UPDATE membership_invitations SET revoked_at = now(), updated_at = now()
          WHERE business_id = $1 AND destination_hash = $2 AND accepted_at IS NULL AND revoked_at IS NULL`,
        [businessId, destinationHash],
      );
      const row = await this.db.one(
        `INSERT INTO membership_invitations(business_id, invited_by, destination_hash, destination_encrypted, token_hash, role,
                                            permissions, branch_ids, all_branches, expires_at, delivery_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [
          businessId,
          access.userId,
          destinationHash,
          this.crypto.encrypt(JSON.stringify({ kind, value: normalized })),
          this.crypto.hashToken(token, 'invitation'),
          grant.role,
          explicit,
          grant.branchIds,
          grant.allBranches,
          expiresAt,
          this.delivery.deliveryStatus,
        ],
      );
      await this.audit.record({
        action: 'membership.invitation.created',
        resourceType: 'membership_invitation',
        resourceId: row.id,
        businessId,
        regionId: access.regionId,
        detail: { role: grant.role, permissions: explicit, allBranches: grant.allBranches, branchIds: grant.branchIds, channel: kind },
      });
      const message = {
        invitationId: row.id as string,
        businessId,
        businessName: business.name_en,
        destination: normalized,
        kind,
        token,
        // Served by the business app (basePath /business); the page posts to POST /v1/invitations/{token}/accept.
        acceptPath: `/business/invite/${token}`,
        expiresAt,
      };
      // Hand the token to the delivery adapter only once the invitation is durably committed.
      this.db.afterCommit(() => this.delivery.send(message));
      return toInvitationDto(row, contactHint(kind, normalized));
    });
  }

  async listPending(actor: Actor, businessId: string, page: { cursor?: string; limit: number }) {
    await this.access.requireBusiness(actor, businessId, 'memberships.read');
    const after = readCursor(page.cursor);
    const rows = await this.db.query(
      `SELECT id, expires_at, accepted_at, revoked_at, delivery_status, role, permissions, all_branches, branch_ids, created_at,
              destination_encrypted, ${cursorAtSql('created_at')} AS cursor_at
         FROM membership_invitations
        WHERE business_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL
          AND ($2::timestamptz IS NULL OR (created_at, id) < ($2::timestamptz, $3::uuid))
        ORDER BY created_at DESC, id DESC LIMIT $4`,
      [businessId, after?.at ?? null, after?.id ?? null, page.limit + 1],
    );
    const { rows: items, nextCursor } = pageOf(rows as Array<Row & { id: string; cursor_at: string }>, page.limit);
    return { items: items.map((r) => toInvitationDto(r, this.destinationHint(r.destination_encrypted))), nextCursor };
  }

  /** Masked invited contact (`ca•••@example.invalid`); null when the stored destination cannot be read. */
  private destinationHint(encrypted: Buffer | null): string | null {
    if (!encrypted) return null;
    try {
      const dest = JSON.parse(this.crypto.decrypt(encrypted)) as { kind?: string; value?: string };
      return contactHint(dest.kind, dest.value);
    } catch {
      return null;
    }
  }

  /** Current status of one invitation (dev inbox display only); null when it does not exist. */
  async statusOf(invitationId: string): Promise<InvitationDto['status'] | null> {
    const row = await this.db.maybeOne(`SELECT id, expires_at, accepted_at, revoked_at, delivery_status FROM membership_invitations WHERE id = $1`, [
      invitationId,
    ]);
    return row ? toInvitationDto(row).status : null;
  }

  /** Revokes an unaccepted invitation. It never touches an accepted membership (use updateMembership). */
  async revoke(actor: Actor, businessId: string, invitationId: string): Promise<{ accepted: true; reference: string }> {
    return this.db.transaction(async () => {
      const access = await this.access.requireBusiness(actor, businessId, 'memberships.invite');
      const inv = await this.db.maybeOne(
        `SELECT * FROM membership_invitations WHERE id = $1 AND business_id = $2 FOR UPDATE`,
        [invitationId, businessId],
      );
      if (!inv) throw Errors.notFound('Invitation not found');
      if (inv.accepted_at) {
        throw Errors.conflict('INVITATION_ALREADY_ACCEPTED', 'This invitation was accepted; change the membership instead');
      }
      if (!inv.revoked_at) {
        await this.db.exec(`UPDATE membership_invitations SET revoked_at = now(), updated_at = now() WHERE id = $1`, [invitationId]);
        await this.audit.record({
          action: 'membership.invitation.revoked',
          resourceType: 'membership_invitation',
          resourceId: invitationId,
          businessId,
          regionId: access.regionId,
        });
      }
      return { accepted: true as const, reference: invitationId };
    });
  }

  async accept(actor: Actor, token: string): Promise<MembershipDto> {
    const userId = requireUserId(actor);
    if (!TOKEN_FORMAT.test(token)) throw Errors.badRequest('INVALID_TOKEN_FORMAT', 'The invitation token is malformed');
    this.limiter.consume('invitation-accept', userId, 20, 900);

    return this.db.transaction(async () => {
      const inv = await this.db.maybeOne(
        `SELECT i.*, b.status AS business_status, b.region_id
           FROM membership_invitations i JOIN businesses b ON b.id = i.business_id
          WHERE i.token_hash = $1 FOR UPDATE OF i`,
        [this.crypto.hashToken(token, 'invitation')],
      );
      if (!inv) throw Errors.notFound('Invitation not found');
      if (inv.accepted_at) throw Errors.conflict('INVITATION_ALREADY_ACCEPTED', 'This invitation has already been used');
      if (inv.revoked_at) throw Errors.gone('INVITATION_REVOKED', 'This invitation was revoked or replaced');
      if (new Date(inv.expires_at).getTime() <= Date.now()) throw Errors.gone('INVITATION_EXPIRED', 'This invitation has expired; ask for a new one');
      if (inv.business_status === 'ARCHIVED') throw Errors.gone('INVITATION_REVOKED', 'This business is no longer active');

      const dest = JSON.parse(this.crypto.decrypt(inv.destination_encrypted)) as { kind: IdentifierKind; value: string };
      const owner = await this.users.findByIdentity(dest.kind, dest.value);
      if (!owner || owner.userId !== userId) {
        throw Errors.forbidden('Sign in with the phone number or email address this invitation was sent to', 'INVITATION_IDENTITY_MISMATCH');
      }

      const grant: GrantRequest = {
        role: inv.role,
        permissions: inv.permissions ?? [],
        allBranches: inv.all_branches,
        branchIds: inv.branch_ids ?? [],
      };
      // The inviter's authority is re-checked now: a revoked or reduced inviter cannot grant access later.
      const inviter = await this.access.loadBusinessAccess(inv.invited_by, inv.business_id);
      let explicit: string[];
      try {
        if (!inviter || !inviter.permissions.has('memberships.invite')) throw Errors.forbidden();
        explicit = assertGrantAllowed(inviter, grant);
      } catch (err) {
        if (err instanceof DomainError) throw Errors.gone('INVITATION_STALE', 'This invitation is no longer valid; ask for a new one');
        throw err;
      }

      const existing = await this.db.maybeOne(
        `SELECT id, status, COALESCE(revoked_at, updated_at) AS revoked_at
           FROM business_memberships WHERE business_id = $1 AND user_id = $2 FOR UPDATE`,
        [inv.business_id, userId],
      );
      let membershipId: string;
      if (existing?.status === 'ACTIVE') {
        throw Errors.conflict('ALREADY_MEMBER', 'You are already a member of this business');
      } else if (existing) {
        if (existing.revoked_at && new Date(existing.revoked_at).getTime() >= new Date(inv.created_at).getTime()) {
          // Issued before the revocation: a stale invitation cannot restore revoked access (03 §7).
          throw Errors.gone('INVITATION_STALE', 'This invitation predates a membership revocation; ask for a new one');
        }
        await this.db.exec(
          `UPDATE business_memberships SET role = $2, permissions = $3, all_branches = $4, status = 'ACTIVE', revoked_at = NULL, updated_at = now()
            WHERE id = $1`,
          [existing.id, grant.role, explicit, grant.allBranches],
        );
        membershipId = existing.id;
      } else {
        const created = await this.db.one<{ id: string }>(
          `INSERT INTO business_memberships(business_id, user_id, role, permissions, all_branches) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [inv.business_id, userId, grant.role, explicit, grant.allBranches],
        );
        membershipId = created.id;
      }
      await this.memberships.replaceBranches(membershipId, inv.business_id, grant.allBranches ? [] : grant.branchIds);
      await this.db.exec(
        `UPDATE membership_invitations SET accepted_by = $2, accepted_at = now(), updated_at = now() WHERE id = $1`,
        [inv.id, userId],
      );
      await this.audit.record({
        action: 'membership.invitation.accepted',
        resourceType: 'business_membership',
        resourceId: membershipId,
        businessId: inv.business_id,
        regionId: inv.region_id,
        detail: { invitationId: inv.id, invitedBy: inv.invited_by, role: grant.role, permissions: explicit, allBranches: grant.allBranches },
      });
      return this.memberships.getDto(membershipId);
    });
  }
}
