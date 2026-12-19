// Business permissions and the sections they open (single source for the nav, the section guard and the team editor).
// Mirror of backend/src/features/memberships/permissions.ts: keep the role sets in sync with it.
// `membership.permissions` from GET /v1/me/memberships is already the EFFECTIVE set (role defaults + explicit grants).
// Hiding something here is only UX: the API enforces every permission (403/404).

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

/** Only the OWNER may assign these, explicitly or through a role default. */
export const FINANCIAL_PERMISSIONS: ReadonlySet<string> = new Set<BusinessPermission>([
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

export const ROLE_DEFAULTS: Record<BusinessRole, ReadonlySet<string>> = {
  OWNER: new Set(BUSINESS_PERMISSIONS),
  MANAGER: new Set(MANAGER_DEFAULT),
  STAFF: new Set(STAFF_DEFAULT),
};

/** Everything a role may hold (defaults included). */
export const ROLE_GRANTABLE: Record<BusinessRole, ReadonlySet<string>> = {
  OWNER: new Set(BUSINESS_PERMISSIONS),
  MANAGER: new Set([...MANAGER_DEFAULT, ...MANAGER_GRANTABLE]),
  STAFF: new Set([...STAFF_DEFAULT, ...STAFF_GRANTABLE]),
};

/** Groups for the permission editor and plain-words lists (labels in core/copy.ts `perm.*`). */
export const PERMISSION_GROUPS: ReadonlyArray<{ id: PermissionGroupId; permissions: readonly BusinessPermission[] }> = [
  { id: 'selling', permissions: ['checkout.create', 'checkout.read', 'payments.confirm_manual', 'receipts.issue_claim', 'shift.read'] },
  { id: 'orders', permissions: ['orders.read', 'orders.fulfill', 'rewards.redeem', 'visits.verify', 'experiences.verify'] },
  { id: 'refunds', permissions: ['refunds.read', 'refunds.request', 'refunds.confirm_manual'] },
  { id: 'products', permissions: ['products.read', 'products.write', 'products.price.write', 'inventory.read', 'inventory.adjust', 'media.upload'] },
  {
    id: 'promote',
    permissions: [
      'content.read', 'content.write', 'content.publish', 'events.read', 'events.write', 'offers.read', 'offers.manage', 'rewards.read',
      'rewards.manage', 'reviews.reply', 'marketing.manage', 'marketing.send', 'marketing.consent.read',
    ],
  },
  {
    id: 'business',
    permissions: [
      'business.read', 'business.profile.write', 'business.verification.read', 'business.verification.submit', 'branches.read',
      'branches.write', 'memberships.read', 'memberships.invite', 'memberships.manage',
    ],
  },
  { id: 'money', permissions: ['finance.read', 'analytics.read', 'campaigns.read', 'campaigns.accept_terms'] },
];

export type PermissionGroupId = 'selling' | 'orders' | 'refunds' | 'products' | 'promote' | 'business' | 'money';

/** Message key of a permission's plain-words label: `perm.checkout_create`. */
export function permissionKey(p: string): `perm.${string}` {
  return `perm.${p.replaceAll('.', '_')}`;
}

/** Sort permissions in editor order (unknown ones last, alphabetically). */
export function sortPermissions(perms: Iterable<string>): string[] {
  const order = new Map<string, number>();
  PERMISSION_GROUPS.flatMap((g) => g.permissions).forEach((p, i) => order.set(p, i));
  return [...perms].sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999) || a.localeCompare(b));
}

// ---------------------------------------------------------------------------------------------------------------
// Sections (routes under /business/[businessId]) and the nav
// ---------------------------------------------------------------------------------------------------------------

export type SectionId =
  | 'home'
  | 'sell'
  | 'orders'
  | 'counter'
  | 'catalog'
  | 'seasons'
  | 'stickers'
  | 'profile'
  | 'branches'
  | 'settings'
  | 'offers'
  | 'posts'
  | 'newsletter'
  | 'campaigns'
  | 'reviews'
  | 'settlements'
  | 'analytics'
  | 'team';

export type NavGroupId = 'today' | 'shop' | 'promote' | 'money' | 'people';

export interface SectionDef {
  id: SectionId;
  /** First path segment after the business id ('' for Home). Sub-routes (orders/[orderId]) belong to the section. */
  segment: string;
  group: NavGroupId;
  /** Visible when the member holds ANY of these. */
  anyOf: readonly BusinessPermission[];
}

/** Every business section, in sidebar order. Pages of other areas plug into these routes. */
export const SECTIONS: readonly SectionDef[] = [
  { id: 'home', segment: '', group: 'today', anyOf: ['business.read'] },
  { id: 'sell', segment: 'sell', group: 'today', anyOf: ['checkout.create'] },
  { id: 'orders', segment: 'orders', group: 'today', anyOf: ['orders.read'] },
  { id: 'counter', segment: 'counter', group: 'today', anyOf: ['rewards.redeem', 'visits.verify', 'experiences.verify', 'orders.fulfill'] },
  { id: 'catalog', segment: 'catalog', group: 'shop', anyOf: ['products.read'] },
  { id: 'seasons', segment: 'seasons', group: 'shop', anyOf: ['offers.read'] },
  { id: 'stickers', segment: 'stickers', group: 'shop', anyOf: ['products.read'] },
  { id: 'profile', segment: 'profile', group: 'shop', anyOf: ['business.read'] },
  { id: 'branches', segment: 'branches', group: 'shop', anyOf: ['branches.read'] },
  { id: 'settings', segment: 'settings', group: 'shop', anyOf: ['business.read'] },
  { id: 'offers', segment: 'offers', group: 'promote', anyOf: ['offers.read', 'rewards.read'] },
  { id: 'posts', segment: 'posts', group: 'promote', anyOf: ['content.read'] },
  { id: 'newsletter', segment: 'newsletter', group: 'promote', anyOf: ['marketing.manage', 'marketing.send'] },
  { id: 'campaigns', segment: 'campaigns', group: 'promote', anyOf: ['campaigns.read'] },
  { id: 'reviews', segment: 'reviews', group: 'promote', anyOf: ['reviews.reply'] },
  { id: 'settlements', segment: 'settlements', group: 'money', anyOf: ['finance.read'] },
  { id: 'analytics', segment: 'analytics', group: 'money', anyOf: ['analytics.read'] },
  { id: 'team', segment: 'team', group: 'people', anyOf: ['memberships.read'] },
];

export const NAV_GROUPS: readonly NavGroupId[] = ['today', 'shop', 'promote', 'money', 'people'];

const BY_ID = new Map(SECTIONS.map((s) => [s.id, s]));
const BY_SEGMENT = new Map(SECTIONS.map((s) => [s.segment, s]));

export function sectionDef(id: SectionId): SectionDef {
  return BY_ID.get(id)!;
}

type PermissionHolder = { has(p: string): boolean } | readonly string[];

function holds(perms: PermissionHolder, p: string): boolean {
  return Array.isArray(perms) ? perms.includes(p) : (perms as { has(p: string): boolean }).has(p);
}

export function canSeeSection(perms: PermissionHolder, id: SectionId): boolean {
  return sectionDef(id).anyOf.some((p) => holds(perms, p));
}

export function visibleSections(perms: PermissionHolder): SectionDef[] {
  return SECTIONS.filter((s) => s.anyOf.some((p) => holds(perms, p)));
}

/** URL of a section inside a business (no basePath: <Link> and router add it). */
export function sectionHref(businessId: string, id: SectionId): string {
  const seg = sectionDef(id).segment;
  return seg ? `/${businessId}/${seg}` : `/${businessId}`;
}

/**
 * The section a pathname belongs to (`/0000…/orders/123` → orders), `null` for a segment that is not a section
 * (an unknown route: Next shows its 404), or undefined when the path is not inside this business.
 */
export function sectionForPath(pathname: string, businessId: string): SectionDef | null | undefined {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] !== businessId) return undefined;
  return BY_SEGMENT.get(parts[1] ?? '') ?? null;
}

/**
 * Phone tab bar: Home · Sell · Orders · X · More. X = Products with products.write, else Counter with any counter
 * permission, else Products with products.read. Hidden slots are dropped (More always stays).
 */
export function tabBarSections(perms: PermissionHolder): SectionId[] {
  const tabs: SectionId[] = ['home'];
  if (canSeeSection(perms, 'sell')) tabs.push('sell');
  if (canSeeSection(perms, 'orders')) tabs.push('orders');
  if (holds(perms, 'products.write')) tabs.push('catalog');
  else if (canSeeSection(perms, 'counter')) tabs.push('counter');
  else if (canSeeSection(perms, 'catalog')) tabs.push('catalog');
  return tabs;
}

/** True when the role cannot hold `p` at all (hidden in the editor). */
export function grantableFor(role: BusinessRole, p: string): boolean {
  return ROLE_GRANTABLE[role].has(p);
}

/** Explicit grants to send for a role: selected minus the role defaults (the API strips defaults anyway). */
export function explicitGrants(role: BusinessRole, selected: Iterable<string>): string[] {
  return sortPermissions([...selected].filter((p) => !ROLE_DEFAULTS[role].has(p) && ROLE_GRANTABLE[role].has(p)));
}
