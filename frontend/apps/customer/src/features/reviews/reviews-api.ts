'use client';

// Review shapes as the API returns them, and two small client memories:
// - the reviews version: public review reads are cached by the browser for 60 s, so after the visitor posts or edits a
//   review the store page adds `v=<version>` (the API ignores unknown keys there) to read fresh data at once;
// - which review belongs to which order, for APIs that do not put `reviewId` on the order (ids only, no content).
import { useSyncExternalStore } from 'react';

export type Assurance = 'MERCHANT_CONFIRMED' | 'PROVIDER_VERIFIED' | 'SIMULATED';

export interface Review {
  id: string;
  businessId: string;
  authorDisplayName: string;
  rating: number;
  body: string;
  createdAt: string;
  assurance: Assurance | string;
  purchaseRefunded: boolean;
  status: 'PUBLISHED' | 'HIDDEN' | 'REMOVED_BY_AUTHOR' | string;
  /** Public reads send the reply text; some projections send `{ body, repliedAt }`. */
  reply?: string | { body?: string; repliedAt?: string } | null;
}

export interface MyReview extends Review {
  orderId: string;
}

/** The fields of an order this feature reads (GET /v1/orders/{id}, /v1/me/orders). */
export interface ReviewableOrder {
  id: string;
  businessId: string;
  status: string;
  financialStatus?: string;
  canReview?: boolean;
  reviewId?: string;
}

export function replyText(review: Pick<Review, 'reply'>): string {
  const r = review.reply;
  if (!r) return '';
  return (typeof r === 'string' ? r : (r.body ?? '')).trim();
}

export type Rating = 1 | 2 | 3 | 4 | 5;
export const RATINGS: readonly Rating[] = [1, 2, 3, 4, 5];
export const LEVEL_KEYS = ['poor', 'fair', 'good', 'veryGood', 'excellent'] as const;
export type LevelKey = (typeof LEVEL_KEYS)[number];
export const levelOf = (rating: Rating): LevelKey => LEVEL_KEYS[rating - 1];

// ---------- reviews version ----------

const VERSION_KEY = 'liwa.reviewsVersion';
let version: number | null = null;
const listeners = new Set<() => void>();

function readVersion(): number {
  if (version === null) {
    let saved = 0;
    try {
      saved = Number(window.sessionStorage.getItem(VERSION_KEY)) || 0;
    } catch {
      // Storage blocked: fresh reads only for this page's life.
    }
    version = saved;
  }
  return version;
}

/** Call after the visitor creates or edits a review: the next reads of reviews and ratings skip the browser cache. */
export function bumpReviewsVersion(): void {
  version = Date.now();
  try {
    window.sessionStorage.setItem(VERSION_KEY, String(version));
  } catch {
    // Storage blocked: the in-memory version still works until a reload.
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useReviewsVersion(): number {
  return useSyncExternalStore(subscribe, readVersion, () => 0);
}

/** `v=<version>` for a review or business read, or '' when nothing changed. `sep` is '?' or '&'. */
export function reviewsVersionQuery(sep: '?' | '&' = '?'): string {
  const v = typeof window === 'undefined' ? 0 : readVersion();
  return v ? `${sep}v=${v}` : '';
}

// ---------- order → review id (fallback) ----------

const MINE_KEY = 'liwa.myReviews.v1';

function readMine(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(MINE_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function rememberMyReview(orderId: string, reviewId: string): void {
  try {
    const mine = readMine();
    delete mine[orderId]; // re-added last, so the newest 50 are the ones kept
    mine[orderId] = reviewId;
    // Ids only, and only the latest 50.
    const entries = Object.entries(mine).slice(-50);
    window.localStorage.setItem(MINE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Storage blocked: the order's own reviewId (newer APIs) still works.
  }
}

export function storedReviewId(orderId: string): string | undefined {
  if (typeof window === 'undefined') return undefined;
  return readMine()[orderId];
}
