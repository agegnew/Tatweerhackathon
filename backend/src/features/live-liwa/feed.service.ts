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
  cursor?: string;
  limit: number;
}

/**
 * Public Live Liwa feed (listFeed). Read-only projection over published rows owned by other features
 * (businesses, branches, media_assets, products, offers, follows — guide §3.2); it never writes them and
 * keeps no server-side cache, so suspension, moderation, unpublishing, expiry and media rejection take
 * effect on the next request.
 *
 * A post is shown only when ALL hold at request time: status PUBLISHED and not moderation-hidden; inside its
 * window (starts_at ≤ now < ends_at); its business is VERIFIED and in the post's region; the region is
 * ACTIVE; its media (if any) is still an APPROVED image or ≤60 s video of the same business; its branch (if
 * any) is ACTIVE; its product (if any) is ACTIVE; its offer (if any) is PUBLISHED with non-ended published
 * terms. Ranking is transparent and identical for every visitor: first publication time (newest first) with
 * the id as tiebreaker — no paid placement, engagement counters or personal tracking. `following` narrows the
 * same feed to businesses the caller follows; no view or interaction is recorded.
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
      `SELECT p.*, ${cursorInstantSql('p.published_at')} AS sort_key
         FROM posts p
         JOIN businesses b ON b.id = p.business_id AND b.status = 'VERIFIED' AND b.region_id = p.region_id
         JOIN regions r ON r.id = p.region_id AND r.status = 'ACTIVE'
        WHERE p.region_id = $1
          AND p.status = 'PUBLISHED' AND NOT p.moderation_hidden AND p.published_at IS NOT NULL
          AND p.starts_at <= $2 AND (p.ends_at IS NULL OR p.ends_at > $2)
          AND (p.media_id IS NULL OR EXISTS (
                SELECT 1 FROM media_assets m
                 WHERE m.id = p.media_id AND m.business_id = p.business_id AND m.status = 'APPROVED'
                   AND m.approved_object_key IS NOT NULL AND m.kind IN ('IMAGE','VIDEO')
                   AND (m.kind <> 'VIDEO' OR m.duration_seconds BETWEEN 1 AND ${MAX_VIDEO_SECONDS})))
          AND (p.branch_id IS NULL OR EXISTS (
                SELECT 1 FROM branches br
                 WHERE br.id = p.branch_id AND br.business_id = p.business_id AND br.status = 'ACTIVE'
                   AND (br.valid_until IS NULL OR br.valid_until > $2)))
          AND (p.product_id IS NULL OR EXISTS (
                SELECT 1 FROM products pr WHERE pr.id = p.product_id AND pr.business_id = p.business_id AND pr.status = 'ACTIVE'))
          AND (p.offer_id IS NULL OR EXISTS (
                SELECT 1 FROM offers o
                 WHERE o.id = p.offer_id AND o.business_id = p.business_id AND o.status = 'PUBLISHED'
                   AND EXISTS (SELECT 1 FROM offer_versions ov WHERE ov.offer_id = o.id AND ov.published_at IS NOT NULL AND ov.ends_at > $2)))
          AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM follows f WHERE f.user_id = $3::uuid AND f.business_id = p.business_id))
          AND ($4::timestamptz IS NULL OR (p.published_at, p.id) < ($4::timestamptz, $5::uuid))
        ORDER BY p.published_at DESC, p.id DESC
        LIMIT $6`,
      [query.regionId, now, query.followerUserId ?? null, cursor?.k ?? null, cursor?.id ?? null, query.limit + 1],
    );
    const page = paginate(rows, query.limit, (r) => r.sort_key);
    const media = await this.media.publicMedia(page.items.map((r) => r.media_id as string | null).filter((m): m is string => !!m));
    return { items: page.items.map((r) => toPostDto(r, media, 'PUBLISHED')), nextCursor: page.nextCursor };
  }
}
