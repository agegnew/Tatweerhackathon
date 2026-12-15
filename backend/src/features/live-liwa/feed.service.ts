import { Injectable } from '@nestjs/common';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { decodeCursor, paginate } from '../../core/http/pagination';
import { MAX_VIDEO_SECONDS } from '../media/media.policy';
import { MediaService } from '../media/media.service';
import { isUuid } from '../memberships/access.service';
import { CURSOR_INSTANT_RE, cursorInstantSql } from './content.schemas';
import { PostDto, toPostDto } from './post-projection';

export interface FeedQuery {
  regionId: string;
  /** Set only for `following=true`: the caller's own user id (never another user's). */
  followerUserId?: string;
  /** Narrows the feed to one business (its storefront "Live" strip). */
  businessId?: string;
  cursor?: string;
  limit: number;
}

/** Public identity of the publishing business, selected next to `p.*` (read by toPostDto). */
const POST_BUSINESS_COLUMNS = `b.name_en AS business_name_en, b.name_ar AS business_name_ar, b.slug AS business_slug`;

/**
 * Link conditions a LIVE post must meet at instant `$now` (SQL over alias `p`): its media (if any) is still an
 * APPROVED image or ≤60 s video of the same business; its branch (if any) is ACTIVE and not past its validity; its
 * product (if any) is ACTIVE and not hidden by moderation; its offer (if any) is PUBLISHED with non-ended terms.
 */
function liveLinksVisible(now: string): string {
  return `(p.media_id IS NULL OR EXISTS (
            SELECT 1 FROM media_assets m
             WHERE m.id = p.media_id AND m.business_id = p.business_id AND m.status = 'APPROVED'
               AND m.approved_object_key IS NOT NULL AND m.kind IN ('IMAGE','VIDEO')
               AND (m.kind <> 'VIDEO' OR m.duration_seconds BETWEEN 1 AND ${MAX_VIDEO_SECONDS})))
      AND (p.branch_id IS NULL OR EXISTS (
            SELECT 1 FROM branches br
             WHERE br.id = p.branch_id AND br.business_id = p.business_id AND br.status = 'ACTIVE'
               AND (br.valid_until IS NULL OR br.valid_until > ${now})))
      AND (p.product_id IS NULL OR EXISTS (
            SELECT 1 FROM products pr WHERE pr.id = p.product_id AND pr.business_id = p.business_id AND pr.status = 'ACTIVE'
               AND NOT pr.moderation_hidden))
      AND (p.offer_id IS NULL OR EXISTS (
            SELECT 1 FROM offers o
             WHERE o.id = p.offer_id AND o.business_id = p.business_id AND o.status = 'PUBLISHED'
               AND EXISTS (SELECT 1 FROM offer_versions ov WHERE ov.offer_id = o.id AND ov.published_at IS NOT NULL AND ov.ends_at > ${now})))`;
}

/**
 * Public Live Liwa feed (listFeed) and single post page (getPublicPost). Read-only projection over published rows
 * owned by other features (businesses, branches, media_assets, products, offers, follows — guide §3.2); it never
 * writes them and keeps no server-side cache, so suspension, moderation, unpublishing, expiry and media rejection
 * take effect on the next request.
 *
 * A post is in the feed only when ALL hold at request time: status PUBLISHED and not moderation-hidden; inside its
 * window (starts_at ≤ now < ends_at); its business is VERIFIED and in the post's region; the region is ACTIVE; and
 * its links are still visible (liveLinksVisible). Ranking is transparent and identical for every visitor: first
 * publication time (newest first) with the id as tiebreaker — no paid placement, engagement counters or personal
 * tracking. `following` narrows the same feed to businesses the caller follows; `businessId` narrows it to one
 * business; no view or interaction is recorded.
 */
@Injectable()
export class FeedService {
  constructor(
    private readonly db: Db,
    private readonly media: MediaService,
  ) {}

  async listFeed(query: FeedQuery, now = new Date()): Promise<{ items: PostDto[]; nextCursor: string | null }> {
    const cursor = decodeCursor(query.cursor);
    if (cursor && (typeof cursor.k !== 'string' || !CURSOR_INSTANT_RE.test(cursor.k) || !isUuid(cursor.id))) {
      throw Errors.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
    }
    const rows = await this.db.query<Row & { id: string; sort_key: string }>(
      `SELECT p.*, ${POST_BUSINESS_COLUMNS}, ${cursorInstantSql('p.published_at')} AS sort_key
         FROM posts p
         JOIN businesses b ON b.id = p.business_id AND b.status = 'VERIFIED' AND b.region_id = p.region_id
         JOIN regions r ON r.id = p.region_id AND r.status = 'ACTIVE'
        WHERE p.region_id = $1
          AND p.status = 'PUBLISHED' AND NOT p.moderation_hidden AND p.published_at IS NOT NULL
          AND p.starts_at <= $2 AND (p.ends_at IS NULL OR p.ends_at > $2)
          AND ${liveLinksVisible('$2')}
          AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM follows f WHERE f.user_id = $3::uuid AND f.business_id = p.business_id))
          AND ($7::uuid IS NULL OR p.business_id = $7::uuid)
          AND ($4::timestamptz IS NULL OR (p.published_at, p.id) < ($4::timestamptz, $5::uuid))
        ORDER BY p.published_at DESC, p.id DESC
        LIMIT $6`,
      [query.regionId, now, query.followerUserId ?? null, cursor?.k ?? null, cursor?.id ?? null, query.limit + 1, query.businessId ?? null],
    );
    const page = paginate(rows, query.limit, (r) => r.sort_key);
    const media = await this.media.publicMedia(page.items.map((r) => r.media_id as string | null).filter((m): m is string => !!m));
    return { items: page.items.map((r) => toPostDto(r, media, 'PUBLISHED')), nextCursor: page.nextCursor };
  }

  /**
   * getPublicPost: one post as a feed item, plus whether it is still running. A LIVE post (published, started, window
   * not ended) is readable under exactly the feed's rules. An ended post (EXPIRED, persisted or computed) stays readable
   * so a shared link can say "This post has ended"; its links are no longer re-validated and media that is not
   * publishable any more is simply omitted. Drafts, scheduled (not started) posts, posts the merchant unpublished,
   * moderation-hidden posts, posts of businesses that are not VERIFIED or of an inactive region, and unknown ids → 404.
   */
  async getPublicPost(postId: string, now = new Date()): Promise<PostDto> {
    if (!isUuid(postId)) throw Errors.notFound('Post not found');
    const row = await this.db.maybeOne<Row & { ended: boolean }>(
      `SELECT p.*, ${POST_BUSINESS_COLUMNS},
              (p.status = 'EXPIRED' OR (p.ends_at IS NOT NULL AND p.ends_at <= $2)) AS ended
         FROM posts p
         JOIN businesses b ON b.id = p.business_id AND b.status = 'VERIFIED' AND b.region_id = p.region_id
         JOIN regions r ON r.id = p.region_id AND r.status = 'ACTIVE'
        WHERE p.id = $1
          AND p.status IN ('PUBLISHED','EXPIRED') AND NOT p.moderation_hidden AND p.published_at IS NOT NULL
          AND p.starts_at <= $2
          AND ((p.status = 'EXPIRED' OR (p.ends_at IS NOT NULL AND p.ends_at <= $2)) OR ${liveLinksVisible('$2')})`,
      [postId, now],
    );
    if (!row) throw Errors.notFound('Post not found');
    const media = row.media_id ? await this.media.publicMedia([row.media_id], row.business_id) : new Map();
    return toPostDto(row, media, row.ended ? 'EXPIRED' : 'PUBLISHED');
  }
}
