import { Injectable } from '@nestjs/common';
import { Db } from '../../core/database/db';

export type ReportableType = 'BUSINESS' | 'PRODUCT' | 'POST' | 'REVIEW' | 'EVENT';

export interface ContentSnapshot {
  title?: string;
  text?: string;
  mediaIds?: string[];
}

export interface ResolvedContent {
  regionId: string;
  businessId: string | null;
  authorUserId: string | null;
  snapshot: ContentSnapshot;
}

/**
 * Resolves a reported resource to its region, owning business, author and a sanitized snapshot of what is
 * publicly visible right now. Only currently visible content can be reported (hidden, draft and unknown
 * resources resolve to null → 404). The region always comes from the resource, never from the reporter.
 *
 * This is a named, read-only cross-feature administrative query (14-SECURITY §3) over published rows of
 * tables owned by catalog (products), content (posts), reviews and events; it never writes them. Owning
 * features react to `moderation.decided` events instead.
 */
@Injectable()
export class ContentResolver {
  constructor(private readonly db: Db) {}

  async resolve(type: ReportableType, id: string): Promise<ResolvedContent | null> {
    const row = await this.db.maybeOne(QUERIES[type], [id]);
    if (!row) return null;
    const snapshot: ContentSnapshot = {};
    if (row.title) snapshot.title = clip(String(row.title), 500);
    if (row.text) snapshot.text = clip(String(row.text), 10_000);
    const mediaIds = ((row.media_ids ?? []) as Array<string | null>).filter((m): m is string => !!m);
    if (mediaIds.length) snapshot.mediaIds = mediaIds;
    return { regionId: row.region_id, businessId: row.business_id ?? null, authorUserId: row.author_user_id ?? null, snapshot };
  }
}

function clip(s: string, max: number): string {
  // Plain text only: strip control characters (keep newlines/tabs), bound the length.
  // eslint-disable-next-line no-control-regex
  const clean = s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  return clean.length > max ? clean.slice(0, max) : clean;
}

const QUERIES: Record<ReportableType, string> = {
  BUSINESS: `
    SELECT b.region_id, b.id AS business_id, NULL::uuid AS author_user_id, b.name_en AS title, b.description_en AS text,
           ARRAY[b.logo_media_id, b.cover_media_id] AS media_ids
      FROM businesses b WHERE b.id = $1 AND b.status = 'VERIFIED'`,
  PRODUCT: `
    SELECT b.region_id, b.id AS business_id, NULL::uuid AS author_user_id, p.name_en AS title, p.description_en AS text,
           COALESCE((SELECT array_agg(pm.media_id ORDER BY pm.sort_order, pm.media_id) FROM product_media pm WHERE pm.product_id = p.id), '{}') AS media_ids
      FROM products p JOIN businesses b ON b.id = p.business_id
     WHERE p.id = $1 AND p.status = 'ACTIVE' AND b.status = 'VERIFIED'`,
  POST: `
    SELECT po.region_id, po.business_id, NULL::uuid AS author_user_id, po.title_en AS title, po.body_en AS text, ARRAY[po.media_id] AS media_ids
      FROM posts po JOIN businesses b ON b.id = po.business_id
     WHERE po.id = $1 AND po.status = 'PUBLISHED' AND b.status = 'VERIFIED'`,
  REVIEW: `
    SELECT b.region_id, rv.business_id, rv.user_id AS author_user_id, 'Rating ' || rv.rating || '/5' AS title, rv.body AS text,
           '{}'::uuid[] AS media_ids
      FROM reviews rv JOIN businesses b ON b.id = rv.business_id
     WHERE rv.id = $1 AND rv.status = 'PUBLISHED'`,
  EVENT: `
    SELECT e.region_id, e.business_id, e.created_by AS author_user_id, e.title_en AS title,
           COALESCE(e.details->>'description', e.details->>'en', '') AS text, '{}'::uuid[] AS media_ids
      FROM events e WHERE e.id = $1 AND e.status = 'PUBLISHED'`,
};
