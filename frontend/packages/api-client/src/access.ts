// Read-only helpers over `GET /v1/me/memberships` (AccessContext). The server enforces every permission; these only
// decide what to show. A scoped resource you are not a member of answers 404; one you lack the permission for answers 403.
import type { AccessContext, Membership } from './generated/schema';

export type RegionMembership = AccessContext['regionMemberships'][number];

/** The ACTIVE membership for a business, if any. */
export function membershipFor(access: AccessContext | null | undefined, businessId: string): Membership | undefined {
  return access?.businessMemberships.find((m) => m.businessId === businessId && m.status === 'ACTIVE');
}

/** The region grant for a region, if any. */
export function regionGrantFor(access: AccessContext | null | undefined, regionId: string): RegionMembership | undefined {
  return access?.regionMemberships.find((m) => m.regionId === regionId);
}

/** `can(membership, 'checkout.create')` / `can(grant, 'region.businesses.verify')`. */
export function can(holder: { permissions: readonly string[] } | null | undefined, permission: string): boolean {
  return !!holder && holder.permissions.includes(permission);
}

/** True when the holder has at least one of the permissions. */
export function canAny(holder: { permissions: readonly string[] } | null | undefined, permissions: readonly string[]): boolean {
  return !!holder && permissions.some((p) => holder.permissions.includes(p));
}

/** Branch scope of a membership: every branch, or only the listed ones. */
export function branchScope(m: Pick<Membership, 'allBranches' | 'branchIds'>): { all: true } | { all: false; branchIds: string[] } {
  return m.allBranches ? { all: true } : { all: false, branchIds: [...m.branchIds] };
}

/** Whether a membership may act on a branch. */
export function inBranchScope(m: Pick<Membership, 'allBranches' | 'branchIds'> | undefined, branchId: string): boolean {
  return !!m && (m.allBranches || m.branchIds.includes(branchId));
}
