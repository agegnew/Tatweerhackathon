// Display states the merchant sees, derived from what the API stores (biz-engage §11.3). The server stays the source
// of truth: these only decide words and which actions are offered. Unit-tested in states.test.ts.
import type { Tone } from '@liwa/ui';

export type OfferStatus = 'DRAFT' | 'PUBLISHED' | 'PAUSED' | 'ENDED' | 'ARCHIVED';
export type OfferState = 'DRAFT' | 'SCHEDULED' | 'LIVE' | 'PAUSED' | 'ENDED';

/** PUBLISHED before its start → Scheduled; PUBLISHED in its window → Live; past the end → Ended (the API also says ENDED). */
export function offerState(o: { status: OfferStatus; startsAt: string; endsAt: string }, now: number): OfferState {
  if (o.status === 'DRAFT') return 'DRAFT';
  if (o.status === 'ENDED' || o.status === 'ARCHIVED') return 'ENDED';
  if (Date.parse(o.endsAt) <= now) return 'ENDED';
  if (o.status === 'PAUSED') return 'PAUSED';
  return Date.parse(o.startsAt) > now ? 'SCHEDULED' : 'LIVE';
}

export const OFFER_TONE: Record<OfferState, Tone> = {
  DRAFT: 'neutral',
  SCHEDULED: 'info',
  LIVE: 'success',
  PAUSED: 'pending',
  ENDED: 'ended',
};

export type PostStatus = 'DRAFT' | 'PUBLISHED' | 'HIDDEN' | 'EXPIRED';
export type PostState = 'DRAFT' | 'SCHEDULED' | 'LIVE' | 'ENDED' | 'HIDDEN';

export function postState(p: { status: PostStatus; startsAt: string; endsAt?: string | null }, now: number): PostState {
  if (p.status === 'PUBLISHED') {
    if (p.endsAt && Date.parse(p.endsAt) <= now) return 'ENDED';
    return Date.parse(p.startsAt) > now ? 'SCHEDULED' : 'LIVE';
  }
  if (p.status === 'EXPIRED') return 'ENDED';
  return p.status;
}

export const POST_TONE: Record<PostState, Tone> = {
  DRAFT: 'neutral',
  SCHEDULED: 'info',
  LIVE: 'success',
  ENDED: 'ended',
  HIDDEN: 'danger',
};

export type RewardStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'ENDED';
export type RewardState = RewardStatus;

/** An ACTIVE or PAUSED reward past `validUntil` is over even before the nightly job writes ENDED. */
export function rewardState(r: { status: RewardStatus; validUntil: string }, now: number): RewardState {
  if (r.status !== 'DRAFT' && r.status !== 'ENDED' && Date.parse(r.validUntil) <= now) return 'ENDED';
  return r.status;
}

export const REWARD_TONE: Record<RewardState, Tone> = { DRAFT: 'neutral', ACTIVE: 'success', PAUSED: 'pending', ENDED: 'ended' };

export type NewsletterStatus = 'DRAFT' | 'SCHEDULED' | 'SENDING' | 'SENT' | 'CANCELLED';

/** Pending states carry a clock (StatusChip tone "pending"/"info"), so they never look like success. */
export const NEWSLETTER_TONE: Record<NewsletterStatus, Tone> = {
  DRAFT: 'neutral',
  SCHEDULED: 'pending',
  SENDING: 'pending',
  SENT: 'success',
  CANCELLED: 'ended',
};

/** Poll the list while a message is on its way: SENDING, or SCHEDULED to go out within 5 minutes. */
export function newsletterNeedsPoll(items: ReadonlyArray<{ status: NewsletterStatus; sendAt?: string }>, now: number): boolean {
  return items.some(
    (n) => n.status === 'SENDING' || (n.status === 'SCHEDULED' && (!n.sendAt || Date.parse(n.sendAt) - now <= 5 * 60 * 1000)),
  );
}
