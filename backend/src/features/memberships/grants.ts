import { Errors } from '../../core/http/errors';
import type { BusinessAccess } from './access.service';
import {
  BUSINESS_PERMISSIONS,
  BusinessPermission,
  effectiveBusinessPermissions,
  FINANCIAL_PERMISSIONS,
  ROLE_DEFAULTS,
  ROLE_GRANTABLE,
} from './permissions';

export type EmployeeRole = 'MANAGER' | 'STAFF';

export interface GrantRequest {
  role: EmployeeRole;
  permissions: string[];
  allBranches: boolean;
  branchIds: string[];
}

/**
 * Delegation rules for invitations and membership changes (03 §3 "Invite/revoke ordinary employees",
 * "Assign financial permissions", §3 last paragraph; x-contract-rules.permissions):
 *  - only catalogued permissions that the target role may hold;
 *  - a non-owner cannot create access it does not itself hold, cannot assign any financial power
 *    (explicitly or through a role default) and cannot broaden a branch-restricted scope.
 * Returns the normalized explicit grants (role defaults removed, sorted).
 */
export function assertGrantAllowed(granter: BusinessAccess, grant: GrantRequest): BusinessPermission[] {
  const unknown = grant.permissions.filter((p) => !(BUSINESS_PERMISSIONS as readonly string[]).includes(p));
  if (unknown.length) {
    throw Errors.validation('Unknown permission names', unknown.map((p) => ({ field: 'permissions', code: 'unknown_permission', permission: p })));
  }
  const requested = [...new Set(grant.permissions)] as BusinessPermission[];
  const notGrantable = requested.filter((p) => !ROLE_GRANTABLE[grant.role].has(p));
  if (notGrantable.length) {
    throw Errors.unprocessable(
      'PERMISSION_NOT_GRANTABLE',
      `These permissions cannot be granted to a ${grant.role.toLowerCase()}`,
      notGrantable.map((p) => ({ field: 'permissions', permission: p })),
    );
  }
  if (granter.role !== 'OWNER') {
    const effective = effectiveBusinessPermissions(grant.role, requested);
    const financial = [...effective].filter((p) => FINANCIAL_PERMISSIONS.has(p));
    if (financial.length) {
      throw Errors.forbidden('Only the business owner can assign financial permissions');
    }
    const lacking = [...effective].filter((p) => !granter.permissions.has(p));
    if (lacking.length) throw Errors.forbidden('You cannot grant permissions you do not hold');
    if (!granter.allBranches) {
      if (grant.allBranches) throw Errors.forbidden('A branch-restricted member cannot grant access to all branches');
      if (grant.branchIds.some((b) => !granter.branchIds.includes(b))) {
        throw Errors.forbidden('A branch-restricted member cannot grant access to other branches');
      }
    }
  }
  return requested.filter((p) => !ROLE_DEFAULTS[grant.role].has(p)).sort();
}
