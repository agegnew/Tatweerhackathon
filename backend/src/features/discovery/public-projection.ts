import { Row } from '../../core/database/db';
import { HoursInterval } from './opening-hours';

/**
 * Public discovery projections (12-API-SPECIFICATION §6). These are deliberately separate from any
 * management DTO: only published, non-sensitive fields are copied. Never add owner, membership,
 * verification, evidence, funding or private-media fields here.
 */

export interface LocalizedText {
  en: string;
  ar?: string;
}

export interface PublicMediaDto {
  id: string;
  kind: 'IMAGE' | 'VIDEO';
  url: string;
  altText: LocalizedText;
  durationSeconds?: number;
}

export interface PublicBusinessDto {
  id: string;
  regionId: string;
  slug: string;
  name: LocalizedText;
  description?: LocalizedText;
  category: string;
  status: 'VERIFIED';
  version: number;
  publicContact: { phone?: string; email?: string; website?: string };
  ratingAverage: number | null;
  ratingCount: number;
  logo?: PublicMediaDto;
  cover?: PublicMediaDto;
}

export interface PublicBranchDto {
  id: string;
  businessId: string;
  name: string;
  kind: 'PERMANENT' | 'TEMPORARY' | 'PICKUP';
  publicAddress: string;
  coordinates: { latitude: number; longitude: number };
  timezone: string;
  validFrom?: string;
  validUntil?: string;
  hours: HoursInterval[];
  status: 'ACTIVE';
  version: number;
  /** Whether the branch is open at response time (always present; false when closed or without hours). */
  isOpenNow: boolean;
}

/**
 * Approved derivatives are served from a public media path keyed by `approved_object_key`; originals and
 * non-approved assets never get a public URL (BE-008 owns serving and moderation).
 */
// Same URL shape as MediaStorage.publicUrl(): approved keys are 'public/<assetId>/<random>.<ext>'.
export const PUBLIC_MEDIA_PATH = '/v1/media/objects';

export function publicMediaUrl(publicApiBaseUrl: string, approvedObjectKey: string): string {
  const base = publicApiBaseUrl.replace(/\/+$/, '');
  return `${base}${PUBLIC_MEDIA_PATH}/${approvedObjectKey.split('/').map(encodeURIComponent).join('/')}`;
}

export function localized(en: string | null | undefined, ar: string | null | undefined): LocalizedText | undefined {
  if (!en) return undefined;
  return ar ? { en, ar } : { en };
}

const PHONE_RE = /^\+?[0-9][0-9 ()-]{3,28}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}$/;

/** Copies only the three contract fields the owner chose to publish; anything else in the jsonb is dropped. */
export function toPublicContact(raw: unknown): PublicBusinessDto['publicContact'] {
  const out: PublicBusinessDto['publicContact'] = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  if (typeof r.phone === 'string' && r.phone.length <= 30 && PHONE_RE.test(r.phone)) out.phone = r.phone;
  if (typeof r.email === 'string' && r.email.length <= 320 && EMAIL_RE.test(r.email)) out.email = r.email;
  if (typeof r.website === 'string' && r.website.length <= 1000) {
    try {
      const u = new URL(r.website);
      if (u.protocol === 'https:' || u.protocol === 'http:') out.website = r.website;
    } catch {
      // not a URL: not published
    }
  }
  return out;
}

/** Maps aliased media columns (`<prefix>_id`, `_kind`, `_key`, `_alt_en`, `_alt_ar`, `_duration`). */
export function toPublicMedia(row: Row, prefix: string, baseUrl: string, fallbackAlt: string): PublicMediaDto | undefined {
  const id = row[`${prefix}_id`];
  const key = row[`${prefix}_key`];
  const kind = row[`${prefix}_kind`];
  if (!id || !key || (kind !== 'IMAGE' && kind !== 'VIDEO')) return undefined;
  const dto: PublicMediaDto = {
    id,
    kind,
    url: publicMediaUrl(baseUrl, key),
    altText: localized(row[`${prefix}_alt_en`] || fallbackAlt, row[`${prefix}_alt_ar`]) ?? { en: fallbackAlt },
  };
  const duration = Number(row[`${prefix}_duration`]);
  if (kind === 'VIDEO' && Number.isInteger(duration) && duration >= 1 && duration <= 60) dto.durationSeconds = duration;
  return dto;
}

/**
 * SQL fragment selecting the public business columns (`b`) plus approved logo/cover media (`lm`, `cm`)
 * and the published review summary (`rv`). Pair with PUBLIC_BUSINESS_JOINS.
 */
export const PUBLIC_BUSINESS_COLUMNS = `
  b.id AS business_id, b.region_id AS business_region_id, b.slug AS business_slug,
  b.name_en AS business_name_en, b.name_ar AS business_name_ar,
  b.description_en AS business_description_en, b.description_ar AS business_description_ar,
  b.category AS business_category, b.version AS business_version, b.public_contact AS business_public_contact,
  lm.id AS logo_id, lm.kind AS logo_kind, lm.approved_object_key AS logo_key, lm.alt_text_en AS logo_alt_en,
  lm.alt_text_ar AS logo_alt_ar, lm.duration_seconds AS logo_duration,
  cm.id AS cover_id, cm.kind AS cover_kind, cm.approved_object_key AS cover_key, cm.alt_text_en AS cover_alt_en,
  cm.alt_text_ar AS cover_alt_ar, cm.duration_seconds AS cover_duration,
  rv.rating_average, rv.rating_count`;

/** Only APPROVED media with an approved derivative that belongs to the same business is joined. */
export const PUBLIC_BUSINESS_JOINS = `
  LEFT JOIN media_assets lm ON lm.id = b.logo_media_id AND lm.business_id = b.id AND lm.status = 'APPROVED'
        AND lm.approved_object_key IS NOT NULL AND lm.kind IN ('IMAGE','VIDEO')
  LEFT JOIN media_assets cm ON cm.id = b.cover_media_id AND cm.business_id = b.id AND cm.status = 'APPROVED'
        AND cm.approved_object_key IS NOT NULL AND cm.kind IN ('IMAGE','VIDEO')
  LEFT JOIN LATERAL (
    SELECT round(avg(rev.rating)::numeric, 2)::float8 AS rating_average, count(*)::int AS rating_count
      FROM reviews rev WHERE rev.business_id = b.id AND rev.status = 'PUBLISHED'
  ) rv ON true`;

export function toPublicBusiness(row: Row, baseUrl: string): PublicBusinessDto {
  const name = row.business_name_en as string;
  const dto: PublicBusinessDto = {
    id: row.business_id,
    regionId: row.business_region_id,
    slug: row.business_slug,
    name: localized(name, row.business_name_ar) ?? { en: name },
    category: row.business_category,
    status: 'VERIFIED',
    version: Number(row.business_version),
    publicContact: toPublicContact(row.business_public_contact),
    ratingAverage: row.rating_count > 0 && row.rating_average !== null ? Number(row.rating_average) : null,
    ratingCount: Number(row.rating_count ?? 0),
  };
  const description = localized(row.business_description_en, row.business_description_ar);
  if (description) dto.description = description;
  const logo = toPublicMedia(row, 'logo', baseUrl, name);
  if (logo) dto.logo = logo;
  const cover = toPublicMedia(row, 'cover', baseUrl, name);
  if (cover) dto.cover = cover;
  return dto;
}
