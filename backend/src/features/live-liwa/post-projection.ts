import { Row } from '../../core/database/db';
import { PublicMediaDto } from '../media/media.service';
import { localized, LocalizedTextDto } from './content.schemas';
import { PostKind } from './posts.schemas';

export type PostStatus = 'DRAFT' | 'PUBLISHED' | 'HIDDEN' | 'EXPIRED';

/** The publishing business as shown on public post cards (feed items and the public post page). */
export interface PostBusinessDto {
  id: string;
  name: LocalizedTextDto;
  slug: string;
}

/** OpenAPI Post (additionalProperties: false — the version travels in the ETag header only). */
export interface PostDto {
  id: string;
  businessId: string;
  branchId?: string;
  kind: PostKind;
  title: LocalizedTextDto;
  body?: LocalizedTextDto;
  mediaId?: string;
  offerId?: string;
  productId?: string;
  startsAt: string;
  endsAt?: string;
  status: PostStatus;
  media?: { id: string; kind: 'IMAGE' | 'VIDEO'; url: string; altText: LocalizedTextDto; durationSeconds?: number };
  /** Public reads only (listFeed, getPublicPost): who published it. */
  business?: PostBusinessDto;
}

/**
 * Lifecycle position of a stored post at `now` (moderation is a separate overlay):
 * DRAFT (never published) · UNPUBLISHED (status HIDDEN: removed by the merchant) · SCHEDULED (published,
 * window not started) · LIVE (published, inside its window) · EXPIRED (window ended; history only).
 */
export type PostLifecycle = 'DRAFT' | 'UNPUBLISHED' | 'SCHEDULED' | 'LIVE' | 'EXPIRED';

export function postLifecycle(row: Row, now: Date): PostLifecycle {
  if (row.status === 'DRAFT') return 'DRAFT';
  if (row.status === 'HIDDEN') return 'UNPUBLISHED';
  if (row.status === 'EXPIRED') return 'EXPIRED';
  if (row.ends_at && (row.ends_at as Date).getTime() <= now.getTime()) return 'EXPIRED';
  return (row.starts_at as Date).getTime() > now.getTime() ? 'SCHEDULED' : 'LIVE';
}

/**
 * Status shown to the owner: a moderation hide reads HIDDEN whatever the merchant state; a published post
 * whose window ended reads EXPIRED even before the expiry job has persisted it.
 */
export function displayStatus(row: Row, now: Date): PostStatus {
  if (row.moderation_hidden) return 'HIDDEN';
  const life = postLifecycle(row, now);
  if (life === 'EXPIRED') return 'EXPIRED';
  return row.status as PostStatus;
}

/** Maps a posts row. Media appears only when it is currently publicly approved (others are omitted). */
export function toPostDto(row: Row, media: Map<string, PublicMediaDto>, status: PostStatus): PostDto {
  const title = localized(row.title_en, row.title_ar);
  const dto: PostDto = {
    id: row.id,
    businessId: row.business_id,
    kind: row.kind,
    title,
    startsAt: (row.starts_at as Date).toISOString(),
    status,
  };
  if (row.branch_id) dto.branchId = row.branch_id;
  if (row.body_en) dto.body = localized(row.body_en, row.body_ar);
  if (row.media_id) dto.mediaId = row.media_id;
  if (row.offer_id) dto.offerId = row.offer_id;
  if (row.product_id) dto.productId = row.product_id;
  if (row.ends_at) dto.endsAt = (row.ends_at as Date).toISOString();
  const m = row.media_id ? media.get(row.media_id) : undefined;
  if (m) {
    dto.media = { id: m.id, kind: m.kind, url: m.url, altText: m.altText ?? title };
    if (m.durationSeconds) dto.media.durationSeconds = m.durationSeconds;
  }
  // Public projections select the business's public identity (aliased business_*); management reads do not.
  if (typeof row.business_slug === 'string' && typeof row.business_name_en === 'string') {
    dto.business = { id: row.business_id, name: localized(row.business_name_en, row.business_name_ar), slug: row.business_slug };
  }
  return dto;
}
