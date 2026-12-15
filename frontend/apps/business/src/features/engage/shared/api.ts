// Typed calls of the engage area (reviews, offers, passport rewards, Live Liwa posts, newsletters), checked against the
// local API on 15 Dec 2026. Every write takes the caller's Idempotency-Key (one per user intent, see useIntentKey).
// Planned backend additions (_backend-additions.md A8, B10, B11) are read defensively: when a field or route is missing,
// the screens fall back to what the spec describes.
import type {
  Challenge as ApiChallenge,
  LocalizedText,
  Newsletter as ApiNewsletter,
  NewsletterInput as ApiNewsletterInput,
  Offer as ApiOffer,
  OfferInput as ApiOfferInput,
  Page,
  Post as ApiPost,
  PostInput as ApiPostInput,
  Product,
  RewardDefinition as ApiReward,
  RewardInput as ApiRewardInput,
  AiDraft,
} from '@liwa/api-client';
import { api, isApiError } from '@/core/api';

const enc = encodeURIComponent;
const biz = (businessId: string) => `/businesses/${enc(businessId)}`;
const MAX_PAGES = 20;

export type { LocalizedText };

/** Read every page of a list (limit 100). Offers and posts reject unknown query params, so only cursor + limit. */
export async function readAll<T>(path: string, signal?: AbortSignal, query: Record<string, string | number | undefined> = {}): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const res: Page<T> = await api.get<Page<T>>(path, { signal, query: { ...query, limit: 100, cursor: cursor ?? undefined } });
    out.push(...res.data);
    cursor = res.page?.nextCursor ?? null;
    if (!cursor) break;
  }
  return out;
}

/** A route the running API does not have yet (planned addition): 404 "Cannot GET …" or 405. */
export function isMissingRoute(err: unknown): boolean {
  return isApiError(err) && (err.status === 405 || (err.status === 404 && /^Cannot (GET|POST|PUT|PATCH|DELETE) /.test(err.message)));
}

// ---------------------------------------------------------------------------------------------------------------
// Reviews (FE-022 merchant half)
// ---------------------------------------------------------------------------------------------------------------

export type Assurance = 'MERCHANT_CONFIRMED' | 'PROVIDER_VERIFIED' | 'SIMULATED';

/** One review as the merchant sees it (managed A8 shape; the public list is normalised into it). */
export interface EngageReview {
  id: string;
  authorDisplayName: string;
  rating: number;
  body: string;
  createdAt: string;
  assurance: Assurance;
  purchaseRefunded: boolean;
  /** PUBLISHED, or HIDDEN by a Liwa moderator (managed list only). */
  status: 'PUBLISHED' | 'HIDDEN' | 'REMOVED_BY_AUTHOR';
  reply: { body: string; repliedAt: string | null } | null;
}

export interface ReviewsPage {
  items: EngageReview[];
  nextCursor: string | null;
  /** Every review still waiting for a reply (managed list); undefined on the public fallback. */
  unansweredCount?: number;
  /** 'managed' = the private inbox (includes hidden reviews); 'public' = the public list (published only). */
  source: 'managed' | 'public';
}

type RawReview = Omit<EngageReview, 'reply'> & { reply?: string | { body: string; repliedAt?: string } | null };

export function normaliseReview(r: RawReview): EngageReview {
  const reply = r.reply;
  return {
    ...r,
    reply:
      reply === undefined || reply === null
        ? null
        : typeof reply === 'string'
          ? { body: reply, repliedAt: null }
          : { body: reply.body, repliedAt: reply.repliedAt ?? null },
  };
}

/** Remembered for this page load once the running API answered "no such route". */
let managedReviewsMissing = false;

/** The business is not VERIFIED: the public list answers 404 and the managed one is not there yet. */
export class ReviewsNotPublicError extends Error {
  constructor() {
    super('Reviews appear once the business is verified');
    this.name = 'ReviewsNotPublicError';
  }
}

/**
 * The review inbox: `GET …/management/reviews` (A8, private, includes HIDDEN, `unansweredCount`), else the public list
 * read past the browser cache (it is `public, max-age=60` and would show a reply that was just changed as stale).
 */
export async function fetchReviews(
  businessId: string,
  o: { cursor?: string | null; limit?: number; unanswered?: boolean; signal?: AbortSignal } = {},
): Promise<ReviewsPage> {
  const limit = o.limit ?? 50;
  if (!managedReviewsMissing) {
    try {
      const res = await api.get<{ data: RawReview[]; page?: { nextCursor: string | null; unansweredCount?: number } }>(
        `${biz(businessId)}/management/reviews`,
        { signal: o.signal, query: { limit, cursor: o.cursor ?? undefined, unanswered: o.unanswered ? 'true' : undefined } },
      );
      return {
        items: res.data.map(normaliseReview),
        nextCursor: res.page?.nextCursor ?? null,
        unansweredCount: typeof res.page?.unansweredCount === 'number' ? res.page.unansweredCount : undefined,
        source: 'managed',
      };
    } catch (err) {
      if (!isMissingRoute(err)) throw err;
      managedReviewsMissing = true;
    }
  }
  try {
    const res = await api.get<Page<RawReview>>(`${biz(businessId)}/reviews`, {
      signal: o.signal,
      query: { limit, cursor: o.cursor ?? undefined },
      headers: { 'cache-control': 'no-cache' },
    });
    const items = res.data.map(normaliseReview);
    return { items: o.unanswered ? items.filter((r) => !r.reply) : items, nextCursor: res.page?.nextCursor ?? null, source: 'public' };
  } catch (err) {
    if (isApiError(err) && err.status === 404) throw new ReviewsNotPublicError();
    throw err;
  }
}

/** POST …/reviews/{id}/reply — a repeat replaces the reply. The answer is the public Review (reply as text). */
export async function replyToReview(businessId: string, reviewId: string, body: string, idempotencyKey: string): Promise<EngageReview> {
  const res = await api.post<{ data: RawReview }>(`${biz(businessId)}/reviews/${enc(reviewId)}/reply`, { body }, { idempotencyKey });
  return normaliseReview(res.data);
}

export type ReportResource = 'REVIEW' | 'POST' | 'PRODUCT' | 'BUSINESS' | 'EVENT';

/** POST /reports — any signed-in member; never hides anything by itself. */
export async function reportContent(
  body: { resourceType: ReportResource; resourceId: string; reason: string },
  idempotencyKey: string,
): Promise<{ accepted: boolean; reference: string }> {
  return (await api.post<{ data: { accepted: boolean; reference: string } }>('/reports', body, { idempotencyKey })).data;
}

// ---------------------------------------------------------------------------------------------------------------
// Offers (FE-025)
// ---------------------------------------------------------------------------------------------------------------

/** Managed offer; `usage` is the planned B10 addition (counts only). */
export type Offer = ApiOffer & { usage?: { applied: number; reserved: number } };
export type OfferInput = ApiOfferInput;
export type OfferKind = Offer['kind'];
export type OfferAudience = Offer['rules']['audience'];

export function fetchOffers(businessId: string, signal?: AbortSignal): Promise<Offer[]> {
  return readAll<Offer>(`${biz(businessId)}/management/offers`, signal);
}

export async function createOffer(businessId: string, body: OfferInput, idempotencyKey: string): Promise<Offer> {
  return (await api.post<{ data: Offer }>(`${biz(businessId)}/offers`, body, { idempotencyKey })).data;
}

/** Full body every time; If-Match is required (the Offer body carries `version`). */
export async function updateOffer(businessId: string, offerId: string, body: OfferInput, version: number): Promise<Offer> {
  return (await api.patch<{ data: Offer }>(`${biz(businessId)}/offers/${enc(offerId)}`, body, { ifMatch: version })).data;
}

export async function publishOffer(businessId: string, offerId: string, idempotencyKey: string): Promise<Offer> {
  return (await api.post<{ data: Offer }>(`${biz(businessId)}/offers/${enc(offerId)}/publish`, {}, { idempotencyKey })).data;
}

export async function pauseOffer(businessId: string, offerId: string, idempotencyKey: string): Promise<Offer> {
  return (await api.post<{ data: Offer }>(`${biz(businessId)}/offers/${enc(offerId)}/pause`, {}, { idempotencyKey })).data;
}

// ---------------------------------------------------------------------------------------------------------------
// Catalog (read-only, for the product pickers) and AI writing help
// ---------------------------------------------------------------------------------------------------------------

export type CatalogProduct = Pick<Product, 'id' | 'name' | 'status' | 'variants'>;

/** Every product with its options (products.read). */
export function fetchCatalog(businessId: string, signal?: AbortSignal): Promise<CatalogProduct[]> {
  return readAll<CatalogProduct>(`${biz(businessId)}/catalog`, signal);
}

/** AI caption from the product's saved facts (content.write). Never saved or published by the server. */
export async function createAiDraft(
  businessId: string,
  body: { productId: string; targetLocale: 'en' | 'ar'; instructions?: string },
  idempotencyKey: string,
  signal?: AbortSignal,
): Promise<AiDraft> {
  return (await api.post<{ data: AiDraft }>(`${biz(businessId)}/content-drafts`, body, { idempotencyKey, signal, timeoutMs: 45_000 })).data;
}

// ---------------------------------------------------------------------------------------------------------------
// Passport rewards and challenges
// ---------------------------------------------------------------------------------------------------------------

export type Reward = ApiReward & { challengeId?: string };
export type RewardInput = ApiRewardInput;
export type RewardKind = Reward['kind'];
export type Challenge = ApiChallenge;

export function fetchRewards(businessId: string, signal?: AbortSignal): Promise<Reward[]> {
  return readAll<Reward>(`${biz(businessId)}/management/rewards`, signal);
}

export async function createReward(businessId: string, body: RewardInput, idempotencyKey: string): Promise<Reward> {
  return (await api.post<{ data: Reward }>(`${biz(businessId)}/rewards`, body, { idempotencyKey })).data;
}

/** Drafts only (409 REWARD_NOT_DRAFT otherwise). No If-Match. */
export async function updateRewardDraft(businessId: string, rewardId: string, body: RewardInput): Promise<Reward> {
  return (await api.patch<{ data: Reward }>(`${biz(businessId)}/rewards/${enc(rewardId)}`, body)).data;
}

export async function activateReward(businessId: string, rewardId: string, idempotencyKey: string): Promise<Reward> {
  return (await api.post<{ data: Reward }>(`${biz(businessId)}/rewards/${enc(rewardId)}/activate`, undefined, { idempotencyKey })).data;
}

export async function pauseReward(businessId: string, rewardId: string, idempotencyKey: string): Promise<Reward> {
  return (await api.post<{ data: Reward }>(`${biz(businessId)}/rewards/${enc(rewardId)}/pause`, undefined, { idempotencyKey })).data;
}

/** Regional challenges (public) plus this shop's own ones (rewards.read). */
export async function fetchChallenges(businessId: string, regionId: string, signal?: AbortSignal): Promise<{ regional: Challenge[]; shop: Challenge[] }> {
  const [regional, shop] = await Promise.all([
    readAll<Challenge>('/challenges', signal, { regionId }),
    readAll<Challenge>(`${biz(businessId)}/challenges`, signal).catch((err: unknown) => {
      if (isApiError(err) && (err.status === 403 || err.status === 404)) return [] as Challenge[];
      throw err;
    }),
  ]);
  return { regional, shop };
}

// ---------------------------------------------------------------------------------------------------------------
// Live Liwa posts (FE-027 merchant half)
// ---------------------------------------------------------------------------------------------------------------

export type Post = ApiPost;
export type PostInput = ApiPostInput;
export type PostKind = Post['kind'];

/** A post write answer plus its ETag (the Post body has no version; If-Match is optional for posts). */
export interface PostWrite {
  post: Post;
  etag: number | undefined;
}

export function fetchPosts(businessId: string, signal?: AbortSignal): Promise<Post[]> {
  return readAll<Post>(`${biz(businessId)}/management/posts`, signal);
}

export async function createPost(businessId: string, body: PostInput, idempotencyKey: string): Promise<PostWrite> {
  const res = await api.requestMeta<{ data: Post }>('POST', `${biz(businessId)}/posts`, { body, idempotencyKey });
  return { post: res.body.data, etag: res.etag };
}

/** PATCH is a full replacement: an omitted optional field is cleared. */
export async function updatePost(businessId: string, postId: string, body: PostInput, etag: number | undefined): Promise<PostWrite> {
  const res = await api.requestMeta<{ data: Post }>('PATCH', `${biz(businessId)}/posts/${enc(postId)}`, { body, ifMatch: etag });
  return { post: res.body.data, etag: res.etag };
}

export async function publishPost(businessId: string, postId: string, idempotencyKey: string): Promise<PostWrite> {
  const res = await api.requestMeta<{ data: Post }>('POST', `${biz(businessId)}/posts/${enc(postId)}/publish`, { body: {}, idempotencyKey });
  return { post: res.body.data, etag: res.etag };
}

export async function unpublishPost(businessId: string, postId: string, reason: string, idempotencyKey: string): Promise<PostWrite> {
  const res = await api.requestMeta<{ data: Post }>('POST', `${biz(businessId)}/posts/${enc(postId)}/unpublish`, { body: { reason }, idempotencyKey });
  return { post: res.body.data, etag: res.etag };
}

// ---------------------------------------------------------------------------------------------------------------
// Newsletters (FE-031 merchant half)
// ---------------------------------------------------------------------------------------------------------------

/** Newsletter; `delivery` is the planned B11 addition (present once sending started). */
export type Newsletter = ApiNewsletter & { delivery?: { sent: number; failed: number; suppressed: number } };
export type NewsletterInput = ApiNewsletterInput;
export type NewsletterAudience = Newsletter['audience'];
export type NewsletterChannel = Exclude<Newsletter['channel'], 'PUSH'>;

export async function fetchNewsletters(
  businessId: string,
  o: { cursor?: string | null; signal?: AbortSignal } = {},
): Promise<{ items: Newsletter[]; nextCursor: string | null }> {
  const res = await api.get<Page<Newsletter>>(`${biz(businessId)}/management/newsletters`, {
    signal: o.signal,
    query: { limit: 50, cursor: o.cursor ?? undefined },
  });
  return { items: res.data, nextCursor: res.page?.nextCursor ?? null };
}

/** Creates a DRAFT and returns the live eligible count (the draft is the preview). VERIFIED business only. */
export async function createNewsletter(businessId: string, body: NewsletterInput, idempotencyKey: string): Promise<Newsletter> {
  return (await api.post<{ data: Newsletter }>(`${biz(businessId)}/newsletters`, body, { idempotencyKey })).data;
}

/** 202 → SCHEDULED (sendAt = max(sendAt, now)); the worker sends it. Never "sent" before the list says SENT. */
export async function sendNewsletter(businessId: string, newsletterId: string, idempotencyKey: string): Promise<Newsletter> {
  return (await api.post<{ data: Newsletter }>(`${biz(businessId)}/newsletters/${enc(newsletterId)}/send`, undefined, { idempotencyKey })).data;
}

export async function cancelNewsletter(businessId: string, newsletterId: string, idempotencyKey: string): Promise<Newsletter> {
  return (await api.post<{ data: Newsletter }>(`${biz(businessId)}/newsletters/${enc(newsletterId)}/cancel`, undefined, { idempotencyKey })).data;
}
