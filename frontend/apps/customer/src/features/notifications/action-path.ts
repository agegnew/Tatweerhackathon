// Where a notification leads. The backend stores an `actionPath` per notice; some older ones point at routes that never
// existed in the customer app, and some belong to the business app. Pure, so it is unit-tested.
import type { InboxNotification, NotificationSender } from './types';

export type Destination = { kind: 'app'; href: string } | { kind: 'external'; href: string };

/** Paths served by another Next app on the same origin: a full page load, never the client router. */
function isOtherApp(path: string): boolean {
  return /^\/(business|admin)(?=$|[/?#])/.test(path);
}

/**
 * `/orders/{id}` → same; `/return` → `/events`; `/live` → `/feed`; `/settings/privacy/{id}` → `/account#privacy`;
 * `/merchant/…` (old merchant notice) → the business app; `/business/…` and `/admin/…` → full page loads.
 * Anything not starting with a single `/` leads nowhere (null), so a notice can never send the visitor off-site.
 */
export function resolveActionPath(actionPath: string | null | undefined): Destination | null {
  if (typeof actionPath !== 'string') return null;
  const path = actionPath.trim();
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return null;
  if (/^\/merchant(?=$|[/?#])/.test(path)) return { kind: 'external', href: '/business' };
  if (isOtherApp(path)) return { kind: 'external', href: path };
  if (/^\/return(?=$|[?#])/.test(path)) return { kind: 'app', href: '/events' };
  if (/^\/live(?=$|[?#])/.test(path)) return { kind: 'app', href: '/feed' };
  if (/^\/settings\/privacy(?=$|[/?#])/.test(path)) return { kind: 'app', href: '/account#privacy' };
  return { kind: 'app', href: path };
}

export type NoticeTopic = 'order' | 'passport' | 'reward' | 'review' | 'news' | 'update';

/** What a notice is about, for its icon and caption. */
export function topicOf(n: Pick<InboxNotification, 'kind' | 'actionPath'>): NoticeTopic {
  if (n.kind === 'MARKETING') return 'news';
  const path = n.actionPath ?? '';
  if (path.startsWith('/orders')) return 'order';
  if (path.startsWith('/passport')) return 'passport';
  if (path.startsWith('/rewards')) return 'reward';
  if (/^\/businesses\/[^/?#]+#reviews$/.test(path)) return 'review';
  return 'update';
}

export type DerivedSender = { type: 'BUSINESS'; id: string } | { type: 'REGION'; id: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Who sent a MARKETING notice: the API's `sender` when present (backend A5), else read from the link the newsletter
 * carries (`/businesses/{id}` for a shop, `/return` for the region team). Null when it cannot be told.
 */
export function senderOf(n: Pick<InboxNotification, 'kind' | 'actionPath'> & { sender?: NotificationSender | null }, regionId: string | null): DerivedSender | null {
  if (n.kind !== 'MARKETING') return null;
  if (n.sender && UUID.test(n.sender.id)) return n.sender.type === 'BUSINESS' ? { type: 'BUSINESS', id: n.sender.id } : { type: 'REGION', id: n.sender.id };
  const path = n.actionPath ?? '';
  const shop = /^\/businesses\/([^/?#]+)/.exec(path);
  if (shop && UUID.test(shop[1])) return { type: 'BUSINESS', id: shop[1] };
  if (/^\/(return|events)(?=$|[/?#])/.test(path)) return { type: 'REGION', id: regionId };
  return null;
}

/** A newsletter notice is titled "<sender name>: <subject>"; the name before the colon, when there is one. */
export function senderNameFromTitle(title: string): string | null {
  const i = title.indexOf(': ');
  return i > 0 && i <= 120 ? title.slice(0, i).trim() : null;
}

const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' });

/** True when both instants fall on the same calendar day in Liwa (Asia/Dubai). */
export function sameLiwaDay(a: string | number | Date, b: string | number | Date): boolean {
  const da = new Date(a);
  const db = new Date(b);
  if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return false;
  return dayKey.format(da) === dayKey.format(db);
}
