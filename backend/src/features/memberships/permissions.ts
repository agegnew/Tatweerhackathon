/**
 * Permission catalog (03-ROLES-AND-PERMISSIONS §3,§5). Role titles grant only these defaults;
 * anything else must be an explicit grant stored on the membership row, within the grantable set.
 */
export const BUSINESS_PERMISSIONS = [
  'business.read',
  'business.profile.write',
  'business.verification.submit',
  'business.verification.read',
  'memberships.read',
  'memberships.invite',
  'memberships.manage',
  'branches.read',
  'branches.write',
  'products.read',
  'products.write',
  'products.price.write',
  'inventory.read',
  'inventory.adjust',
  'media.upload',
  'content.read',
  'content.write',
  'content.publish',
  'events.read',
  'events.write',
  'checkout.create',
  'checkout.read',
  'payments.confirm_manual',
  'receipts.issue_claim',
  'orders.read',
  'orders.fulfill',
  'refunds.request',
  'refunds.read',
  'refunds.confirm_manual',
  'reviews.reply',
  'offers.read',
  'offers.manage',
  'rewards.read',
  'rewards.manage',
  'rewards.redeem',
  'visits.verify',
  'experiences.verify',
  'marketing.manage',
  'marketing.send',
  'marketing.consent.read',
  'campaigns.read',
  'campaigns.accept_terms',
  'finance.read',
  'analytics.read',
  'shift.read',
] as const;
export type BusinessPermission = (typeof BUSINESS_PERMISSIONS)[number];
export type BusinessRole = 'OWNER' | 'MANAGER' | 'STAFF';

/** Financial permissions may only be assigned by the owner (matrix: "Assign financial permissions"). */
export const FINANCIAL_PERMISSIONS: ReadonlySet<BusinessPermission> = new Set<BusinessPermission>([
  'payments.confirm_manual',
  'receipts.issue_claim',
  'refunds.request',
  'refunds.confirm_manual',
  'finance.read',
  'campaigns.accept_terms',
]);

const MANAGER_DEFAULT: BusinessPermission[] = [
  'business.read', 'memberships.read', 'branches.read', 'products.read', 'inventory.read', 'content.read', 'events.read',
  'offers.read', 'rewards.read', 'campaigns.read', 'checkout.create', 'checkout.read', 'payments.confirm_manual',
  'receipts.issue_claim', 'orders.read', 'orders.fulfill', 'refunds.read', 'shift.read',
];
const MANAGER_GRANTABLE: BusinessPermission[] = [
  'business.profile.write', 'business.verification.read', 'branches.write', 'products.write', 'products.price.write',
  'inventory.adjust', 'media.upload', 'content.write', 'content.publish', 'events.write', 'offers.manage', 'rewards.manage',
  'rewards.redeem', 'refunds.request', 'refunds.confirm_manual', 'visits.verify', 'experiences.verify', 'reviews.reply',
  'marketing.manage', 'marketing.send', 'marketing.consent.read', 'campaigns.accept_terms', 'finance.read', 'analytics.read',
  'memberships.invite',
];
const STAFF_DEFAULT: BusinessPermission[] = ['business.read', 'branches.read', 'products.read', 'inventory.read', 'checkout.create', 'checkout.read', 'shift.read'];
const STAFF_GRANTABLE: BusinessPermission[] = [
  'payments.confirm_manual', 'receipts.issue_claim', 'orders.read', 'orders.fulfill', 'inventory.adjust', 'visits.verify',
  'experiences.verify', 'rewards.redeem', 'refunds.read',
];

export const ROLE_DEFAULTS: Record<BusinessRole, ReadonlySet<BusinessPermission>> = {
  OWNER: new Set(BUSINESS_PERMISSIONS),
  MANAGER: new Set(MANAGER_DEFAULT),
  STAFF: new Set(STAFF_DEFAULT),
};

export const ROLE_GRANTABLE: Record<BusinessRole, ReadonlySet<BusinessPermission>> = {
  OWNER: new Set(BUSINESS_PERMISSIONS),
  MANAGER: new Set([...MANAGER_DEFAULT, ...MANAGER_GRANTABLE]),
  STAFF: new Set([...STAFF_DEFAULT, ...STAFF_GRANTABLE]),
};

export function effectiveBusinessPermissions(role: BusinessRole, explicit: string[]): Set<BusinessPermission> {
  const out = new Set<BusinessPermission>(ROLE_DEFAULTS[role]);
  for (const p of explicit) if (ROLE_GRANTABLE[role].has(p as BusinessPermission)) out.add(p as BusinessPermission);
  return out;
}

export const REGION_PERMISSIONS = [
  'region.businesses.verify',
  'region.businesses.suspend',
  'region.content.moderate',
  'region.events.manage',
  'region.challenges.manage',
  'region.marketing.manage',
  'region.marketing.send',
  'region.payments.support',
  'region.payments.refund',
  'region.audit.read',
  'region.analytics.read',
  'region.support.read',
  'region.support.manage',
  'region.campaigns.manage',
  'region.campaigns.finance',
  'region.fulfillment.read',
  'region.fulfillment.operate',
  'region.fulfillment.manage',
] as const;
export type RegionPermission = (typeof REGION_PERMISSIONS)[number];
export type RegionRole = 'COMMUNITY_ADMIN' | 'REVIEWER' | 'SUPPORT' | 'ANALYST';

export const REGION_ROLE_DEFAULTS: Record<RegionRole, ReadonlySet<RegionPermission>> = {
  COMMUNITY_ADMIN: new Set<RegionPermission>([
    'region.businesses.verify', 'region.businesses.suspend', 'region.content.moderate', 'region.events.manage',
    'region.challenges.manage', 'region.marketing.manage', 'region.audit.read', 'region.analytics.read',
    'region.support.read', 'region.payments.support', 'region.campaigns.manage',
  ]),
  REVIEWER: new Set<RegionPermission>(['region.businesses.verify', 'region.content.moderate']),
  SUPPORT: new Set<RegionPermission>(['region.support.read', 'region.support.manage', 'region.payments.support']),
  ANALYST: new Set<RegionPermission>(['region.analytics.read']),
};

export function effectiveRegionPermissions(role: RegionRole, explicit: string[]): Set<RegionPermission> {
  const out = new Set<RegionPermission>(REGION_ROLE_DEFAULTS[role]);
  for (const p of explicit) if ((REGION_PERMISSIONS as readonly string[]).includes(p)) out.add(p as RegionPermission);
  return out;
}

export type PlatformPermission = 'platform.regions.manage' | 'platform.identity.manage';
export const PLATFORM_ROLE_PERMISSIONS: Record<string, PlatformPermission[]> = {
  PLATFORM_ADMIN: ['platform.regions.manage', 'platform.identity.manage'],
  SECURITY_OPERATOR: ['platform.identity.manage'],
  SUPPORT_OPERATOR: [],
};
