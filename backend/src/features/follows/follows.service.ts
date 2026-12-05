import { Injectable } from '@nestjs/common';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { decodeCursor, encodeCursor } from '../../core/http/pagination';
import { isUuid } from '../memberships/access.service';

type LocalizedText = { en: string; ar?: string };

/** Public `Business` projection (OpenAPI #Business) for a followed business. */
export interface FollowedBusinessDto {
  id: string;
  regionId: string;
  slug: string;
  name: LocalizedText;
  description?: LocalizedText;
  category: string;
  status: 'DRAFT' | 'PENDING_REVIEW' | 'VERIFIED' | 'REJECTED' | 'SUSPENDED' | 'ARCHIVED';
  version: number;
  publicContact?: { phone?: string; email?: string; website?: string };
  ratingAverage?: number | null;
  ratingCount?: number;
}

/** Exact (microsecond) UTC timestamp text used as a cursor key, so keyset pagination never skips rows. */
const CURSOR_AT = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

function parseCursor(raw: string | undefined): { at: string; id: string } | null {
  const c = decodeCursor(raw);
  if (!c) return null;
  if (typeof c.k !== 'string' || Number.isNaN(Date.parse(c.k)) || !isUuid(c.id)) {
    throw Errors.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
  }
  return { at: c.k, id: c.id };
}

/**
 * Follows (BE-026, RQ-022): an in-app relationship with a public business. A follow NEVER grants or implies
 * marketing permission (BR-040); communication consent lives in the notifications feature and is set only
 * by an explicit, separate action. Unfollowing does not touch consent, and unsubscribing does not unfollow.
 *
 * Reads `businesses`/`reviews` read-only for the public business card (public projection, guide §3 rule 2).
 */
@Injectable()
export class FollowsService {
  constructor(private readonly db: Db) {}

  /** Follow a public (VERIFIED) business. Idempotent: following twice keeps one relationship. */
  async follow(userId: string, businessId: string): Promise<void> {
    await this.db.transaction(async () => {
      const business = await this.db.maybeOne(`SELECT id FROM businesses WHERE id = $1 AND status = 'VERIFIED'`, [businessId]);
      if (!business) throw Errors.notFound('Business not found');
      await this.db.exec(
        `INSERT INTO follows(user_id, business_id) VALUES ($1,$2) ON CONFLICT (user_id, business_id) DO NOTHING`,
        [userId, businessId],
      );
    });
  }

  /** Remove the follow only. Consent for that business stays exactly as the customer set it. Safe to repeat. */
  async unfollow(userId: string, businessId: string): Promise<void> {
    await this.db.exec(`DELETE FROM follows WHERE user_id = $1 AND business_id = $2`, [userId, businessId]);
  }

  async isFollowing(userId: string, businessId: string): Promise<boolean> {
    const row = await this.db.maybeOne(`SELECT 1 AS x FROM follows WHERE user_id = $1 AND business_id = $2`, [userId, businessId]);
    return !!row;
  }

  /** Own follows, newest first (cursor pagination with id tiebreaker). */
  async list(userId: string, page: { cursor?: string; limit: number }): Promise<{ items: FollowedBusinessDto[]; nextCursor: string | null }> {
    const cursor = parseCursor(page.cursor);
    const rows = await this.db.query(
      `SELECT f.id AS follow_id, ${CURSOR_AT('f.created_at')} AS cursor_at,
              b.id, b.region_id, b.slug, b.name_en, b.name_ar, b.description_en, b.description_ar, b.category,
              b.status, b.version, b.public_contact, rv.rating_count, rv.rating_average
         FROM follows f
         JOIN businesses b ON b.id = f.business_id
         LEFT JOIN LATERAL (
           SELECT count(*)::int AS rating_count, round(avg(r.rating)::numeric, 2)::float8 AS rating_average
             FROM reviews r WHERE r.business_id = b.id AND r.status = 'PUBLISHED'
         ) rv ON true
        WHERE f.user_id = $1
          AND ($2::timestamptz IS NULL OR (f.created_at, f.id) < ($2::timestamptz, $3::uuid))
        ORDER BY f.created_at DESC, f.id DESC
        LIMIT $4`,
      [userId, cursor?.at ?? null, cursor?.id ?? null, page.limit + 1],
    );
    const items = rows.slice(0, page.limit);
    const last = items[items.length - 1];
    const nextCursor = rows.length > page.limit && last ? encodeCursor({ k: last.cursor_at, id: last.follow_id }) : null;
    return { items: items.map(toBusinessDto), nextCursor };
  }
}

function localized(en: unknown, ar: unknown): LocalizedText | undefined {
  if (typeof en !== 'string' || en.length === 0) return undefined;
  return typeof ar === 'string' && ar.length > 0 ? { en, ar } : { en };
}

function toBusinessDto(r: Row): FollowedBusinessDto {
  const dto: FollowedBusinessDto = {
    id: r.id,
    regionId: r.region_id,
    slug: r.slug,
    name: localized(r.name_en, r.name_ar) ?? { en: r.slug },
    category: r.category,
    status: r.status,
    version: r.version,
    ratingAverage: r.rating_count > 0 ? r.rating_average : null,
    ratingCount: r.rating_count ?? 0,
  };
  const description = localized(r.description_en, r.description_ar);
  if (description) dto.description = description;
  const contact = (r.public_contact ?? {}) as Record<string, unknown>;
  const publicContact: NonNullable<FollowedBusinessDto['publicContact']> = {};
  for (const key of ['phone', 'email', 'website'] as const) if (typeof contact[key] === 'string' && contact[key]) publicContact[key] = contact[key] as string;
  if (Object.keys(publicContact).length) dto.publicContact = publicContact;
  return dto;
}
