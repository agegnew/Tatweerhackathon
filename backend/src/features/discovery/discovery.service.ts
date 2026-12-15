import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../core/config/app-config';
import { Db, Row } from '../../core/database/db';
import { BoundingBox, GeoPoint } from '../../core/maps/geo';
import { Errors } from '../../core/http/errors';
import { Cursor, decodeCursor, encodeCursor, paginate } from '../../core/http/pagination';
import { BranchSchedule, isOpenAt } from './opening-hours';
import { OpeningHoursService } from './opening-hours.service';
import {
  PUBLIC_BUSINESS_COLUMNS,
  PUBLIC_BUSINESS_JOINS,
  PublicBranchDto,
  PublicBusinessDto,
  toPublicBusiness,
} from './public-projection';

/**
 * Public visibility rules (BR-008, BR-010, 09-SYSTEM-ARCHITECTURE §7), in SQL so pagination stays exact:
 * - business VERIFIED in an ACTIVE region (suspended/archived/draft businesses disappear);
 * - branch ACTIVE and inside its validity window at the evaluation instant;
 * - a TEMPORARY stall must have an end date (an undated stall is never described as operating).
 */
function visibleBranchAt(alias: string, instantParam: string): string {
  return `${alias}.status = 'ACTIVE'
    AND (${alias}.valid_from IS NULL OR ${alias}.valid_from <= ${instantParam})
    AND (${alias}.valid_until IS NULL OR ${alias}.valid_until > ${instantParam})
    AND (${alias}.kind <> 'TEMPORARY' OR ${alias}.valid_until IS NOT NULL)`;
}

/** Category list on the business itself or on any ACTIVE catalog product (case-insensitive). */
function categoryMatch(categoriesParam: string): string {
  return `(lower(b.category) = ANY(${categoriesParam}::text[])
    OR EXISTS (SELECT 1 FROM products pc WHERE pc.business_id = b.id AND pc.status = 'ACTIVE' AND NOT pc.moderation_hidden
                AND lower(pc.category) = ANY(${categoriesParam}::text[])))`;
}

/** Published offers with a published terms version running at the instant. */
function activeOfferCount(instantParam: string): string {
  return `(SELECT count(*)::int FROM offers o WHERE o.business_id = b.id AND o.status = 'PUBLISHED'
     AND EXISTS (SELECT 1 FROM offer_versions ov WHERE ov.offer_id = o.id AND ov.published_at IS NOT NULL
                  AND ov.starts_at <= ${instantParam} AND ov.ends_at > ${instantParam}))`;
}

/**
 * Published passport challenges of an active program in the business region, running during
 * [fromParam, toParam), that name this business (owner business or rules.eligibleBusinessIds).
 * Region-wide challenges without explicit business evidence are not attributed to a location.
 */
function eligibleChallengeIds(fromParam: string, toParam: string): string {
  return `ARRAY(SELECT c.id::text FROM challenges c
     JOIN passport_programs pp ON pp.id = c.program_id AND pp.active AND pp.region_id = b.region_id
    WHERE c.status = 'PUBLISHED' AND c.starts_at < ${toParam} AND c.ends_at > ${fromParam}
      AND (c.business_id = b.id OR (c.rules -> 'eligibleBusinessIds') @> jsonb_build_array(b.id::text))
    ORDER BY c.id LIMIT 50)`;
}

const BUSINESS_CATEGORIES = `ARRAY(SELECT DISTINCT cat FROM (
     SELECT b.category AS cat UNION SELECT pcat.category FROM products pcat
      WHERE pcat.business_id = b.id AND pcat.status = 'ACTIVE' AND NOT pcat.moderation_hidden
   ) cats ORDER BY cat LIMIT 20)`;

export interface BusinessListQuery {
  regionId?: string;
  categories?: string[];
  q?: string;
  cursor?: string;
  limit: number;
}

export interface MapLocationQuery {
  regionId: string;
  bbox?: BoundingBox;
  openNow?: boolean;
  categories?: string[];
  cursor?: string;
  limit: number;
}

export interface MapLocationDto {
  business: PublicBusinessDto;
  branch: PublicBranchDto;
  categories: string[];
  activeOfferCount: number;
  eligibleChallengeIds: string[];
}

export interface CandidateProduct {
  category: string;
  nameEn: string;
  nameAr: string | null;
  minPriceMinor: number;
}

/** A publicly visible branch that could be a route stop during the requested window. */
export interface RouteCandidate {
  branchId: string;
  businessId: string;
  businessName: string;
  businessCategory: string;
  branchName: string;
  location: GeoPoint;
  distanceMeters: number;
  challengeIds: string[];
  products: CandidateProduct[];
}

/** Maximum rows examined per open-now page so a sparse filter cannot scan a whole region at once. */
const OPEN_NOW_SCAN_BATCH = 200;
const OPEN_NOW_MAX_SCAN = 2000;
const MAX_ROUTE_CANDIDATES = 150;
const MAX_PRODUCTS_PER_CANDIDATE = 100;

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Name-ordered cursor; a tampered cursor is a 400, never a SQL cast error. */
function stringCursor(raw: string | undefined): Cursor | null {
  const c = decodeCursor(raw);
  if (c && (typeof c.k !== 'string' || c.k.length > 4000 || !UUID_RE.test(c.id))) {
    throw Errors.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
  }
  return c;
}

/**
 * Public discovery read projection (BE-009). Reads only published rows of businesses, branches,
 * branch_hours/exceptions, products/variants, approved media_assets, published reviews, offers and
 * challenges owned by other features — explicitly permitted for public discovery (guide §3.2). This
 * service never writes those tables and has no server-side cache, so publication changes (suspension,
 * stall expiry, branch closure) are reflected in the next query.
 */
@Injectable()
export class DiscoveryService {
  constructor(
    private readonly db: Db,
    private readonly hours: OpeningHoursService,
    private readonly config: AppConfig,
  ) {}

  private get mediaBase(): string {
    return this.config.env.PUBLIC_API_BASE_URL;
  }

  /** Paginated verified businesses. Works without any visitor location (no position is assumed). */
  async listBusinesses(query: BusinessListQuery, now = new Date()): Promise<{ items: PublicBusinessDto[]; nextCursor: string | null }> {
    const params: unknown[] = [now];
    const p = (v: unknown) => `$${params.push(v)}`;
    const where: string[] = [
      `b.status = 'VERIFIED'`,
      // Discoverable while it has a visible location or an active catalog (02-FEATURES §2).
      `(EXISTS (SELECT 1 FROM branches vb WHERE vb.business_id = b.id AND ${visibleBranchAt('vb', '$1')})
        OR EXISTS (SELECT 1 FROM products vp JOIN product_variants vv ON vv.product_id = vp.id AND vv.business_id = vp.business_id
                    WHERE vp.business_id = b.id AND vp.status = 'ACTIVE' AND NOT vp.moderation_hidden AND vv.active))`,
    ];
    if (query.regionId) where.push(`b.region_id = ${p(query.regionId)}`);
    if (query.categories?.length) where.push(categoryMatch(p(query.categories)));
    if (query.q) {
      const like = p(`%${escapeLike(query.q)}%`);
      where.push(`(b.name_en ILIKE ${like} ESCAPE '\\' OR b.name_ar ILIKE ${like} ESCAPE '\\'
        OR b.description_en ILIKE ${like} ESCAPE '\\' OR b.description_ar ILIKE ${like} ESCAPE '\\'
        OR b.category ILIKE ${like} ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM products qp WHERE qp.business_id = b.id AND qp.status = 'ACTIVE' AND NOT qp.moderation_hidden
                    AND (qp.name_en ILIKE ${like} ESCAPE '\\' OR qp.name_ar ILIKE ${like} ESCAPE '\\')))`);
    }
    const cursor = stringCursor(query.cursor);
    if (cursor) where.push(`(b.name_en, b.id) > (${p(cursor.k)}, ${p(cursor.id)}::uuid)`);
    const rows = await this.db.query(
      `SELECT ${PUBLIC_BUSINESS_COLUMNS}
         FROM businesses b
         JOIN regions r ON r.id = b.region_id AND r.status = 'ACTIVE'
         ${PUBLIC_BUSINESS_JOINS}
        WHERE ${where.join(' AND ')}
        ORDER BY b.name_en, b.id
        LIMIT ${p(query.limit + 1)}`,
      params,
    );
    const page = paginate(
      rows.map((r) => ({ id: r.business_id as string, nameEn: r.business_name_en as string, row: r })),
      query.limit,
      (r) => r.nameEn,
    );
    return { items: page.items.map((r) => toPublicBusiness(r.row, this.mediaBase)), nextCursor: page.nextCursor };
  }

  /** Visible branches in a region/viewport with hours, open-now state, categories, offers and challenges. */
  async listMapLocations(query: MapLocationQuery, now = new Date()): Promise<{ items: MapLocationDto[]; nextCursor: string | null }> {
    const target = query.limit + 1;
    let cursor = stringCursor(query.cursor);
    const batchSize = query.openNow ? Math.max(OPEN_NOW_SCAN_BATCH, target) : target;
    const matched: Array<{ row: Row; schedule: BranchSchedule | undefined }> = [];
    let scanned = 0;
    let exhausted = false;
    let lastScanned: Cursor | null = null;

    while (matched.length < target) {
      const batch = await this.mapRows(query, cursor, batchSize, now);
      scanned += batch.length;
      const schedules = await this.hours.loadSchedules(
        batch.map((r) => r.id),
        { from: now, to: now },
      );
      for (const row of batch) {
        lastScanned = { k: row.business_name_en, id: row.id };
        const schedule = schedules.get(row.id);
        if (query.openNow && !(schedule && isOpenAt(schedule, now))) continue;
        matched.push({ row, schedule });
        if (matched.length === target) break;
      }
      if (batch.length < batchSize) {
        exhausted = true;
        break;
      }
      if (!query.openNow || scanned >= OPEN_NOW_MAX_SCAN) break;
      cursor = lastScanned;
    }

    const items = matched.slice(0, query.limit);
    let nextCursor: string | null = null;
    if (matched.length > query.limit) {
      const last = items[items.length - 1].row;
      nextCursor = encodeCursor({ k: last.business_name_en, id: last.id });
    } else if (!exhausted && query.openNow && lastScanned) {
      // Scan budget reached before the page filled: the next page continues after the last examined row.
      nextCursor = encodeCursor(lastScanned);
    }
    return {
      items: items.map(({ row, schedule }) => this.toMapLocation(row, schedule, now)),
      nextCursor,
    };
  }

  private async mapRows(query: MapLocationQuery, cursor: Cursor | null, limit: number, now: Date): Promise<Row[]> {
    const params: unknown[] = [now, query.regionId];
    const p = (v: unknown) => `$${params.push(v)}`;
    const where: string[] = [`br.region_id = $2`, `b.status = 'VERIFIED'`, visibleBranchAt('br', '$1')];
    if (query.bbox) {
      const { west, south, east, north } = query.bbox;
      where.push(`ST_Intersects(br.location, ST_MakeEnvelope(${p(west)}, ${p(south)}, ${p(east)}, ${p(north)}, 4326)::geography)`);
    }
    if (query.categories?.length) where.push(categoryMatch(p(query.categories)));
    if (cursor) where.push(`(b.name_en, br.id) > (${p(cursor.k)}, ${p(cursor.id)}::uuid)`);
    return this.db.query(
      `SELECT br.id, br.business_id AS branch_business_id, br.name AS branch_name, br.kind AS branch_kind,
              br.public_address, ST_Y(br.location::geometry) AS latitude, ST_X(br.location::geometry) AS longitude,
              br.timezone, br.valid_from, br.valid_until, br.version AS branch_version,
              ${PUBLIC_BUSINESS_COLUMNS},
              ${BUSINESS_CATEGORIES} AS categories,
              ${activeOfferCount('$1')} AS active_offer_count,
              ${eligibleChallengeIds('$1', '$1')} AS challenge_ids
         FROM branches br
         JOIN businesses b ON b.id = br.business_id
         JOIN regions r ON r.id = b.region_id AND r.status = 'ACTIVE'
         ${PUBLIC_BUSINESS_JOINS}
        WHERE ${where.join(' AND ')}
        ORDER BY b.name_en, br.id
        LIMIT ${p(limit)}`,
      params,
    );
  }

  private toMapLocation(row: Row, schedule: BranchSchedule | undefined, now: Date): MapLocationDto {
    const branch: PublicBranchDto = {
      id: row.id,
      businessId: row.branch_business_id,
      name: row.branch_name,
      kind: row.branch_kind,
      publicAddress: row.public_address,
      coordinates: { latitude: Number(row.latitude), longitude: Number(row.longitude) },
      timezone: row.timezone,
      hours: (schedule?.hours ?? []).slice(0, 30),
      status: 'ACTIVE',
      version: Number(row.branch_version),
      isOpenNow: !!schedule && isOpenAt(schedule, now),
    };
    if (row.valid_from) branch.validFrom = new Date(row.valid_from).toISOString();
    if (row.valid_until) branch.validUntil = new Date(row.valid_until).toISOString();
    return {
      business: toPublicBusiness(row, this.mediaBase),
      branch,
      categories: (row.categories ?? []) as string[],
      activeOfferCount: Number(row.active_offer_count ?? 0),
      eligibleChallengeIds: (row.challenge_ids ?? []) as string[],
    };
  }

  /**
   * Route stop candidates: visible branches in the region whose validity overlaps [from, to), within
   * `radiusMeters` (PostGIS ST_DWithin on the geography index) of `center`, nearest first, capped.
   * Includes each business's ACTIVE products with their lowest active variant price.
   */
  async findRouteCandidates(opts: {
    regionId: string;
    center: GeoPoint;
    radiusMeters: number;
    from: Date;
    to: Date;
    limit?: number;
  }): Promise<RouteCandidate[]> {
    const limit = Math.min(opts.limit ?? MAX_ROUTE_CANDIDATES, MAX_ROUTE_CANDIDATES);
    const rows = await this.db.query(
      `WITH origin AS (SELECT ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography AS g)
       SELECT br.id AS branch_id, br.business_id, br.name AS branch_name, b.name_en AS business_name,
              b.category AS business_category,
              ST_Y(br.location::geometry) AS latitude, ST_X(br.location::geometry) AS longitude,
              ST_Distance(br.location, origin.g) AS distance_m,
              ${eligibleChallengeIds('$5', '$6')} AS challenge_ids
         FROM branches br
         JOIN businesses b ON b.id = br.business_id
         JOIN regions r ON r.id = b.region_id AND r.status = 'ACTIVE'
         CROSS JOIN origin
        WHERE br.region_id = $1 AND b.status = 'VERIFIED' AND br.status = 'ACTIVE'
          AND (br.valid_from IS NULL OR br.valid_from < $6)
          AND (br.valid_until IS NULL OR br.valid_until > $5)
          AND (br.kind <> 'TEMPORARY' OR br.valid_until IS NOT NULL)
          AND ST_DWithin(br.location, origin.g, $2)
        ORDER BY distance_m, br.id
        LIMIT $7`,
      [opts.regionId, opts.radiusMeters, opts.center.longitude, opts.center.latitude, opts.from, opts.to, limit],
    );
    if (!rows.length) return [];
    const businessIds = [...new Set(rows.map((r) => r.business_id as string))];
    const products = await this.db.query(
      `SELECT p.business_id, p.id, p.category, p.name_en, p.name_ar, min(v.price_minor) AS min_price
         FROM products p
         JOIN product_variants v ON v.product_id = p.id AND v.business_id = p.business_id AND v.active
        WHERE p.business_id = ANY($1::uuid[]) AND p.status = 'ACTIVE' AND NOT p.moderation_hidden
        GROUP BY p.business_id, p.id
        ORDER BY p.business_id, min_price, p.id`,
      [businessIds],
    );
    const byBusiness = new Map<string, CandidateProduct[]>();
    for (const pr of products) {
      const list = byBusiness.get(pr.business_id) ?? [];
      if (list.length < MAX_PRODUCTS_PER_CANDIDATE) {
        list.push({ category: pr.category, nameEn: pr.name_en, nameAr: pr.name_ar, minPriceMinor: Number(pr.min_price) });
      }
      byBusiness.set(pr.business_id, list);
    }
    return rows.map((r) => ({
      branchId: r.branch_id,
      businessId: r.business_id,
      businessName: r.business_name,
      businessCategory: r.business_category,
      branchName: r.branch_name,
      location: { latitude: Number(r.latitude), longitude: Number(r.longitude) },
      distanceMeters: Number(r.distance_m),
      challengeIds: (r.challenge_ids ?? []) as string[],
      products: byBusiness.get(r.business_id) ?? [],
    }));
  }

  /**
   * For each (branchId, at) pair, whether the branch is publicly visible at that instant (verified
   * business, active region and branch, inside its validity window). Returns the visible indexes.
   */
  async visibleAt(items: Array<{ branchId: string; at: Date }>): Promise<Set<number>> {
    if (!items.length) return new Set();
    const rows = await this.db.query<{ ord: string }>(
      `SELECT x.ord::int AS ord
         FROM unnest($1::uuid[], $2::timestamptz[]) WITH ORDINALITY AS x(branch_id, at, ord)
         JOIN branches br ON br.id = x.branch_id
         JOIN businesses b ON b.id = br.business_id AND b.status = 'VERIFIED'
         JOIN regions r ON r.id = b.region_id AND r.status = 'ACTIVE'
        WHERE ${visibleBranchAt('br', 'x.at')}`,
      [items.map((i) => i.branchId), items.map((i) => i.at)],
    );
    return new Set(rows.map((r) => Number(r.ord) - 1));
  }

  /** Whether a region exists and is ACTIVE; returns its timezone. */
  async activeRegion(regionId: string): Promise<{ id: string; timezone: string } | null> {
    return this.db.maybeOne(`SELECT id, timezone FROM regions WHERE id = $1 AND status = 'ACTIVE'`, [regionId]);
  }
}
