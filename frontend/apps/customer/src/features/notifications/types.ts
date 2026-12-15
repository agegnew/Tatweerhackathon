// Shapes of the inbox and consent reads, as the local API really returns them (GET /v1/me/notifications,
// GET|PUT /v1/me/consents). Optional fields are backend additions (A5: page.unreadCount, sender) that older APIs omit.
import type { LocalizedText } from '@/core/format';

/** Channels the UI offers. PUSH is accepted by the API but nobody is reachable by push, so it is never shown. */
export type Channel = 'IN_APP' | 'EMAIL' | 'SMS';
export type Purpose = 'MERCHANT_MARKETING' | 'REGION_MARKETING';

/** Who sends the news a consent is about. `name` is already in the reader's language. */
export type Sender = { kind: 'BUSINESS'; businessId: string; name: string } | { kind: 'REGION'; regionId: string; name: string };

export interface Consent {
  id: string;
  channel: string;
  purpose: Purpose;
  granted: boolean;
  policyVersion: string;
  source: string;
  changedAt: string;
  businessId?: string;
  regionId?: string;
}

export interface NotificationSender {
  type: 'BUSINESS' | 'REGION';
  id: string;
  name: LocalizedText | string;
}

export interface InboxNotification {
  id: string;
  kind: 'TRANSACTIONAL' | 'MARKETING' | string;
  title: string;
  body: string;
  createdAt: string;
  read: boolean;
  actionPath?: string;
  /** Backend A5: set for MARKETING notices. */
  sender?: NotificationSender | null;
}

export interface InboxPage {
  data: InboxNotification[];
  page?: { nextCursor: string | null; unreadCount?: number };
}

/** "Signed out" is not an error: every store reports it so screens can show a sign-in prompt instead. */
export type LoadStatus = 'signed-out' | 'loading' | 'ready' | 'error';
