// The admin sections: the single source for the side nav, the phone tab bar, the More sheet and the section guard.
// Hiding a section is UX only; the API enforces every permission (unassigned region → 404, missing permission → 403).
// Routes are under /admin/[regionId]/… (owners: admin-ops for overview tiles, verify, businesses, moderation, events,
// challenges and payment checks; admin-programs for the Impact index, insights, campaigns, newsletter and settlements).

export type RegionPermission =
  | 'region.analytics.read'
  | 'region.audit.read'
  | 'region.businesses.suspend'
  | 'region.businesses.verify'
  | 'region.campaigns.finance'
  | 'region.campaigns.manage'
  | 'region.challenges.manage'
  | 'region.content.moderate'
  | 'region.events.manage'
  | 'region.fulfillment.manage'
  | 'region.fulfillment.operate'
  | 'region.fulfillment.read'
  | 'region.marketing.manage'
  | 'region.marketing.send'
  | 'region.payments.refund'
  | 'region.payments.support'
  | 'region.support.manage'
  | 'region.support.read';

export type SectionId =
  | 'overview'
  | 'insights'
  | 'verifications'
  | 'businesses'
  | 'awards'
  | 'moderation'
  | 'events'
  | 'challenges'
  | 'campaigns'
  | 'newsletter'
  | 'money';

export type GroupId = 'overview' | 'businesses' | 'content' | 'campaigns' | 'operations';

export type IconName = 'home' | 'chart' | 'shield' | 'building' | 'flag' | 'calendar' | 'trophy' | 'gift' | 'mail' | 'wallet' | 'star';

export type SectionLabelKey =
  | 'nav.overview'
  | 'nav.impact'
  | 'nav.insights'
  | 'nav.verify'
  | 'nav.businesses'
  | 'nav.awards'
  | 'nav.moderation'
  | 'nav.moderate'
  | 'nav.events'
  | 'nav.challenges'
  | 'nav.campaigns'
  | 'nav.newsletter'
  | 'nav.money'
  | 'nav.settlements'
  | 'nav.paymentChecks';

export interface SectionTab {
  /** Route segment under /[regionId]. */
  segment: string;
  label: SectionLabelKey;
  /** Visible when the grant has any of these. */
  anyOf: readonly RegionPermission[];
}

export interface SectionDef {
  id: SectionId;
  group: GroupId;
  /** Route segment under /[regionId] ('' = the index). Deeper routes belong to the same section. */
  segment: string;
  label: SectionLabelKey;
  /** Shorter label for the phone tab bar. */
  shortLabel?: SectionLabelKey;
  icon: IconName;
  /** Visible when the grant has any of these; empty = any grant. */
  anyOf: readonly RegionPermission[];
  /** Count badge shown next to the label (fetched by the shell). */
  badge?: 'verify' | 'moderation';
  /** A section made of sibling routes shown as tabs (Money › Settlements · Payment checks). */
  tabs?: readonly SectionTab[];
}

export const GROUPS: readonly GroupId[] = ['overview', 'businesses', 'content', 'campaigns', 'operations'];

export const SECTIONS: readonly SectionDef[] = [
  { id: 'overview', group: 'overview', segment: '', label: 'nav.overview', icon: 'home', anyOf: [] },
  { id: 'insights', group: 'overview', segment: 'analytics', label: 'nav.insights', icon: 'chart', anyOf: ['region.analytics.read'] },
  {
    id: 'verifications',
    group: 'businesses',
    segment: 'verifications',
    label: 'nav.verify',
    icon: 'shield',
    anyOf: ['region.businesses.verify'],
    badge: 'verify',
  },
  {
    id: 'businesses',
    group: 'businesses',
    segment: 'businesses',
    label: 'nav.businesses',
    icon: 'building',
    anyOf: ['region.businesses.verify', 'region.businesses.suspend'],
  },
  { id: 'awards', group: 'businesses', segment: 'awards', label: 'nav.awards', icon: 'star', anyOf: ['region.businesses.verify'] },
  {
    id: 'moderation',
    group: 'content',
    segment: 'moderation',
    label: 'nav.moderation',
    shortLabel: 'nav.moderate',
    icon: 'flag',
    anyOf: ['region.content.moderate', 'region.support.read'],
    badge: 'moderation',
  },
  { id: 'events', group: 'content', segment: 'events', label: 'nav.events', icon: 'calendar', anyOf: ['region.events.manage'] },
  { id: 'challenges', group: 'content', segment: 'challenges', label: 'nav.challenges', icon: 'trophy', anyOf: ['region.challenges.manage'] },
  {
    id: 'campaigns',
    group: 'campaigns',
    segment: 'campaigns',
    label: 'nav.campaigns',
    icon: 'gift',
    anyOf: [
      'region.campaigns.manage',
      'region.campaigns.finance',
      'region.fulfillment.read',
      'region.fulfillment.operate',
      'region.fulfillment.manage',
    ],
  },
  {
    id: 'newsletter',
    group: 'campaigns',
    segment: 'newsletter',
    label: 'nav.newsletter',
    icon: 'mail',
    anyOf: ['region.marketing.manage', 'region.marketing.send'],
  },
  {
    id: 'money',
    group: 'operations',
    segment: 'settlements',
    label: 'nav.money',
    icon: 'wallet',
    anyOf: ['region.campaigns.finance', 'region.payments.support'],
    tabs: [
      { segment: 'settlements', label: 'nav.settlements', anyOf: ['region.campaigns.finance'] },
      { segment: 'payment-checks', label: 'nav.paymentChecks', anyOf: ['region.payments.support'] },
    ],
  },
];

/** Phone tab bar (design §3.3, _critic §2.13): Impact · Verify · Moderate · Campaigns · More (hidden slots dropped). */
export const PHONE_TABS: readonly SectionId[] = ['overview', 'verifications', 'moderation', 'campaigns'];

export type Can = (permission: RegionPermission) => boolean;

export function sectionVisible(section: Pick<SectionDef, 'anyOf'>, can: Can): boolean {
  return section.anyOf.length === 0 || section.anyOf.some(can);
}

/** The tabs of a section the grant can see. */
export function visibleTabs(section: SectionDef, can: Can): SectionTab[] {
  return (section.tabs ?? []).filter((t) => sectionVisible(t, can));
}

/** Route of a section for this grant: its first visible tab for tabbed sections. */
export function sectionPath(regionId: string, section: SectionDef, can: Can): string {
  const first = section.tabs ? visibleTabs(section, can)[0] : undefined;
  const segment = first?.segment ?? section.segment;
  return segment ? `/${regionId}/${segment}` : `/${regionId}`;
}

/** The label of the index: "Impact" with analytics, otherwise "Overview" (the "Your work" fallback). */
export function sectionLabel(section: SectionDef, can: Can, short = false): SectionLabelKey {
  if (section.id === 'overview') return can('region.analytics.read') ? 'nav.impact' : 'nav.overview';
  return (short && section.shortLabel) || section.label;
}

/** The first path segment under /[regionId] (`/r/moderation/help/x` → 'moderation'; `/r` → ''). */
export function segmentOf(pathname: string, regionId: string): string {
  const parts = pathname.split('/').filter(Boolean);
  const at = parts.indexOf(regionId);
  return at >= 0 ? (parts[at + 1] ?? '') : '';
}

/**
 * Where the top-bar back arrow of a sub-screen leads (_rulings §5: detail screens show a back arrow in the top bar).
 * null on a section's own screen (`/r`, `/r/events`): the tab bar is the way around there.
 * `/r/verifications/x` → `/r/verifications`; `/r/moderation/help/x` → `/r/moderation?tab=help`;
 * `/r/moderation/x` → `/r/moderation?tab=reports`; `/r/events/new` → `/r/events`.
 */
export function parentPath(pathname: string, regionId: string): string | null {
  const parts = pathname.split('/').filter(Boolean);
  const at = parts.indexOf(regionId);
  if (at < 0) return null;
  const rest = parts.slice(at + 1);
  if (rest.length < 2) return null;
  if (rest[0] === 'moderation') return `/${regionId}/moderation?tab=${rest[1] === 'help' ? 'help' : 'reports'}`;
  return `/${regionId}/${rest[0]}`;
}

/** Which section (and tab) a route segment belongs to; undefined for routes no section owns. */
export function sectionFor(segment: string): { section: SectionDef; tab?: SectionTab } | undefined {
  for (const section of SECTIONS) {
    const tab = section.tabs?.find((t) => t.segment === segment);
    if (tab) return { section, tab };
    if (section.segment === segment) return { section };
  }
  return undefined;
}

/** Permission → copy key for the plain words (Appendix A.3): 'region.businesses.verify' → 'perm.businesses.verify'. */
export function permissionKey(permission: RegionPermission): `perm.${string}` {
  return `perm.${permission.slice('region.'.length)}`;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
